/**
 * Rule 172: what the weekly Ops Tuner and the Chief of Staff brief are told about how each agent did.
 * Pure (no fs, no imports), so scripts/test-ops-rules.mjs can check it.
 *
 * The usage meter (lib/usage.ts) records only direct agent calls: missions, schedules and chats. Session jobs
 * (the Hermes front door, Work, the Hub's Agent mode, replies, local tasks) never reached it, so on 15 Dec 2026 both
 * reports said "Hermes is failing every run": three failures from 11-13 Dec, before Hermes 1.0.3 and the front door
 * fixes, while dozens of front-door answers since then counted for nothing. Both kinds are now shown, each line
 * says when it last failed, and a run of failures that stopped is said to have stopped.
 */

export type UsageRow = { ts: number; agent: string; ms: number; costUsd?: number; ok: boolean };
export type JobRow = {
  mode?: string;
  tool?: string;
  bot?: string;
  door?: boolean;
  status?: string;
  createdAt?: number;
  startedAt?: number;
  finishedAt?: number;
  origin?: string;
};

type Tally = { runs: number; ok: number; fails: number; ms: number; timed: number; spend: number; lastFail?: number; lastOk?: number };

const add = (m: Map<string, Tally>, key: string): Tally => {
  let t = m.get(key);
  if (!t) {
    t = { runs: 0, ok: 0, fails: 0, ms: 0, timed: 0, spend: 0 };
    m.set(key, t);
  }
  return t;
};

const day = (ts: number) => new Date(ts).toISOString().slice(0, 10);

/** One line per agent: runs, cost, average time, failures and when they last happened. */
function line(name: string, t: Tally): string {
  const avg = t.timed ? `, avg ${(t.ms / t.timed / 1000).toFixed(1)}s` : "";
  const cost = t.spend > 0 ? `, $${t.spend.toFixed(2)}` : "";
  let fails = `, ${t.fails} failed`;
  if (t.fails && t.lastFail) {
    fails += ` (last failure ${day(t.lastFail)}`;
    if (t.lastOk && t.lastOk > t.lastFail) fails += `; it has worked since, last on ${day(t.lastOk)}`;
    fails += ")";
  }
  return `- ${name}: ${t.runs} run${t.runs === 1 ? "" : "s"}${cost}${avg}${fails}`;
}

/** Direct agent calls (lib/usage.ts entries) since `since`. */
export function usageLines(rows: UsageRow[], since: number): string[] {
  const m = new Map<string, Tally>();
  for (const e of rows) {
    if (!e || typeof e.ts !== "number" || e.ts < since || typeof e.agent !== "string") continue;
    const t = add(m, e.agent);
    t.runs++;
    t.spend += typeof e.costUsd === "number" ? e.costUsd : 0;
    if (typeof e.ms === "number" && e.ms > 0) {
      t.ms += e.ms;
      t.timed++;
    }
    if (e.ok) {
      t.ok++;
      t.lastOk = Math.max(t.lastOk ?? 0, e.ts);
    } else {
      t.fails++;
      t.lastFail = Math.max(t.lastFail ?? 0, e.ts);
    }
  }
  return [...m.entries()].sort((a, b) => b[1].runs - a[1].runs).map(([k, t]) => line(k, t));
}

/** The name a session job is counted under: "hermes · neon (front door)", "claude", "local". */
export function jobAgent(j: JobRow): string {
  if (j.mode === "local") return "local model task";
  const tool = typeof j.tool === "string" && j.tool ? j.tool : "unknown";
  const bot = typeof j.bot === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(j.bot) ? ` · ${j.bot}` : "";
  return `${tool}${bot}${j.door ? " (front door)" : ""}`;
}

const WORK_MODES = new Set(["new", "reply", "local"]);
const ENDED = new Set(["done", "error", "expired"]);

/** Session jobs that ended since `since`: AI work only (new, reply, local), never updates, setup or checks. */
export function jobLines(jobs: JobRow[], since: number): string[] {
  const m = new Map<string, Tally>();
  for (const j of jobs) {
    if (!j || !WORK_MODES.has(String(j.mode)) || !ENDED.has(String(j.status))) continue;
    const at = j.finishedAt ?? j.createdAt ?? 0;
    if (at < since) continue;
    const t = add(m, jobAgent(j));
    t.runs++;
    if (j.startedAt && j.finishedAt && j.finishedAt >= j.startedAt) {
      t.ms += j.finishedAt - j.startedAt;
      t.timed++;
    }
    if (j.status === "done") {
      t.ok++;
      t.lastOk = Math.max(t.lastOk ?? 0, at);
    } else {
      t.fails++;
      t.lastFail = Math.max(t.lastFail ?? 0, at);
    }
  }
  return [...m.entries()].sort((a, b) => b[1].runs - a[1].runs).map(([k, t]) => line(k, t));
}
