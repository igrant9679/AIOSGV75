/**
 * A machine that stops checking in (rule 100). Pure: scripts/test-quiet.mjs.
 *
 * 2026-12-06: Idris-2 (16 GB, 12-18 Claude processes, CPU 100%, memory 91%) stopped checking in and stayed silent
 * for an hour. Nothing said so: the owner found out only because an update never reached it. Machines are switched
 * off all the time (Raider18 often is), so a quiet machine alone is no news. It is news when the machine was the
 * master or the backup, or when it was struggling the last time it was heard from: that is a machine that froze.
 */

import type { NetLink } from "./netLinkRules";

// the same comfortable limit as rule 98 (lib/claudeLoadRules.ts claudeLimit), inlined: this file is run by the test alone
const claudeLimit = (gb: number | undefined) => Math.max(6, Math.round((gb ?? 16) * 0.5));

/** how long a watched machine may be silent before the owner is told (an update's restart takes about 2 minutes) */
export const QUIET_ALERT_MS = 15 * 60_000;
/** silent longer than this when first noticed: it was switched off long ago (or this machine was), nothing to say */
export const QUIET_MAX_MS = 6 * 60 * 60_000;
/** machines that went quiet within this long of each other went together: a power cut or the network */
export const TOGETHER_MS = 5 * 60_000;

export interface QuietLoad {
  cpu?: number;
  memUsed: number;
  memTotalGb: number;
  commitUsed?: number;
  top?: { name: string; count: number; gb: number }[];
  link?: NetLink;
}

export interface QuietNode {
  host: string;
  label?: string;
  online?: boolean;
  self?: boolean;
  role?: string;
  isMaster?: boolean;
  /** when it was last heard from */
  ts: number;
  load?: QuietLoad;
}

/** What was wrong with it when last heard from: ["memory 91%", "CPU 100%", "18 Claude processes"]; [] = fine. */
export function strainOf(load: QuietLoad | undefined, memWarn = 85): string[] {
  if (!load) return [];
  const out: string[] = [];
  const p = typeof load.commitUsed === "number" ? load.commitUsed : load.memUsed;
  if (p >= memWarn) out.push(`memory ${p}%`);
  if ((load.cpu ?? 0) >= 90) out.push(`CPU ${load.cpu}%`);
  const claude = (load.top ?? []).find((x) => /^claude(\.exe)?$/i.test(x.name));
  if (claude && claude.count > claudeLimit(load.memTotalGb)) out.push(`${claude.count} Claude processes`);
  return out;
}

/** Why the owner cares when this machine goes quiet; null = a machine switched off as usual. */
export function watchReason(n: QuietNode, memWarn = 85): "master" | "backup" | "strained" | null {
  if (n.isMaster || n.role === "primary") return "master";
  if (n.role === "backup") return "backup";
  return strainOf(n.load, memWarn).length ? "strained" : null;
}

export interface QuietEntry {
  /** last heard from (the node's ts when it was found quiet) */
  since: number;
  /** rule 215: told only when `alertedAt` is set and `told` isn't false (lib/steadyRules.ts Claim) */
  alertedAt?: number;
  alertedBy?: string;
  told?: boolean;
  tried?: Record<string, { at: number; n: number }>;
  /** rule 131: seen back at, while its "is back" waits (5 min at most) for its own account of why it was gone */
  backSeenAt?: number;
}
export type QuietState = Record<string, QuietEntry>;

export interface QuietStep {
  state: QuietState;
  /** went quiet now, worth telling */
  quiet: QuietNode[];
  /** told about before, checking in again */
  back: { node: QuietNode; minutes: number }[];
}

/**
 * One look at the group. `state` is what was already said (vault Cluster/quiet.json); the result is the new state
 * and what to say. A machine is said to be quiet once per silence, and back once after that.
 *
 * Rule 215: `judge` false = this machine's own connection isn't steady, so it says nothing new about the others;
 * `again` says whether a silence that reached nobody may be told now; and "is back" is only for a silence the owner
 * was told about.
 */
export function quietStep(nodes: QuietNode[], state: QuietState, now: number, memWarn = 85, o: { judge?: boolean; again?: (e: QuietEntry) => boolean } = {}): QuietStep {
  const next: QuietState = { ...state };
  const quiet: QuietNode[] = [];
  const back: QuietStep["back"] = [];
  for (const n of nodes) {
    const was = state[n.host];
    if (n.online || n.self) {
      if (was) {
        if (was.alertedAt && was.told !== false) back.push({ node: n, minutes: Math.max(1, Math.round((now - was.since) / 60_000)) });
        delete next[n.host];
      }
      continue;
    }
    if (o.judge === false) continue; // cut off: from here everyone looks gone
    const same = was && was.since === n.ts ? was : undefined;
    if (same && ((same.alertedAt && same.told !== false) || !o.again?.(same))) continue; // already said, or tried a moment ago
    const silent = now - n.ts;
    if (!n.ts || silent < QUIET_ALERT_MS || silent > QUIET_MAX_MS) continue;
    if (!watchReason(n, memWarn)) continue;
    next[n.host] = { ...(same?.tried ? { tried: same.tried } : {}), since: n.ts, alertedAt: now };
    quiet.push(n);
  }
  return { state: next, quiet, back };
}

/** rule 101 linkHint, inlined (this file is run by the test alone): unsteady Wi-Fi when last heard from */
function wifiHint(l: NetLink | undefined): string {
  if (!l || l.kind !== "wifi") return l?.kind === "none" ? "When last heard from it had no network connection." : "";
  const weak = typeof l.signal === "number" && l.signal < 70;
  const drops = (l.drops24h ?? 0) >= 3;
  if (!weak && !drops) return "";
  const bits = [weak ? `${l.signal}% signal` : "", l.drops24h ? `${l.drops24h} drops in the day before` : ""].filter(Boolean);
  return `It was on unsteady Wi-Fi (${bits.join(", ")})${l.cableFree ? ", with its cable port free" : ""}, so its connection may simply have dropped.`;
}

const clock = (ms: number) => {
  const d = new Date(ms);
  let h = d.getHours();
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${String(d.getMinutes()).padStart(2, "0")} ${ap}`;
};
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export interface QuietFacts {
  /** its network card answers on this machine's network (ping or ARP): true / false; undefined = can't tell */
  answers?: boolean;
  /** its network cards were recorded, so Fleet → Wake can try */
  wakeable?: boolean;
}

/**
 * What the owner is told. Several machines that went quiet together get one message: that is a power cut or the
 * network, not each machine's own trouble.
 */
export function quietText(nodes: QuietNode[], facts: Record<string, QuietFacts>, now: number, memWarn = 85): { title: string; body: string } {
  const name = (n: QuietNode) => n.label || n.host;
  const sorted = [...nodes].sort((a, b) => a.ts - b.ts);
  const together = sorted.length > 1 && sorted[sorted.length - 1].ts - sorted[0].ts <= TOGETHER_MS;
  if (together) {
    const roles = sorted.filter((n) => watchReason(n, memWarn) === "master").map(name);
    return {
      title: `${sorted.length} machines went quiet at once`,
      body: `${list(sorted.map(name))}: nothing heard since about ${clock(sorted[0].ts)}. Several at once usually means a power cut, or the internet or network dropped where they are.${roles.length ? ` ${list(roles)} was the master: the backup should take over.` : ""}`,
    };
  }
  const parts = sorted.map((n) => {
    const mins = Math.round((now - n.ts) / 60_000);
    const strain = strainOf(n.load, memWarn);
    const f = facts[n.host] ?? {};
    const why = watchReason(n, memWarn);
    const s: string[] = [`Nothing heard from ${name(n)} since ${clock(n.ts)} (${mins} min).`];
    if (strain.length) s.push(`When last heard from it was struggling (${strain.join(", ")}), so it has probably frozen.`);
    const wifi = wifiHint(n.load?.link);
    if (wifi) s.push(wifi);
    if (f.answers === true) s.push("It still answers on the network, so Windows is up but Daedalus there isn't answering: restart it if it doesn't recover.");
    else if (f.answers === false) s.push(`It doesn't answer on the network: switched off, asleep, or its connection dropped.${f.wakeable ? " Fleet → Wake & power cuts can try to wake it." : ""}`);
    if (why === "master") s.push("It was the master: the backup should take over schedules and Telegram.");
    if (why === "backup") s.push("It is the backup: if the master goes off now, nothing takes over.");
    return s.join(" ");
  });
  return { title: sorted.length === 1 ? `${name(sorted[0])} went quiet` : `${sorted.length} machines went quiet`, body: parts.join("\n") };
}

/** rule 131: `why` (host → a sentence from its own System log, lib/restartRules.ts explainGap) says why it was gone. */
export function backText(items: QuietStep["back"], why: Record<string, string> = {}): { title: string; body: string } {
  const name = (n: QuietNode) => n.label || n.host;
  if (items.length === 1) {
    const w = why[items[0].node.host];
    return { title: `${name(items[0].node)} is back`, body: `Checking in again after ${items[0].minutes} min quiet.${w ? ` ${w}` : ""}` };
  }
  return { title: `${items.length} machines are back`, body: items.map((b) => `${name(b.node)} (quiet ${b.minutes} min)${why[b.node.host] ? `: ${why[b.node.host].replace(/^It /, "it ").replace(/.$/, "")}` : ""}`).join("; ") + "." };
}
