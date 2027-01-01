/**
 * The Sessions page's time bands (pure and client-safe; tested by scripts/test-session-bands.mjs).
 *
 * Every conversation on every machine, newest first, grouped the way the owner asked (2026-12-02): what needs
 * them, what is running now, then what ran within the last 1, 4, 8, 12 and 24 hours, then days.
 */

export type BandId = "needs" | "running" | "h1" | "h4" | "h8" | "h12" | "h24" | "d3" | "d7" | "d30" | "older";

export const BANDS: { id: BandId; label: string; maxAgeMs?: number }[] = [
  { id: "needs", label: "Needs you" },
  { id: "running", label: "Running now" },
  { id: "h1", label: "Last hour", maxAgeMs: 3_600_000 },
  { id: "h4", label: "1–4 hours ago", maxAgeMs: 4 * 3_600_000 },
  { id: "h8", label: "4–8 hours ago", maxAgeMs: 8 * 3_600_000 },
  { id: "h12", label: "8–12 hours ago", maxAgeMs: 12 * 3_600_000 },
  { id: "h24", label: "12–24 hours ago", maxAgeMs: 24 * 3_600_000 },
  { id: "d3", label: "1–3 days ago", maxAgeMs: 3 * 86_400_000 },
  { id: "d7", label: "3–7 days ago", maxAgeMs: 7 * 86_400_000 },
  { id: "d30", label: "1–4 weeks ago", maxAgeMs: 30 * 86_400_000 },
  { id: "older", label: "Older" },
];

/** The window chips: how far back the list reaches ("running" = only what is running or needs you). */
export const WINDOWS: { id: string; label: string; ms: number }[] = [
  { id: "running", label: "Running", ms: 0 },
  { id: "1h", label: "1h", ms: 3_600_000 },
  { id: "4h", label: "4h", ms: 4 * 3_600_000 },
  { id: "8h", label: "8h", ms: 8 * 3_600_000 },
  { id: "12h", label: "12h", ms: 12 * 3_600_000 },
  { id: "24h", label: "24h", ms: 24 * 3_600_000 },
  { id: "3d", label: "3 days", ms: 3 * 86_400_000 },
  { id: "7d", label: "7 days", ms: 7 * 86_400_000 },
  { id: "30d", label: "30 days", ms: 30 * 86_400_000 },
  { id: "all", label: "All", ms: Infinity },
];

export interface BandInput {
  updatedAt: number;
  /** running right now (the live feed or the session's own status) */
  running: boolean;
  /** waiting on the owner: a permission prompt, or a turn that ended asking them (rule 68) */
  needsYou: boolean;
}

/** Which band a session belongs in. Needs-you wins over running: a session at a permission prompt is "running". */
export function bandOf(s: BandInput, now = Date.now()): BandId {
  if (s.needsYou) return "needs";
  if (s.running) return "running";
  const age = Math.max(0, now - (s.updatedAt || 0));
  for (const b of BANDS) if (b.maxAgeMs !== undefined && age < b.maxAgeMs) return b.id;
  return "older";
}

/** Fewer short runs than this stay in the list: a line about them is as long as they are. */
export const TUCK_FROM = 3;
/**
 * Rule 333: short runs that programs start (the daily self-test, an email being sorted, a note being written) stand behind one
 * line in their time band. They were half of the list of a quiet day and three quarters of a week's. `keep` stays in sight
 * whatever it is: it runs, waits for the owner, or is open.
 */
export function tuck<T>(rows: T[], short: (r: T) => boolean, keep: (r: T) => boolean): { shown: T[]; short: T[] } {
  const away = rows.filter((r) => short(r) && !keep(r));
  if (away.length < TUCK_FROM) return { shown: rows, short: [] };
  const gone = new Set(away);
  return { shown: rows.filter((r) => !gone.has(r)), short: away };
}

/**
 * Rule 336: the newest of a list, with a place of their own for the machines' small runs, so that a busy night of them
 * can't push the owner's sessions out. The order stays.
 */
export function newestOf<T>(rows: T[], own: (r: T) => boolean, most: number, mostOwn: number): T[] {
  let real = 0;
  let small = 0;
  return rows.filter((r) => (own(r) ? small++ < mostOwn : real++ < most));
}

/** Inside the chosen window? Running and needs-you sessions are always shown. */
export function inWindow(s: BandInput, windowMs: number, now = Date.now()): boolean {
  if (s.needsYou || s.running) return true;
  return now - (s.updatedAt || 0) < windowMs;
}
