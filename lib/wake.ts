import { spawn } from "child_process";
import dgram from "dgram";
import fs from "fs";
import os from "os";
import path from "path";
import { broadcastOf, cleanWake, magicPacket, wakeMacs, type WakeInfo } from "./wakeRules";
import { replaceFileSync } from "./safeWrite";

/**
 * Wake a machine that is off (rule 94). Each machine records its own network cards and the settings that decide
 * whether it can be woken (data/wake-info.json, read without administrator rights) and carries them in its
 * heartbeat, so the others still know them when it is off; every machine also keeps the last ones it saw for each
 * machine (data/wake-known.json) in case a heartbeat file goes missing. A wake request names a MACHINE only: the
 * addresses come from the sender's own records, never from the request.
 */

const DATA = () => path.join(process.cwd(), "data");
const INFO_FILE = () => path.join(DATA(), "wake-info.json");
const KNOWN_FILE = () => path.join(DATA(), "wake-known.json");

let cached: { mtime: number; info: WakeInfo | null } | null = null;

/** This machine's recorded wake settings (null until the first read). Cheap: the heartbeat calls it every tick. */
export function readWakeInfo(): WakeInfo | null {
  try {
    const st = fs.statSync(INFO_FILE());
    if (cached && cached.mtime === st.mtimeMs) return cached.info;
    const info = cleanWake(JSON.parse(fs.readFileSync(INFO_FILE(), "utf8")));
    cached = { mtime: st.mtimeMs, info };
    return info;
  } catch {
    return null;
  }
}

// Physical cards with an address; each card's wake options from its driver's advanced settings (readable without
// an administrator, unlike Get-NetAdapterPowerManagement); Fast startup and automatic sign-in from the registry.
const PS = [
  "$ErrorActionPreference='SilentlyContinue'",
  "$a=@(Get-NetAdapter -Physical | Where-Object { $_.MacAddress } | ForEach-Object {",
  "  $p=@(Get-NetAdapterAdvancedProperty -Name $_.Name)",
  "  $m=$p | Where-Object { $_.DisplayName -match 'Magic Packet' } | Select-Object -First 1",
  "  $s=$p | Where-Object { $_.DisplayName -match 'Shutdown Wake|Wake from (power )?off|WOL.*Shutdown' -and $_.DisplayName -notmatch 'Speed' } | Select-Object -First 1",
  "  [pscustomobject]@{ mac=$_.MacAddress; wired=($_.PhysicalMediaType -eq '802.3' -or $_.MediaType -eq '802.3'); up=($_.Status -eq 'Up'); name=$_.InterfaceDescription;",
  "    magic=$(if ($m) { $m.DisplayValue -match 'Enabled|On' } else { $null }); shutdown=$(if ($s) { $s.DisplayValue -match 'Enabled|On' } else { $null }) } })",
  "$hb=(Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name HiberbootEnabled).HiberbootEnabled",
  "$al=(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon').AutoAdminLogon",
  "[pscustomobject]@{ adapters=$a; fastStartup=$(if ($null -eq $hb) { $null } else { $hb -eq 1 }); autoLogon=($al -eq '1') } | ConvertTo-Json -Depth 4 -Compress",
].join("\n");

function run(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    let out = "";
    const c = spawn(cmd, args, { windowsHide: true });
    const t = setTimeout(() => c.kill(), timeoutMs);
    c.stdout?.on("data", (d) => (out += d));
    c.on("close", () => {
      clearTimeout(t);
      resolve(out);
    });
    c.on("error", () => {
      clearTimeout(t);
      resolve("");
    });
  });
}

/** Read this machine's cards and settings again and save them. Never throws. */
export async function refreshWakeInfo(): Promise<WakeInfo | null> {
  let info: WakeInfo | null = null;
  if (process.platform === "win32") {
    const out = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", PS], 60_000);
    try {
      const raw = JSON.parse(out.trim());
      info = cleanWake({ ...raw, adapters: Array.isArray(raw.adapters) ? raw.adapters : raw.adapters ? [raw.adapters] : [], at: Date.now() });
    } catch {
      info = null;
    }
  }
  if (!info || !info.adapters.length) {
    // elsewhere, or PowerShell said nothing: the cards Node can see (connected ones only), settings unknown
    const adapters = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
      (list ?? []).filter((a) => !a.internal && a.family === "IPv4").map((a) => ({ mac: a.mac, wired: /ethernet|^eth|^en/i.test(name) && !/wi-?fi|wlan/i.test(name), up: true, magic: null, shutdown: null, name })),
    );
    info = cleanWake({ adapters, fastStartup: null, autoLogon: null, at: Date.now() });
  }
  if (!info) return null;
  try {
    fs.mkdirSync(DATA(), { recursive: true });
    replaceFileSync(INFO_FILE(), JSON.stringify(info, null, 2));
  } catch {
    /* the heartbeat just carries nothing new */
  }
  return info;
}

type Known = Record<string, { label: string; lanAddrs: string[]; wake: WakeInfo; seenAt: number }>;

function readKnown(): Known {
  try {
    return JSON.parse(fs.readFileSync(KNOWN_FILE(), "utf8")) as Known;
  } catch {
    return {};
  }
}

/** Remember every machine's latest wake settings (scheduler instance, every few minutes). */
export async function rememberWake(): Promise<void> {
  const { clusterStatus } = await import("./cluster");
  const known = readKnown();
  let changed = false;
  for (const n of (await clusterStatus()).nodes as { host: string; label?: string; lanAddrs?: string[]; wake?: unknown; ts?: number }[]) {
    const w = cleanWake(n.wake);
    if (!w || !w.adapters.length || n.host === os.hostname()) continue;
    const was = known[n.host];
    const lanAddrs = (n.lanAddrs ?? []).filter((a) => /^\d{1,3}(\.\d{1,3}){3}$/.test(a)).slice(0, 4);
    if (was && JSON.stringify(was.wake.adapters) === JSON.stringify(w.adapters) && JSON.stringify(was.lanAddrs) === JSON.stringify(lanAddrs)) continue;
    known[n.host] = { label: n.label || n.host, lanAddrs, wake: w, seenAt: n.ts ?? Date.now() };
    changed = true;
  }
  if (changed) replaceFileSync(KNOWN_FILE(), JSON.stringify(known, null, 2));
}

let lastRefresh = 0;
/** Scheduler instance, every 5 minutes: read this machine's settings every 6 hours, remember everyone's. */
export async function wakeTick(): Promise<void> {
  if (Date.now() - lastRefresh > 6 * 60 * 60_000 || !readWakeInfo()) {
    lastRefresh = Date.now();
    await refreshWakeInfo();
  }
  await rememberWake().catch(() => {});
}

/** What this machine knows about another one: its heartbeat (which outlives it in the vault), else its own record. */
export async function knownMachine(host: string): Promise<{ host: string; label: string; online: boolean; lanAddrs: string[]; wake: WakeInfo | null } | null> {
  const { clusterStatus } = await import("./cluster");
  const n = ((await clusterStatus()).nodes as { host: string; label?: string; online?: boolean; lanAddrs?: string[]; wake?: unknown }[]).find((x) => x.host.toLowerCase() === host.toLowerCase());
  const k = readKnown()[n?.host ?? host];
  if (!n && !k) return null;
  const wake = cleanWake(n?.wake) ?? k?.wake ?? null;
  return { host: n?.host ?? host, label: n?.label || k?.label || host, online: n?.online === true, lanAddrs: n?.lanAddrs?.length ? n.lanAddrs : k?.lanAddrs ?? [], wake: wake?.adapters.length ? wake : k?.wake ?? wake };
}

/** Send the magic packet from THIS machine: to every broadcast address of its own networks and the general one. */
async function sendFromHere(macs: string[]): Promise<string[]> {
  const targets = new Set<string>(["255.255.255.255"]);
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (/vEthernet|VirtualBox|VMware|WSL|Hyper-V|Loopback|docker|Tailscale|ZeroTier/i.test(name)) continue;
    for (const a of list ?? []) {
      if (a.family !== "IPv4" || a.internal || !a.cidr) continue;
      const b = broadcastOf(a.address, Number(a.cidr.split("/")[1]));
      if (b) targets.add(b);
    }
  }
  const sock = dgram.createSocket("udp4");
  await new Promise<void>((resolve, reject) => sock.bind(0, () => resolve()).once("error", reject));
  sock.setBroadcast(true);
  try {
    for (let round = 0; round < 3; round++)
      for (const mac of macs)
        for (const addr of targets)
          for (const port of [9, 7])
            await new Promise<void>((resolve) => sock.send(magicPacket(mac), port, addr, () => resolve()));
  } finally {
    sock.close();
  }
  return [...targets];
}

export interface WakeResult {
  ok: boolean;
  /** the machine that sent the packet */
  by?: string;
  message: string;
}

/**
 * Wake `host`: from here when it is on one of this machine's networks, else through an online machine that is
 * (POST /peer/wake, which decides with its own records). `relayed` stops a second hop.
 */
export async function wakeMachine(host: string, opts: { relayed?: boolean } = {}): Promise<WakeResult> {
  const target = await knownMachine(host);
  if (!target) return { ok: false, message: `No machine called ${host} is known here.` };
  if (target.online) return { ok: false, message: `${target.label} is on already.` };
  const macs = wakeMacs(target.wake);
  if (!macs.length) return { ok: false, message: `${target.label}'s network cards were never recorded (it hasn't run this version of Daedalus while on), so it can't be woken from here yet. Switch it on by hand once.` };
  const me = os.hostname();
  const { networkOf } = await import("./netAddrs");
  const label = (await (await import("./cluster")).readConfig()).label || me;
  if (networkOf(target.lanAddrs) !== "other") {
    const sentTo = await sendFromHere(macs);
    const wired = target.wake?.adapters.some((a) => a.wired);
    return {
      ok: true,
      by: label,
      message: `Sent the wake signal to ${target.label} from ${label} (${macs.length} card${macs.length === 1 ? "" : "s"}, ${sentTo.length} address${sentTo.length === 1 ? "" : "es"}). If Wake-on-LAN is allowed in its BIOS it should show as on within about two minutes.${wired ? "" : " It only has Wi-Fi recorded, which rarely wakes a PC that is off."}`,
    };
  }
  if (opts.relayed) return { ok: false, message: `${target.label} isn't on ${label}'s network.` };
  // another network (Area51, the web front's machine away from home…): ask a machine that is on the target's
  const { clusterStatus } = await import("./cluster");
  const nodes = ((await clusterStatus()).nodes as { host: string; label?: string; online?: boolean; lanAddrs?: string[] }[]).filter((n) => n.online && n.host !== me && n.host !== target.host);
  const prefix = (ip: string) => ip.split(".").slice(0, 3).join(".");
  const near = (n: { lanAddrs?: string[] }) => (n.lanAddrs ?? []).some((a) => target.lanAddrs.some((t) => prefix(t) === prefix(a)));
  const { peerFetch } = await import("./peer");
  const tried: string[] = [];
  for (const n of [...nodes.filter(near), ...nodes.filter((n) => !near(n))].slice(0, 4)) {
    try {
      const r = await peerFetch<WakeResult>(n.host, "/peer/wake", { method: "POST", body: { host: target.host }, timeoutMs: 20_000, force: true });
      if (r.ok) return r;
      tried.push(`${n.label || n.host}: ${r.message}`);
    } catch (e) {
      tried.push(`${n.label || n.host}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  // nothing answered directly or through the web front (a machine away from home that isn't on the front, like
  // Area51): leave the request in the vault, where a machine on its network picks it up (wakeRequestTick)
  const asked = await askThroughVault(target.host, label).catch(() => false);
  if (asked)
    return {
      ok: true,
      by: label,
      message: `No machine on ${target.label}'s network could be reached from ${label}${tried.length ? ` (${tried.join("; ")})` : ""}, so the request was left in the vault: a machine there that is on sends the wake signal once OneDrive has carried it, usually within a few minutes.`,
    };
  return { ok: false, message: `${target.label} is on another network than ${label}, and no machine on its network answered${tried.length ? ` (${tried.join("; ")})` : " (none of them is on)"}.` };
}

// ─── a wake asked for through the vault (rule 94): names a machine only, like POST /peer/wake ───
const REQUEST_TTL_MS = 20 * 60_000;
async function requestsDir(): Promise<string> {
  const { vaultInfo } = await import("./vault");
  return path.join(vaultInfo().base, "Cluster", "wake-requests");
}
interface WakeRequest {
  host: string;
  by: string;
  byLabel: string;
  at: number;
  sentBy?: string;
  sentAt?: number;
  message?: string;
}

async function askThroughVault(host: string, byLabel: string): Promise<boolean> {
  const dir = await requestsDir();
  await fs.promises.mkdir(dir, { recursive: true });
  const req: WakeRequest = { host, by: os.hostname(), byLabel, at: Date.now() };
  await fs.promises.writeFile(path.join(dir, `${host.replace(/[^\w.-]/g, "_")}.json`), JSON.stringify(req, null, 2));
  return true;
}

/** Every machine, each minute: carry out a wake left in the vault for a machine on this one's network. */
export async function wakeRequestTick(): Promise<void> {
  const dir = await requestsDir().catch(() => "");
  if (!dir) return;
  const files = await fs.promises.readdir(dir).catch(() => [] as string[]);
  for (const f of files.filter((x) => x.endsWith(".json"))) {
    const p = path.join(dir, f);
    let r: WakeRequest;
    try {
      r = JSON.parse(await fs.promises.readFile(p, "utf8"));
    } catch {
      continue;
    }
    if (Date.now() - (r.at || 0) > 24 * 60 * 60_000) {
      await fs.promises.unlink(p).catch(() => {});
      continue;
    }
    if (r.sentAt || Date.now() - (r.at || 0) > REQUEST_TTL_MS || typeof r.host !== "string" || !/^[\w.-]{1,64}$/.test(r.host)) continue;
    const target = await knownMachine(r.host);
    if (!target || target.online || !target.lanAddrs.length) continue;
    const { networkOf } = await import("./netAddrs");
    if (networkOf(target.lanAddrs) === "other") continue; // not this machine's network: one at home does it
    const res = await wakeMachine(r.host, { relayed: true });
    const label = (await (await import("./cluster")).readConfig()).label || os.hostname();
    await fs.promises.writeFile(p, JSON.stringify({ ...r, sentBy: label, sentAt: Date.now(), message: res.message.slice(0, 300) } satisfies WakeRequest, null, 2)).catch(() => {});
    const { logRemote } = await import("./remoteLog");
    await logRemote({ id: `wake-${Date.now().toString(36)}`, dir: "in", host: os.hostname(), hostLabel: label, from: String(r.by || "unknown").slice(0, 64), kind: "wake", via: "vault", what: `Wake ${r.host}`, outcome: res.ok ? "accepted" : "refused", ...(res.ok ? {} : { reason: res.message.slice(0, 200) }) }).catch(() => {});
  }
}

