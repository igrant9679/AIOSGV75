/**
 * Self-healing (rule 173), the pure part: which problems the master fixes by itself, when, how often, and what the
 * owner is told. No fs, no imports: scripts/test-self-heal.mjs checks it.
 *
 * The owner (LevelUp "Daedalus Tasks" #18, chosen 2026-12-15): "System should resolve OneDrive sync issues, hung
 * process, updates to local instances". Two remedies, both upkeep that changes no files and starts no AI work:
 *   onedrive  restart that machine's OneDrive (the remedy Microsoft gives: OneDrive.exe /shutdown, then start it).
 *             For a machine whose heartbeat stopped arriving through the vault while it answers on the LAN
 *             (`syncStalled`, rule 56) for STALL_MS, and for a machine that failed the self-test's shared-memory or
 *             reporting part (rule 167). At most once per TRY_GAP_MS and MAX_TRIES_DAY a day per machine.
 *   behind    a machine on an older build than the master, which has served its own for MASTER_SETTLED_MS, gets the
 *             ordinary "update when back" wait (rule 88), once per master commit. Only up to what the master runs:
 *             never a release the master hasn't taken itself, so Legion7 stays first.
 * Hung processes were already handled before this rule: a job's CLI is stopped at its time limit (runCli) and one an
 * earlier server left behind is stopped at the next start (rule 29); nothing more was needed.
 * The owner hears only what healing couldn't fix: once per machine and problem a day.
 */

export type HealProblem = "onedrive" | "behind";
export const HEAL_PROBLEMS: HealProblem[] = ["onedrive", "behind"];

export interface HealSettings {
  on: boolean;
  onedrive: boolean;
  updates: boolean;
}
export const DEFAULT_HEAL: HealSettings = { on: true, onedrive: true, updates: true };

export interface HealEntry {
  id: string;
  at: number;
  host: string;
  label: string;
  problem: HealProblem;
  /** what was done, in plain words */
  action: string;
  outcome: "tried" | "healed" | "not-healed" | "refused";
  detail: string;
}

export interface HealTrack {
  /** when each machine was first seen with its OneDrive behind (cleared when it catches up) */
  stalledSince: Record<string, number>;
  /** OneDrive restarts asked of each machine (times) */
  tries: Record<string, number[]>;
  /** OneDrive restarts waiting to be judged: host → when it was restarted */
  checks: Record<string, number>;
  /** the master commit each machine was last sent toward, and whether that was judged */
  behind: Record<string, { commit: string; at: number; done?: boolean }>;
  /** "<problem>:<host>" → when the owner was last told */
  told: Record<string, number>;
}

export interface HealFile {
  log: HealEntry[];
  track: HealTrack;
}

export const STALL_MS = 20 * 60_000;
export const TRY_GAP_MS = 2 * 60 * 60_000;
export const MAX_TRIES_DAY = 3;
/** after a restart, how long OneDrive gets to catch up before it is judged */
export const SETTLE_MS = 30 * 60_000;
export const MASTER_SETTLED_MS = 2 * 60 * 60_000;
export const LOG_KEEP = 100;
const DAY = 86_400_000;
const HOST_RE = /^[\w.-]{1,64}$/;
const COMMIT_RE = /^[0-9a-f]{7,40}$/;

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const txt = (v: unknown, max: number): string => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, max);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function cleanHealSettings(v: unknown): HealSettings {
  const o = obj(v);
  return {
    on: typeof o.on === "boolean" ? o.on : DEFAULT_HEAL.on,
    onedrive: typeof o.onedrive === "boolean" ? o.onedrive : DEFAULT_HEAL.onedrive,
    updates: typeof o.updates === "boolean" ? o.updates : DEFAULT_HEAL.updates,
  };
}

/** May healing do this kind of thing at all? */
export const healAllowed = (s: HealSettings, p: HealProblem): boolean => s.on && (p === "onedrive" ? s.onedrive : s.updates);

function cleanEntry(v: unknown): HealEntry | null {
  const o = obj(v);
  if (typeof o.id !== "string" || !/^heal-[\w-]{4,40}$/.test(o.id) || num(o.at) === undefined || !HOST_RE.test(String(o.host ?? ""))) return null;
  if (!HEAL_PROBLEMS.includes(o.problem as HealProblem)) return null;
  const outcome = ["tried", "healed", "not-healed", "refused"].includes(String(o.outcome)) ? (o.outcome as HealEntry["outcome"]) : "tried";
  return { id: o.id, at: num(o.at)!, host: String(o.host), label: txt(o.label || o.host, 80), problem: o.problem as HealProblem, action: txt(o.action, 200), outcome, detail: txt(o.detail, 400) };
}

const cleanTimes = (v: unknown, now: number): number[] => (Array.isArray(v) ? v : []).map(num).filter((t): t is number => t !== undefined && now - t < 7 * DAY).slice(-20);

export function cleanHealFile(v: unknown, now: number): HealFile {
  const o = obj(v);
  const t = obj(o.track);
  const hosts = <T>(m: unknown, f: (x: unknown) => T | undefined): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [k, x] of Object.entries(obj(m))) {
      if (!HOST_RE.test(k)) continue;
      const y = f(x);
      if (y !== undefined) out[k] = y;
    }
    return out;
  };
  const told: Record<string, number> = {};
  for (const [k, x] of Object.entries(obj(t.told))) if (/^(onedrive|behind):[\w.-]{1,64}$/.test(k) && num(x) !== undefined && now - num(x)! < 7 * DAY) told[k] = num(x)!;
  return {
    log: (Array.isArray(o.log) ? o.log : []).map(cleanEntry).filter((e): e is HealEntry => !!e).slice(-LOG_KEEP),
    track: {
      stalledSince: hosts(t.stalledSince, num),
      tries: hosts(t.tries, (x) => {
        const a = cleanTimes(x, now);
        return a.length ? a : undefined;
      }),
      checks: hosts(t.checks, (x) => (num(x) !== undefined && now - num(x)! < DAY ? num(x) : undefined)),
      behind: hosts(t.behind, (x) => {
        const b = obj(x);
        return typeof b.commit === "string" && COMMIT_RE.test(b.commit) && num(b.at) !== undefined ? { commit: b.commit, at: num(b.at)!, ...(b.done === true ? { done: true } : {}) } : undefined;
      }),
      told,
    },
  };
}

/**
 * Note which machines' OneDrive looks behind now, and which of them are due a restart. A machine stalled for under
 * STALL_MS isn't touched yet (a large upload can hold heartbeats back for a while); one that caught up is forgotten.
 */
export function onedriveDue(nodes: { host: string; online?: boolean; syncStalled?: boolean; self?: boolean }[], track: HealTrack, now: number): { track: HealTrack; due: string[] } {
  const stalledSince: Record<string, number> = {};
  const due: string[] = [];
  for (const n of nodes) {
    if (!HOST_RE.test(n.host) || n.self || !n.online || !n.syncStalled) continue;
    const since = track.stalledSince[n.host] ?? now;
    stalledSince[n.host] = since;
    if (now - since >= STALL_MS && mayTry(track, n.host, now)) due.push(n.host);
  }
  return { track: { ...track, stalledSince }, due };
}

/** Another OneDrive restart for this machine now? Not within TRY_GAP_MS of the last, and not past MAX_TRIES_DAY a day. */
export function mayTry(track: HealTrack, host: string, now: number): boolean {
  const ts = (track.tries[host] ?? []).filter((t) => now - t < DAY);
  if (ts.length >= MAX_TRIES_DAY) return false;
  return !ts.length || now - Math.max(...ts) >= TRY_GAP_MS;
}

export const noteTry = (track: HealTrack, host: string, now: number): HealTrack => ({ ...track, tries: { ...track.tries, [host]: [...(track.tries[host] ?? []).filter((t) => now - t < DAY), now] }, checks: { ...track.checks, [host]: now } });

/**
 * SETTLE_MS after a restart: is that machine's OneDrive still behind? Caught up = healed; still behind = not healed;
 * off or not seen = no verdict (dropped). Judged once each.
 */
export function onedriveVerdicts(nodes: { host: string; online?: boolean; syncStalled?: boolean }[], track: HealTrack, now: number): { healed: string[]; notHealed: string[]; track: HealTrack } {
  const healed: string[] = [];
  const notHealed: string[] = [];
  const checks = { ...track.checks };
  for (const [host, at] of Object.entries(track.checks)) {
    if (now - at < SETTLE_MS) continue;
    delete checks[host];
    const n = nodes.find((x) => x.host === host);
    if (!n || !n.online) continue;
    (n.syncStalled ? notHealed : healed).push(host);
  }
  return { healed, notHealed, track: { ...track, checks } };
}

/** Tell the owner about this machine and problem? Once a day each. */
export const shouldTell = (track: HealTrack, problem: HealProblem, host: string, now: number): boolean => {
  const at = track.told[`${problem}:${host}`];
  return !at || now - at >= DAY;
};
export const noteTold = (track: HealTrack, problem: HealProblem, host: string, now: number): HealTrack => ({ ...track, told: { ...track.told, [`${problem}:${host}`]: now } });

export interface VersionRow {
  host: string;
  label: string;
  self?: boolean;
  online?: boolean;
  commit?: string;
  /** compared with GitHub: behind only by docs */
  docsOnly?: boolean;
  /** it says it can be updated from another machine (rule 30) and allows it */
  canUpdate?: boolean;
  /** an update for it is on its way, waiting, or building */
  updating?: boolean;
}

/**
 * Which machines get the master's version by themselves. The master must be on GitHub's newest commit and have served
 * it for MASTER_SETTLED_MS (so a release reaches Legion7 first and the rest only if it held up there), no rollout may
 * be held, and each machine is sent toward one master commit once: a failed update isn't retried here (rule 88's wait
 * retries it, and the owner is told when it gives up).
 */
export function behindDue(rows: VersionRow[], master: { commit?: string; current: boolean; servingSince?: number; rolloutHeld?: boolean }, track: HealTrack, now: number): VersionRow[] {
  if (!master.commit || !COMMIT_RE.test(master.commit) || !master.current || master.rolloutHeld) return [];
  if (!master.servingSince || now - master.servingSince < MASTER_SETTLED_MS) return [];
  return rows.filter((r) => {
    if (r.self || !r.online || !HOST_RE.test(r.host) || !r.commit || !COMMIT_RE.test(r.commit)) return false;
    if (r.commit.slice(0, 7) === master.commit!.slice(0, 7) || r.docsOnly || r.updating || !r.canUpdate) return false;
    return track.behind[r.host]?.commit !== master.commit;
  });
}

export const noteBehind = (track: HealTrack, host: string, commit: string, now: number): HealTrack => ({ ...track, behind: { ...track.behind, [host]: { commit, at: now } } });

/** how long a catch-up update gets before it is judged not to have worked (a small machine builds for ~25 min) */
export const BEHIND_JUDGE_MS = 3 * 60 * 60_000;

/** Catch-up updates sent earlier: the machine now runs that commit = healed; still not after BEHIND_JUDGE_MS and not updating = not healed. */
export function behindVerdicts(rows: VersionRow[], track: HealTrack, now: number): { healed: string[]; notHealed: string[]; track: HealTrack } {
  const healed: string[] = [];
  const notHealed: string[] = [];
  const behind = { ...track.behind };
  for (const [host, b] of Object.entries(track.behind)) {
    if (b.done) continue;
    const r = rows.find((x) => x.host === host);
    if (r?.commit && r.commit.slice(0, 7) === b.commit.slice(0, 7)) {
      healed.push(host);
      behind[host] = { ...b, done: true };
    } else if (now - b.at >= BEHIND_JUDGE_MS && !(r?.updating)) {
      notHealed.push(host);
      behind[host] = { ...b, done: true };
    }
  }
  return { healed, notHealed, track: { ...track, behind } };
}

export function addEntry(f: HealFile, e: Omit<HealEntry, "id">, rand: string): HealFile {
  const entry = cleanEntry({ ...e, id: `heal-${e.at.toString(36)}-${rand.replace(/[^\w]/g, "").slice(0, 8) || "x"}` });
  return entry ? { ...f, log: [...f.log, entry].slice(-LOG_KEEP) } : f;
}

/** One line for Health and the self-test page. */
export function healSummary(s: HealSettings, f: HealFile, now: number): { level: "ok" | "info" | "warn"; text: string } {
  if (!s.on) return { level: "info", text: "Switched off: problems are only reported." };
  const day = f.log.filter((e) => now - e.at < DAY);
  const healed = day.filter((e) => e.outcome === "healed").length;
  const not = day.filter((e) => e.outcome === "not-healed");
  const off = [!s.onedrive && "OneDrive restarts", !s.updates && "catch-up updates"].filter(Boolean).join(" and ");
  const tail = off ? ` (${off} switched off)` : "";
  if (not.length) return { level: "warn", text: `${not.length} problem${not.length === 1 ? "" : "s"} it couldn't fix in the last day: ${[...new Set(not.map((e) => e.label))].join(", ")}${tail}.` };
  if (healed) return { level: "ok", text: `Fixed ${healed} problem${healed === 1 ? "" : "s"} by itself in the last day${tail}.` };
  return { level: "ok", text: `On; nothing needed fixing in the last day${tail}.` };
}
