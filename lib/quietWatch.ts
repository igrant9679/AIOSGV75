import { execFile } from "child_process";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { backText, quietStep, quietText, type QuietEntry, type QuietFacts, type QuietNode, type QuietState } from "./quietRules";
import { BACK_TRIES, claim, mayTell, mayTry, settle, type Tried } from "./steadyRules";
import { wifiGap } from "./netLinkRules";
import { cleanPower, explainGap, type PowerInfo } from "./restartRules";

const BACK_WAIT_MS = 5 * 60_000;

/**
 * Rule 100: tell the owner when a watched machine goes quiet (the master, the backup, or one that was struggling
 * when last heard from), and when it is back. Every machine runs `quietWatchTick` each minute (scheduler
 * instance); only the announcer (the master when it is on, then the backup, then by name: `isAnnouncer`, rule 105) speaks, and vault
 * Cluster/quiet.json keeps it to once per silence. Rule 215: only a machine whose own connection is steady says that
 * another is gone, and a silence counts as said only once it reached somebody (lib/steadyRules.ts).
 */

async function stateFile(): Promise<string | null> {
  try {
    const { vaultInfo } = await import("./vault");
    const dir = path.join(vaultInfo().base, "Cluster");
    return fs.existsSync(dir) ? path.join(dir, "quiet.json") : null;
  } catch {
    return null;
  }
}

async function readState(file: string): Promise<QuietState | null> {
  try {
    const raw = JSON.parse(await fsp.readFile(file, "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: QuietState = {};
    for (const [host, v] of Object.entries(raw as Record<string, Record<string, unknown> | null>)) {
      if (typeof v?.since !== "number") continue;
      const tried = Object.fromEntries(Object.entries((v.tried ?? {}) as Record<string, Partial<Tried>>).filter(([, t]) => typeof t?.at === "number" && typeof t.n === "number")) as Record<string, Tried>;
      if (typeof v.alertedAt !== "number" && !Object.keys(tried).length) continue;
      out[host] = {
        since: v.since,
        ...(typeof v.alertedAt === "number" ? { alertedAt: v.alertedAt } : {}),
        ...(typeof v.alertedBy === "string" ? { alertedBy: v.alertedBy } : {}),
        ...(v.told === false ? { told: false } : {}),
        ...(Object.keys(tried).length ? { tried } : {}),
        ...(typeof v.backSeenAt === "number" ? { backSeenAt: v.backSeenAt } : {}),
      };
    }
    return out;
  } catch (e) {
    // missing: nothing said yet; unreadable (mid-sync): say nothing this minute rather than repeat ourselves
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? {} : null;
  }
}

/** One ping (ICMP). Windows' firewall blocks these by default (Sabine-1, WINAI5), so silence proves nothing alone. */
function ping(ip: string): Promise<boolean> {
  const args = process.platform === "win32" ? ["-n", "1", "-w", "1500", ip] : ["-c", "1", "-W", "2", ip];
  return new Promise((resolve) => {
    execFile("ping", args, { windowsHide: true, timeout: 5000 }, (err, stdout) => resolve(!err && /ttl=/i.test(String(stdout))));
  });
}

/**
 * Is a machine with this address on the network at all? Its network card answers ARP whatever Windows' firewall
 * says and even while Windows itself is frozen: after a ping (which makes Windows ask), the neighbour table says
 * Reachable. Asked three times, because a Wi-Fi card that dozes answers on and off (Idris-2, 2026-12-07).
 */
function neighbourReachable(ip: string): Promise<boolean | undefined> {
  if (process.platform !== "win32" || !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return Promise.resolve(undefined);
  const ps = `$r=$false; foreach($i in 1..3){ $null = Test-Connection -ComputerName '${ip}' -Count 1 -Quiet -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800; $n = Get-NetNeighbor -IPAddress '${ip}' -ErrorAction SilentlyContinue | Select-Object -First 1; if($n -and "$($n.State)" -eq 'Reachable'){ $r=$true; break } }; if($r){'yes'}else{'no'}`;
  return new Promise((resolve) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true, timeout: 30_000 }, (err, stdout) => {
      if (err) return resolve(undefined);
      const out = String(stdout).trim();
      resolve(out.endsWith("yes") ? true : out.endsWith("no") ? false : undefined);
    });
  });
}

/** Does it still answer on the network? Asked only when its address is on one of THIS machine's networks. */
async function factsFor(host: string): Promise<QuietFacts> {
  const { knownMachine } = await import("./wake");
  const k = await knownMachine(host).catch(() => null);
  if (!k) return {};
  const wakeable = (k.wake?.adapters.length ?? 0) > 0;
  const { networkOf } = await import("./netAddrs");
  const ips = k.lanAddrs.filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a)).slice(0, 3);
  if (!ips.length || networkOf(ips) !== "same") return { wakeable };
  for (const ip of ips) if (await ping(ip)) return { answers: true, wakeable };
  let unknown = false;
  for (const ip of ips) {
    const r = await neighbourReachable(ip);
    if (r === true) return { answers: true, wakeable };
    if (r === undefined) unknown = true;
  }
  // a blocked ping alone proves nothing: only a card that doesn't answer either counts as "not there"
  return unknown ? { wakeable } : { answers: false, wakeable };
}

async function groupNodes(): Promise<{ nodes: (QuietNode & { power?: PowerInfo; cantTell?: number })[]; enabled: boolean; stalled: boolean; master: string | null }> {
  const c = await import("./cluster");
  const s = await c.clusterStatus();
  const nodes = (s.nodes as (QuietNode & { host: string; power?: unknown; cantTell?: number })[]).map((n) => ({ host: n.host, label: n.label, online: n.online, self: n.self, role: n.role, isMaster: s.master === n.host, ts: n.ts, load: n.load, power: cleanPower(n.power), cantTell: typeof n.cantTell === "number" ? n.cantTell : undefined }));
  return { nodes, enabled: s.config.enabled, stalled: !!s.selfSyncStalled, master: s.master };
}

/** Every machine, each minute. */
export async function quietWatchTick(): Promise<void> {
  const { mayJudgeOthers, tellOwner } = await import("./steady");
  const steady = await mayJudgeOthers();
  const file = await stateFile();
  if (!file) return;
  const g = await groupNodes();
  // a machine whose own OneDrive stopped sees everyone as quiet: it can't judge (rule 56)
  if (!g.enabled || g.stalled || g.nodes.length < 2) return;
  const { isAnnouncer } = await import("./masterWatchRules");
  if (!isAnnouncer(g.nodes, os.hostname(), g.master)) return;
  const state = await readState(file);
  if (!state) return;
  const { MEM_WARN } = await import("./runPlacement");
  const now = Date.now();
  const me = os.hostname();
  const step = quietStep(g.nodes, state, now, MEM_WARN, { judge: steady, again: (e) => mayTell(e, me, now) });
  // rule 131: say why it was gone. Its heartbeat carries its own System log's account; a machine that just came back
  // may not have read it yet (it reads at start and after a sleep), so its "is back" waits up to BACK_WAIT_MS for it.
  const why: Record<string, string> = {};
  step.back = step.back.filter((b) => {
    const was = state[b.node.host];
    if (!was) return true;
    // rule 215: this "is back" was tried and reached nobody: not again until its time
    if (!mayTry(was.tried, me, now)) {
      step.state[b.node.host] = was;
      return false;
    }
    const power = g.nodes.find((n) => n.host === b.node.host)?.power;
    const gap = explainGap(power, was.since, now, now);
    // rule 220: Windows ran on, and its own Wi-Fi log says the connection was gone. That log is read within a minute
    // or two of the return, so a reading from before it is worth waiting for, like the System log's account.
    const link = b.node.load?.link;
    if (gap?.kind === "running") {
      const wifi = wifiGap(link, was.since, now);
      if (wifi) gap.text = wifi;
      else if (link?.kind === "wifi" && link.at && link.at < (was.backSeenAt ?? now) && now - (was.backSeenAt ?? now) < BACK_WAIT_MS) {
        step.state[b.node.host] = { ...was, backSeenAt: was.backSeenAt ?? now };
        return false;
      }
    }
    if (gap) {
      why[b.node.host] = gap.text;
      return true;
    }
    const seen = was.backSeenAt ?? now;
    if (now - seen >= BACK_WAIT_MS) return true; // said without it
    step.state[b.node.host] = { ...was, backSeenAt: seen };
    return false;
  });
  // contents, not counts: a deferred "is back" (backSeenAt) must be saved, or its wait never ends
  if (!step.quiet.length && !step.back.length && JSON.stringify(step.state) === JSON.stringify(state)) return;
  for (const n of step.quiet) step.state[n.host] = claim(step.state[n.host], me, now);
  // claim first, so a second announcer (a moment of disagreement about who is on) sees it is being said
  await fsp.writeFile(file, JSON.stringify(step.state, null, 2)).catch(() => {});
  // what became of it: said, or free again for the next try here or on another machine (rule 215)
  const amend = async (change: (s: QuietState) => void) => {
    const cur = await readState(file);
    if (!cur) return;
    change(cur);
    await fsp.writeFile(file, JSON.stringify(cur, null, 2)).catch(() => {});
  };
  if (step.quiet.length) {
    const facts: Record<string, QuietFacts> = {};
    for (const n of step.quiet) facts[n.host] = await factsFor(n.host).catch(() => ({}));
    const note = quietText(step.quiet, facts, now, MEM_WARN);
    const said = await tellOwner(note, "machine-quiet");
    await amend((s) => {
      for (const n of step.quiet) {
        // gone from the file: it came back while this was being sent. If the owner was told, its "is back" is still due
        const there = s[n.host];
        if (there ? there.since === n.ts : said.length > 0) s[n.host] = settle(step.state[n.host], me, Date.now(), said.length > 0);
      }
    });
    console.log(`[mission-control] ${note.title}: told ${said.join(", ") || "nobody: it is tried again"}`);
  }
  if (step.back.length && !(await tellOwner(backText(step.back, why), "machine-quiet")).length)
    // the owner still believes they are gone: say it again in a while, a few times at most
    await amend((s) => {
      for (const b of step.back) {
        const was: QuietEntry | undefined = state[b.node.host];
        const tried = was && settle(was, me, Date.now(), false).tried;
        if (was && !s[b.node.host] && (tried?.[me]?.n ?? 0) < BACK_TRIES) s[b.node.host] = { ...was, tried };
      }
    });
}

// ─── for the Board ───
/** Machines that went quiet and haven't come back, for the Board (any machine: read from the vault state). */
export async function quietNow(): Promise<{ host: string; label: string; since: number; text: { title: string; body: string } }[]> {
  const file = await stateFile();
  if (!file) return [];
  const state = await readState(file);
  if (!state || !Object.keys(state).length) return [];
  const g = await groupNodes().catch(() => null);
  if (!g) return [];
  const { MEM_WARN } = await import("./runPlacement");
  const out: { host: string; label: string; since: number; text: { title: string; body: string } }[] = [];
  for (const [host, e] of Object.entries(state)) {
    const n = g.nodes.find((x) => x.host === host);
    if (!n || n.online) continue; // back: the announcer will clear it
    out.push({ host, label: n.label || host, since: e.since, text: quietText([{ ...n, ts: e.since }], {}, Date.now(), MEM_WARN) });
  }
  return out;
}
