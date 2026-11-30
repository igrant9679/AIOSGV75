import { localOverview } from "@/lib/environments";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * This fleet's summary (rule 62): machines, usage per login, running work, failures, Work counts, schedules and the
 * vault backup; names, counts and short texts only. What a managing fleet collects for its Environments report
 * (through the web front, GET only), and the same picture LevelUp's Overview shows.
 * GET → { overview, from }
 */
export async function GET() {
  try {
    const overview = (await localOverview()) as { from?: string };
    return Response.json({ overview, from: overview.from ?? null });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
