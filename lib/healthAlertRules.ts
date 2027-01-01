/**
 * Rule 237: when a health check is worth a message. Pure, no imports: scripts/test-health-alerts.mjs.
 *
 * On 2026-12-26 at 5:20 PM the owner was told "OneDrive sync is healthy again" while it had stood still since 1:00 PM:
 * the check had gone from failing to a warning ("Daedalus restarts it at 5:35"), and anything that wasn't "failing" was
 * announced as healthy. Now "healthy again" is said when the check really is well, and a check that swings between
 * failing and a warning is one problem, not a new one each time.
 */
export type AlertLevel = "ok" | "info" | "warn" | "fail" | "skip";
export interface AlertCheck {
  id: string;
  label: string;
  level: AlertLevel;
  detail: string;
  fix?: string;
  /** another duty has told the owner about this failure (rule 235) */
  told?: boolean;
  /** what is wrong stands in the Inbox as a card of its own, which rings: Health says neither that nor that it is over */
  card?: boolean;
}
/** A sign-in that ran out has its "Sign in again" card (rules 72, 200). On 30 December 2026 one of them rang twice within a minute. `carded`: the check says so itself (a test server that fills the memory, rule 332). */
export const hasCard = (c: { id: string; level: AlertLevel; signIn?: string; carded?: boolean }): boolean => c.level === "fail" && (c.carded === true || (c.id === "claude-login" && (c.signIn === "out" || c.signIn === "failing")) || c.id === "hermes-signin");
/** A check that was only a warning for this long and fails again is news again. */
export const EASED_MS = 6 * 60 * 60_000;

export interface AlertMemory {
  /** check id → "fail": the owner was told, and hasn't been told that it is well */
  notified: Record<string, AlertLevel>;
  /** check id → since when a told failure has been a warning only */
  eased: Record<string, number>;
}

export function healthAlerts(checks: AlertCheck[], was: { notified?: Record<string, AlertLevel>; eased?: Record<string, number> }, now: number): AlertMemory & { say: string[] } {
  const notified = { ...(was.notified ?? {}) };
  const eased = { ...(was.eased ?? {}) };
  const say: string[] = [];
  for (const c of checks) {
    const known = notified[c.id] === "fail";
    if (c.level === "fail" && c.card && !known) continue;
    if (c.level === "fail") {
      const again = eased[c.id] !== undefined && now - eased[c.id] >= EASED_MS;
      if ((!known || again) && !c.told) say.push(`⚠️ ${c.label}: ${c.detail}${c.fix ? `\nFix: ${c.fix}` : ""}`);
      notified[c.id] = "fail";
      delete eased[c.id];
    } else if (!known || c.level === "skip") continue; // skipped: it can't say either way
    else if (c.level === "warn") eased[c.id] ??= now;
    else {
      say.push(`✅ ${c.label} is healthy again.`);
      delete notified[c.id];
      delete eased[c.id];
    }
  }
  return { notified, eased, say };
}
