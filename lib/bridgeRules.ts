/**
 * What the master's status note (Bridge/Status.md) and the ops digest say about machines and schedules. Pure, so
 * scripts/test-bridge-rules.mjs covers it. The morning brief (the "Chief of Staff" schedule) is written by a model
 * from these lines, so a stale or one-sided line here becomes advice to the owner (2026-12-17: a machine retired on
 * 9 Dec reported as "gone quiet", Area51's view at boot time as "3 of 5 machines offline", and a schedule the backup
 * ran as designed listed as something to watch).
 */

export interface HealthReport {
  host: string;
  label: string;
  worst: string;
  checkedAt: number;
  checks: { id?: string; level: string; label: string; detail: string }[];
}

export interface HealthLine {
  label: string;
  worst: string;
  at: number;
  issues: string[];
  /** the report is older than STALE_REPORT_MS: its issues are not repeated */
  stale?: boolean;
}

/** A health report older than this says how the machine was then, not now. */
export const STALE_REPORT_MS = 24 * 60 * 60_000;

/**
 * Health lines for the status note:
 * - a retired machine is left out (it never reports again, and isn't a machine of the group);
 * - a report older than a day is one line saying so, without its old issues;
 * - who is offline is the writer's (the master's) call: another machine's "Machine group" check is its own view,
 *   often taken while machines were still starting, so only the writer's own counts.
 */
export function healthLines(reports: HealthReport[], o: { self: string; isRetired: (host: string) => boolean; now: number }): HealthLine[] {
  const out: HealthLine[] = [];
  for (const r of reports) {
    if (!r || typeof r.host !== "string" || o.isRetired(r.host)) continue;
    const at = Number(r.checkedAt) || 0;
    if (o.now - at > STALE_REPORT_MS) {
      out.push({ label: r.label, worst: r.worst, at, issues: [], stale: true });
      continue;
    }
    const mine = r.host.toLowerCase() === o.self.toLowerCase();
    const issues = (r.checks ?? [])
      .filter((c) => c.level === "fail" || c.level === "warn")
      .filter((c) => mine || c.id !== "cluster")
      .map((c) => `${c.label}: ${c.detail}`);
    out.push({ label: r.label, worst: r.worst, at, issues });
  }
  return out;
}

const BACKUP_RAN = /^ran on (.+?) while this one was off$/;

/** The status a schedule's slot gets when a backup already ran it (rule 95): as designed, nothing to fix. */
export const backupRanText = (by: string | undefined) => `the backup ${by ?? "machine"} ran it while the master was off (as designed; nothing to fix)`;

/** A schedule's last status as shown to people and models; older wording of the backup case is said the new way. */
export function scheduleStatusText(status: string | undefined): string | undefined {
  if (!status) return status;
  const m = BACKUP_RAN.exec(status);
  return m ? backupRanText(m[1] === "another machine" ? undefined : m[1]) : status;
}
