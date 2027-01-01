import { REPORT_DEFS } from "@/lib/reportList";
import { buildReport, saveReportToVault } from "@/lib/reports";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET → the report catalog (templates; `periods: true` ones take days). GET ?id=<report>[&days=7|30|90|180] → one
 * fully built report: KPIs, charts, tables, notes, and its written insights when fresh ones exist. The "Sessions &
 * Work" templates (session-insights, work-done, open-loops, project-pulse, machine-activity, topic-trends, web-chats)
 * read every machine's session record and notes, so they answer "what happened, where, what is open" with numbers.
 */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const id = sp.get("id");
  if (!id) return Response.json({ reports: REPORT_DEFS });
  const report = await buildReport(id, Number(sp.get("days")) || undefined);
  if (!report) return Response.json({ error: "unknown report" }, { status: 404 });
  return Response.json({ report });
}

/**
 * POST { id, days?, action: "vault" } → save the report (with its insights) as a note in Agentic OS/Reports/.
 * POST { id, days?, action: "insights" } → write its insights now (Claude Sonnet, no tools; about a minute).
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { id?: string; action?: string; days?: number };
  if (!body.id || (body.action !== "vault" && body.action !== "insights")) return Response.json({ error: 'expected { id, action: "vault" | "insights", days? }' }, { status: 400 });
  const report = await buildReport(body.id, body.days);
  if (!report) return Response.json({ error: "unknown report" }, { status: 404 });
  try {
    if (body.action === "insights") {
      const { generateInsights } = await import("@/lib/reportInsights");
      return Response.json({ insights: await generateInsights(report) });
    }
    const file = await saveReportToVault(report);
    return Response.json({ ok: true, file });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
