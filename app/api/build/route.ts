import { buildInfo, diskBuild, readUpdateStatus } from "@/lib/selfUpdate";

export const dynamic = "force-dynamic";

/**
 * Which build this machine's server is serving, which one is on disk, and whether an update is at work here.
 * Every open page asks this every few seconds (components/VersionWatch.tsx, rule 90), so it reads three small
 * files and nothing else. For versions across the fleet use /api/hub/updates.
 *
 * GET → { running: { commit, short, builtAt, startedAt } | null, disk: { commit, short, builtAt } | null,
 *         update: { state: running | done | failed, step, at } | null }
 */
export function GET() {
  try {
    const r = buildInfo() as ({ commit: string; short: string; builtAt: number; startedAt?: number } | null);
    const d = diskBuild();
    const u = readUpdateStatus();
    const last = u?.steps?.length ? String(u.steps[u.steps.length - 1]) : "";
    return Response.json({
      running: r ? { commit: r.commit, short: r.short, builtAt: r.builtAt, startedAt: r.startedAt } : null,
      disk: d ? { commit: d.commit, short: d.short, builtAt: d.builtAt } : null,
      update: u ? { state: u.state, step: last.replace(/^\d\d:\d\d:\d\d\s+/, "").slice(0, 80), at: u.at } : null,
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
