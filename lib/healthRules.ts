/**
 * Rule 228: Health opens at once. Opening it used to wait for a whole run of the checks when the last one was over ten
 * minutes old: 18 s on Legion7 and 17 s on WINAI5 (OpenClaw alone takes that long to say its version), with nothing on
 * the page. The last report is shown straight away and the run happens behind it. Pure; scripts/test-health-rules.mjs.
 */
export const REPORT_FRESH_MS = 10 * 60_000;
/** older than this, the last report says too little about now: wait for a run */
export const REPORT_SHOW_MS = 3 * 60 * 60_000;

/** "fresh": show it; "last": show it and check again behind it; "wait": there is nothing worth showing yet. */
export function snapshotPlan(o: { host: string; report?: { host: string; checkedAt: number } | null; now: number; force?: boolean }): "fresh" | "last" | "wait" {
  if (o.force || !o.report || o.report.host !== o.host) return "wait";
  const age = o.now - o.report.checkedAt;
  if (!Number.isFinite(age) || age < -60_000 || age > REPORT_SHOW_MS) return "wait"; // a clock that moved, or yesterday's
  return age < REPORT_FRESH_MS ? "fresh" : "last";
}
