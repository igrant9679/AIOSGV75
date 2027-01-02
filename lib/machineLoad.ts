import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { outagesFrom, parseNetsh, type NetLink } from "./netLinkRules";
import { idleOf, isClaudeDesktop, overloadItem, slowSpell, SPELL_GAP, type IdleClaude, type SlowSpell } from "./claudeLoadRules";
import { busySince, cpuShares, type CpuShare, type ProcCpu } from "./cpuRules";
import { NEXT_HELPER, plainName, toolName, type CpuLook, type Prog } from "./cpuLookRules";
import { sameServer, serverLabel, shortSince, testRuns, testServers, type TestRun, type TestServer } from "./testServerRules";
import { replaceFileSync } from "./safeWrite";

/**
 * How loaded this machine is: CPU, memory, the Windows commit charge, GPU, and the processes
 * holding the most memory. Sampled every minute by the scheduler (data/load.json), carried in
 * the cluster heartbeat so every machine sees every other's, and used three ways:
 *
 *  - Fleet's grid shows it per machine;
 *  - run placement and Run somewhere skip a machine whose memory is nearly full, and prefer the
 *    emptier ones (lib/runPlacement.ts, lib/dispatch.ts);
 *  - Health warns BEFORE a crash, naming what holds the memory.
 *
 * Why commit and not just RAM: on 2026-11-25 Raider18 crashed (Mission Control and Ollama,
 * 0xC0000409) with RAM to spare. Windows refuses memory once the COMMIT charge reaches its
 * limit (RAM + page file), and each WanGP MCP server (wgp.py) reserved ~3.9 GB of it.
 * The commit percentage is the number that predicts that crash.
 */

export interface LoadProcess {
  /** program name, or for python/node the script it runs ("wgp.py") */
  name: string;
  count: number;
  /** private memory (commit) in GB */
  gb: number;
}

export interface MachineLoad {
  at: number;
  /** % of CPU busy since the previous sample */
  cpu?: number;
  /** physical memory in use, % */
  memUsed: number;
  memTotalGb: number;
  /** Windows commit charge, % of the commit limit (RAM + page file) */
  commitUsed?: number;
  commitLimitGb?: number;
  gpus?: { util: number; memUsedMb: number; memTotalMb: number }[];
  top: LoadProcess[];
  /** cable or Wi-Fi, signal, drops (rule 101); sampled every 5 minutes */
  link?: NetLink;
  /** open Claude sessions idle 2 h+, oldest first (rule 118): the Board offers to close them when the machine is strained */
  idleClaude?: IdleClaude[];
  /** this spell of being slowed down by them: one card, one ring (rule 118) */
  slowBy?: SlowSpell;
  /** what used the processor since the previous sample, % of the machine (rule 122, Windows) */
  cpuTop?: CpuShare[];
  /** since when the processor has been at 90% or more (rule 122) */
  busySince?: number;
  /** % of the machine in use that no program accounts for: programs that came and went in between (rule 272) */
  rest?: number;
  /** the last exact look at who uses the processor, while it says something about now (rule 272) */
  look?: CpuLook;
  /** projects' test servers that run here, the biggest first, from 1 GB (rule 332, Windows) */
  servers?: TestServer[];
  /** projects' tests at work here, the biggest first, from 1 GB (rule 372, Windows) */
  tests?: TestRun[];
  /** since when the memory has been short (rule 332) */
  shortSince?: number;
}

// rule 122: Get-Process is quick where WMI is slow; processor seconds and private bytes per process
// (it leaves the processor time of protected programs empty: Windows' own list, `PS_LIST`, has everybody's; rule 272)
const PS_QUICK = "Get-Process | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.Id, $_.ProcessName, $_.CPU, [double]$_.PrivateMemorySize64 }";
const SEP = String.fromCharCode(1);
const PS_LIST =
  "$s = [string][char]1; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine,PrivatePageCount,KernelModeTime,UserModeTime,CreationDate | " +
  "ForEach-Object { $c = [string]$_.CommandLine; if ($c.Length -gt 600) { $c = $c.Substring(0, 600) }; $b = 0; if ($_.CreationDate) { $b = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }; " +
  "$_.ProcessId, $_.ParentProcessId, $b, [Math]::Round(($_.KernelModeTime + $_.UserModeTime) / 1e7, 2), $_.PrivatePageCount, $_.Name, ($c -replace '\\s+', ' ') -join $s }";

interface Listed extends Prog {
  /** processor seconds since it started */
  cpu: number;
  bytes: number;
}
/** Windows' own list of programs, one line each. A figure may be written with a comma ("1,5"). */
export function parseList(out: string): Listed[] {
  const n = (s: string) => Number(s.replace(",", ".")) || 0;
  return out
    .split(/\r?\n/)
    .map((l) => l.split(SEP))
    .filter((r) => r.length === 7 && /^\d+$/.test(r[0]))
    .map((r) => ({ pid: Number(r[0]), parent: Number(r[1]) || undefined, born: Number(r[2]) || undefined, cpu: n(r[3]), bytes: n(r[4]), name: r[5], cmd: r[6] }));
}

export function parseQuick(out: string): (ProcCpu & { bytes: number; hidden?: boolean })[] {
  return out
    .split(/\r?\n/)
    .map((l) => l.trim().split("|"))
    .filter((x) => x.length === 4 && /^\d+$/.test(x[0]))
    .map((x) => ({ pid: Number(x[0]), name: x[1], cpu: Number(x[2].replace(",", ".")) || 0, bytes: Number(x[3].replace(",", ".")) || 0, ...(x[2].trim() ? {} : { hidden: true }) }));
}

/**
 * At or above MEM_WARN, Health warns and placement prefers other machines; at or above MEM_FULL
 * placement sends nothing new there and Health fails the check. Defined with the (pure)
 * placement rules so their test covers them.
 */
export { MEM_WARN, MEM_FULL } from "./runPlacement";

const FILE = path.join(process.cwd(), "data", "load.json");

/** The number that predicts running out: commit on Windows, physical memory elsewhere. */
export function memPressure(l: Pick<MachineLoad, "memUsed" | "commitUsed"> | null | undefined): number | undefined {
  if (!l) return undefined;
  return typeof l.commitUsed === "number" ? l.commitUsed : l.memUsed;
}

export function readLoad(maxAgeMs = 5 * 60_000): MachineLoad | null {
  try {
    const l = JSON.parse(fs.readFileSync(FILE, "utf8")) as MachineLoad;
    return Date.now() - l.at <= maxAgeMs ? l : null;
  } catch {
    return null;
  }
}

/** Short line for the Fleet grid and the Health detail. */
export function loadLine(l: MachineLoad): string {
  const parts: string[] = [];
  if (typeof l.cpu === "number") parts.push(`CPU ${l.cpu}%`);
  parts.push(`RAM ${l.memUsed}% of ${l.memTotalGb} GB`);
  if (typeof l.commitUsed === "number") parts.push(`commit ${l.commitUsed}% of ${l.commitLimitGb} GB`);
  for (const g of l.gpus ?? []) parts.push(`GPU ${g.util}% · ${Math.round(g.memUsedMb / 1024)} of ${Math.round(g.memTotalMb / 1024)} GB`);
  return parts.join(" · ");
}

export const topLine = (l: MachineLoad, n = 3) =>
  l.top
    .slice(0, n)
    .map((p) => `${p.name}${p.count > 1 ? ` ×${p.count}` : ""} ${p.gb.toFixed(1)} GB`)
    .join(", ");

/**
 * Every machine's memory pressure, from this machine's own sample and the others' heartbeats.
 * A load older than 5 minutes counts as unknown: never avoid a machine on stale numbers.
 */
export async function memoryByHost(): Promise<(host: string) => number | undefined> {
  const { clusterStatus } = await import("./cluster"); // cluster.ts imports this file for the heartbeat
  const nodes = (await clusterStatus().catch(() => null))?.nodes ?? [];
  const me = os.hostname().toLowerCase();
  const fresh = (l?: MachineLoad) => (l && Date.now() - l.at < 5 * 60_000 ? l : undefined);
  return (host: string) => {
    const h = host.toLowerCase();
    if (h === me) return memPressure(readLoad());
    return memPressure(fresh(nodes.find((n) => n.host.toLowerCase() === h)?.load));
  };
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(cmd, args, { windowsHide: true });
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.on("error", () => {
      clearTimeout(t);
      resolve("");
    });
    child.on("close", () => {
      clearTimeout(t);
      resolve(out);
    });
  });
}

// CPU: busy share between two samples (os.loadavg() is always 0 on Windows)
let lastCpu: { idle: number; total: number } | null = null;
function cpuPercent(): number | undefined {
  const t = os.cpus().reduce((a, c) => ({ idle: a.idle + c.times.idle, total: a.total + c.times.idle + c.times.user + c.times.sys + c.times.irq + c.times.nice }), { idle: 0, total: 0 });
  const prev = lastCpu;
  lastCpu = t;
  if (!prev || t.total <= prev.total) return undefined;
  return Math.round(100 * (1 - (t.idle - prev.idle) / (t.total - prev.total)));
}

// A process's display name: python/node show the script they run, so the eight "python.exe"
// lines say what they are. Only the script's FILE NAME leaves this function, never the command line.
const RUNNERS = /^(python|pythonw|python3|node|bun|deno|java|ruby|perl)(\.exe)?$/i;
// Next.js runs as "node ...\next\dist\bin\next start": no script extension, so it showed as a bare "node". Idris-2's
// 3.9 GB "node" (2026-12-07) could have been this app, a build, or anything else. Now it says which.
const NEXT_CMD = /[\\/]next[\\/]dist[\\/]bin[\\/]next"?\s+(start|build|dev)\b/i;
function nextLabel(cmd: string, appName: string): string | null {
  const m = cmd.match(NEXT_CMD);
  if (!m && !NEXT_HELPER.test(cmd)) return null;
  const ours = cmd.toLowerCase().includes(process.cwd().toLowerCase());
  const verb = m ? m[1].toLowerCase() : "build"; // rule 340: a build's helpers count with the build
  return ours ? (verb === "start" ? `${appName} server` : `${appName} ${verb}`) : `next ${verb}`;
}

function labelOf(name: string, cmd: string, appName = "Daedalus"): string {
  // the desktop app's own processes are named Claude.exe too: they are not Claude Code sessions (rule 98)
  if (isClaudeDesktop(name, cmd)) return "Claude app";
  if (/^claude(\.exe)?$/i.test(name)) return "claude";
  const base = name.replace(/\.exe$/i, "");
  if (!RUNNERS.test(name) || !cmd) return base;
  const next = nextLabel(cmd, appName);
  if (next) return next;
  const m = cmd.match(/[\\/]?([\w.-]+\.(?:py|pyw|js|mjs|cjs|ts|jar|rb|pl))\b/i);
  return m ? m[1] : base;
}

/** What used the processor, in words: the tool a script runner runs ("vitest"), and Windows' own programs by what they are for. */
function useLabel(name: string, cmd: string, appName: string): string {
  const own = labelOf(name, cmd, appName);
  if (/^(claude|claude app)$/i.test(own) || own.startsWith(appName)) return own;
  return (RUNNERS.test(name) && toolName(cmd)) || (own === name.replace(/\.exe$/i, "") ? plainName(name) : own);
}

/** What holds the most memory, by the names a person knows: nineteen "process.js" were the tests of a project (rule 372). */
export function group(rows: { name: string; cmd: string; bytes: number; as?: string }[], appName?: string): LoadProcess[] {
  const by = new Map<string, LoadProcess>();
  for (const r of rows) {
    if (!r.bytes) continue;
    const name = r.as ?? useLabel(r.name, r.cmd, appName ?? "Daedalus");
    const g = by.get(name) ?? { name, count: 0, gb: 0 };
    g.count = r.as ? 1 : g.count + 1; // a test server is one thing, however many programs it is made of
    g.gb += r.bytes / 1024 ** 3;
    by.set(name, g);
  }
  return [...by.values()]
    .map((g) => ({ ...g, gb: Math.round(g.gb * 10) / 10 }))
    .sort((a, b) => b.gb - a.gb)
    .slice(0, 6);
}

async function gpus(): Promise<MachineLoad["gpus"]> {
  const out = await run("nvidia-smi", ["--query-gpu=utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"], 8_000);
  const list = out
    .split(/\r?\n/)
    .map((l) => l.split(",").map((x) => Number(x.trim())))
    .filter((v) => v.length === 3 && v.every((n) => Number.isFinite(n)))
    .map(([util, memUsedMb, memTotalMb]) => ({ util, memUsedMb, memTotalMb }));
  return list.length ? list : undefined;
}

// Cable or Wi-Fi (rule 101). Physical adapters only: a VPN or virtual switch is not how the machine is connected.
// netsh's output names the network and its addresses: it is parsed here and dropped, only the numbers are kept.
const LINK_PS = [
  "$ad = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue)",
  "$wired = @($ad | Where-Object { ([string]$_.PhysicalMediaType) -eq '802.3' })",
  "$wifi = @($ad | Where-Object { ([string]$_.PhysicalMediaType) -match '802.11' })",
  "$wu = @($wired | Where-Object { ([string]$_.Status) -eq 'Up' }) | Select-Object -First 1",
  "$fu = @($wifi | Where-Object { ([string]$_.Status) -eq 'Up' }) | Select-Object -First 1",
  "$o = @{ wired = [bool]$wu; wifi = [bool]$fu; free = (@($wired | Where-Object { ([string]$_.Status) -eq 'Disconnected' }).Count -gt 0) }",
  "if ($wu) { $o.speed = [double]$wu.Speed }",
  "if ($fu -and -not $wu) { $o.netsh = (netsh wlan show interfaces | Out-String); $o.ev = @(Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-WLAN-AutoConfig/Operational'; Id = 8001,8003; StartTime = (Get-Date).AddDays(-1) } -MaxEvents 400 -ErrorAction SilentlyContinue | Where-Object { ([string]$_.Properties[1].Value) -notmatch 'Direct' } | ForEach-Object { '{0}|{1}' -f ([DateTimeOffset]$_.TimeCreated).ToUnixTimeMilliseconds(), $_.Id }) }",
  "$o | ConvertTo-Json -Compress",
].join("; ");
const LINK_EVERY_MS = 5 * 60_000;
let lastLink: { at: number; link?: NetLink } | null = null;
/** no address at the last look: the connection is gone, so read it again as soon as it is back (rule 220) */
let wasGone = false;

let linkWhy: string | undefined;
/** Why the last connection reading failed (Health shows it; never the probe's output, which can name the network). */
export const linkProblem = () => linkWhy;

function runPs(script: string, timeoutMs: number): Promise<{ out: string; err: string; code: number | null; timedOut: boolean }> {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    let timedOut = false;
    const child = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
    const t = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(t);
      resolve({ out, err: err || e.message, code: null, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({ out, err, code, timedOut });
    });
  });
}

async function sampleLink(): Promise<NetLink | undefined> {
  if (process.platform !== "win32") return undefined;
  const gone = await import("./netAddrs").then((m) => !m.localNetworks().length).catch(() => false);
  const justBack = wasGone && !gone;
  wasGone = gone;
  if (lastLink && !justBack && Date.now() - lastLink.at < LINK_EVERY_MS) return lastLink.link;
  const r = await runPs(LINK_PS, 30_000);
  let link: NetLink | undefined;
  try {
    const line = r.out.trim().split(/\r?\n/).filter((l) => l.trim().startsWith("{")).pop() ?? "";
    const j = JSON.parse(line) as { wired?: boolean; wifi?: boolean; free?: boolean; speed?: number; netsh?: string; ev?: string[] };
    if (j.wired) link = { kind: "wired", rateMbps: j.speed ? Math.round(j.speed / 1e6) : undefined };
    else if (j.wifi) {
      const downs = await import("./restarts").then((m) => m.readPowerInfo()?.downs ?? []).catch(() => []);
      const events = (Array.isArray(j.ev) ? j.ev : []).map((x) => String(x).split("|")).map(([t, id]) => ({ t: Number(t), up: id === "8001" }));
      const outages = outagesFrom(events, downs);
      link = { kind: "wifi", ...parseNetsh(j.netsh ?? ""), drops24h: outages.length, outages, cableFree: !!j.free, at: Date.now() };
    }
    else link = { kind: "none", cableFree: !!j.free };
    linkWhy = undefined;
  } catch {
    // only the error's first line, and only when it doesn't come from netsh's answer
    const firstErr = r.err.split(/\r?\n/).map((l) => l.trim()).find(Boolean)?.slice(0, 160);
    linkWhy = r.timedOut ? "Windows took over 30 seconds to answer" : firstErr ? `Windows said: ${firstErr}` : `no answer from Windows (exit ${r.code ?? "?"}, ${r.out.length} characters)`;
    link = lastLink?.link; // keep the last answer rather than flicker to unknown
  }
  lastLink = { at: Date.now(), link };
  return link;
}

/** Rule 332: the test servers among these programs, and which session started each. The folders stay on this machine. */
async function serversIn(list: Listed[]) {
  const live = await import("./sessions").then((m) => m.liveClaudeProcesses()).catch(() => null);
  const sessions = [...(live ?? [])].map(([id, s]) => ({ pid: s.pid, id, name: s.name || (s.cwd ? path.basename(s.cwd) : "") || "a Claude session" }));
  return testServers(list, { sessions, own: process.cwd(), server: process.pid });
}
/** …as they are this moment: null when Windows didn't answer (lib/stopServer.ts asks before it stops one). */
export async function testServersHere(): Promise<(TestServer & { folder: string })[] | null> {
  if (process.platform !== "win32") return [];
  const list = parseList(await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", PS_LIST], 30_000));
  return list.length ? serversIn(list) : null;
}

/** Take a sample now and save it (the scheduler calls this every minute). */
export async function sampleLoad(): Promise<MachineLoad> {
  const total = os.totalmem();
  const load: MachineLoad = {
    at: Date.now(),
    cpu: cpuPercent(),
    memUsed: Math.round((100 * (total - os.freemem())) / total),
    memTotalGb: Math.round(total / 1024 ** 3),
    top: [],
  };
  if (process.platform === "win32") {
    // One PowerShell for the commit charge and the biggest processes (private bytes = commit).
    const ps =
      // Win32_OperatingSystem.FreeVirtualMemorySize came back EMPTY on Raider18 (read as 0 = "100%
      // full" while the real figure was 80%); the perf class is the counter itself, not localized.
      "$m = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory; " +
      "@{ limit = [double]$m.CommitLimit; used = [double]$m.CommittedBytes } | ConvertTo-Json -Compress; " +
      PS_LIST;
    // rule 122: every process's processor time, cheaply (no WMI), so a busy machine can still say what is busy
    const [out, g, link, quick] = await Promise.all([run("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], 30_000), gpus(), sampleLink(), run("powershell", ["-NoProfile", "-NonInteractive", "-Command", PS_QUICK], 20_000)]);
    load.link = link;
    const list = parseList(out);
    const cmdOf = new Map(list.map((p) => [p.pid, p.cmd ?? ""]));
    // everybody's processor time from Windows' own list; what it didn't answer in time, from the quick reading
    const procs: (ProcCpu & { bytes: number })[] = list.length ? list.map((p) => ({ pid: p.pid, name: p.name.replace(/\.exe$/i, ""), cpu: p.cpu, bytes: p.bytes, born: p.born })) : parseQuick(quick).filter((p) => !p.hidden);
    const appName = await import("./netSettings").then((m) => m.productName()).catch(() => "Daedalus");
    try {
      const j = JSON.parse(out.split(/\r?\n/).find((l) => l.startsWith("{")) ?? "") as { limit: number; used: number };
      // both must be real: a missing value is "unknown", never "full"
      if (j.limit > 0 && j.used > 0 && j.used <= j.limit * 1.05) {
        load.commitUsed = Math.round((100 * j.used) / j.limit);
        load.commitLimitGb = Math.round(j.limit / 1024 ** 3);
      }
    } catch {
      /* keep the basics */
    }
    // the 60 biggest, as before: a program's many small helpers aren't what holds the memory
    const servers = await serversIn(list).catch(() => []);
    const partOf = new Map(servers.flatMap((s) => s.pids.map((pid) => [pid, serverLabel(s)] as const)));
    load.top = group([...list].sort((a, b) => b.bytes - a.bytes).slice(0, 60).map((p) => ({ name: p.name, cmd: p.cmd ?? "", bytes: p.bytes, as: partOf.get(p.pid) })), appName);
    const was = readLoad(10 * 60_000);
    if (list.length) {
      load.shortSince = shortSince(was?.shortSince, memPressure(load), load.at);
      const big = servers.filter((s) => s.gb >= 1).slice(0, 4);
      for (const s of big) s.told = was?.servers?.find((x) => sameServer(x, s))?.told;
      await import("./memoryWatch").then((m) => m.tellPilots(load, big)).catch((e: Error) => console.error(`[mission-control] memory watch: ${e.message}`));
      const tests = testRuns(list);
      if (tests.length) load.tests = tests.slice(0, 3);
      if (big.length) load.servers = big.map(({ folder: _folder, pids: _pids, ...s }) => s);
    } else Object.assign(load, { shortSince: was?.shortSince, servers: was?.servers, tests: was?.tests }); // not read this time: nothing is over, and nobody is told twice
    // the WMI query timed out (a busy machine): the biggest processes from the quick read instead
    if (!load.top.length) load.top = group(parseQuick(quick).map((p) => ({ name: `${p.name}.exe`, cmd: "", bytes: p.bytes })), appName);
    const label = (p: Prog) => useLabel(p.name, p.cmd ?? "", appName);
    if (procs.length) {
      const G = globalThis as unknown as { __mcCpuPrev?: { at: number; procs: ProcCpu[]; full?: boolean } };
      const prev = G.__mcCpuPrev;
      const sum = { total: 0, at: prev?.at };
      const usable = prev && load.at - prev.at < 10 * 60_000;
      load.cpuTop = cpuShares(usable ? prev.procs : null, procs, prev ? load.at - prev.at : 0, os.cpus().length || 1, (p) => label({ pid: p.pid, name: `${p.name}.exe`, cmd: cmdOf.get(p.pid) }), sum);
      // only when every program could be read, both times: otherwise the rest is just what the quick reading can't see
      if (usable && prev.full && list.length && typeof load.cpu === "number") load.rest = Math.max(0, Math.round(load.cpu - sum.total));
      G.__mcCpuPrev = { at: load.at, procs: procs.map(({ pid, name, cpu }) => ({ pid, name, cpu })), full: list.length > 0 };
    }
    load.busySince = busySince(readLoad(10 * 60_000)?.busySince, load.cpu, load.at);
    await import("./cpuLook").then((m) => {
      m.lookTick(load, { label, app: appName }, load.at);
      load.look = m.readLook();
    }).catch(() => {});
    // rule 273: coding sessions and what they start run one step below everything else
    await import("./giveWay").then((m) => m.giveWayTick(list)).catch(() => {});
    load.gpus = g;
  } else {
    const [out, g] = await Promise.all([run("ps", ["-axo", "rss=,comm=,args="], 10_000), gpus()]);
    load.top = group(
      out
        .split("\n")
        .map((l) => l.trim().match(/^(\d+)\s+(\S+)\s*(.*)$/))
        .filter((m): m is RegExpMatchArray => !!m)
        .map((m) => ({ name: path.basename(m[2]), cmd: m[3], bytes: Number(m[1]) * 1024 })),
    );
    load.gpus = g;
  }
  if (load.top.some((x) => /^claude(\.exe)?$/i.test(x.name))) {
    // rule 118: named by session id, so the owner can close them from any machine (checked again here first)
    const live = await import("./sessions").then((m) => m.liveClaudeProcesses()).catch(() => null);
    if (live) load.idleClaude = idleOf([...live.entries()].map(([id, x]) => ({ id, name: x.name, status: x.status, updatedAt: x.updatedAt })), load.at);
  }
  {
    const claude = load.top.find((x) => /^claude(\.exe)?$/i.test(x.name));
    const { MEM_WARN } = await import("./runPlacement");
    const slow = !!claude && !!overloadItem({ label: "", processes: claude.count, gb: claude.gb, memTotalGb: load.memTotalGb, cpu: load.cpu, pressure: memPressure(load), memWarn: MEM_WARN, idle: load.idleClaude ?? [], now: load.at });
    load.slowBy = slowSpell(readLoad(SPELL_GAP)?.slowBy, slow, load.at);
  }
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    replaceFileSync(FILE, JSON.stringify(load), 2);
  } catch {
    /* shown next time */
  }
  return load;
}
