import { allRecentReports, digestState, emailAgain, sendDigest, listProjects, readSettings, recentReports, remoteReportFile, reportFile, saveSettings, startReport } from "@/lib/projectReports";
import type { ReportSettings } from "@/lib/projectReportRules";
import { tellWhy } from "@/lib/tellWhy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Project reports (rule 183): a Word "What changed" report per project, like the owner's MissionCommand document.
 * GET: the projects there is something to report on, the schedule settings and the reports this machine made
 * (newest first), including the reporting machine's (the Work home writes the scheduled ones). GET ?file=<id>&fmt=docx|md
 * [&host=<the reporting machine>]: one report's Word file or Markdown. GET ?recent=1: the list only.
 * POST {action:"run", project: <key or name>, kind: "daily"|"weekly"|"monthly"|"custom", from?: "YYYY-MM-DD",
 * to?: "YYYY-MM-DD", days?: n}: write one now (daily = yesterday, weekly = last Monday to Sunday, monthly = last
 * month, custom = from..to or the last n days); answers { id } at once, the report follows in a minute or two.
 * POST {action:"email", id}: email a finished report made on this machine again (rule 190).
 * POST {action:"digest"}: send the daily digest now (every finished report not emailed yet, Word files attached).
 * POST {action:"settings", kinds?: {daily, weekly, monthly}, hour?: 0-23, skip?: [project keys], perDay?: n,
 *   once?: boolean (rule 268: one change, one report; off = every project with work gets its own),
 *   email?: {on: boolean, extra: [addresses], mode: "digest"|"each"}} (email: each finished report sent to the owner's own mailbox + extra):
 * which reports the schedule makes (one machine makes them: the Work home).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("file");
  if (id) {
    const fmt = url.searchParams.get("fmt") === "md" ? "md" : "docx";
    const host = url.searchParams.get("host");
    const data = host ? await remoteReportFile(host, id, fmt) : await reportFile(id, fmt);
    if (!data) return Response.json({ error: "No such report here." }, { status: 404 });
    // the reporting machine answering another machine's read door, which carries JSON only
    if (url.searchParams.get("b64") === "1") return Response.json({ b64: data.toString("base64") });
    const entry = host ? (await allRecentReports(300)).find((e) => e.id === id) : recentReports(300).find((e) => e.id === id);
    const name = (entry?.file ?? `${id}.docx`).replace(/\.docx$/, fmt === "md" ? ".md" : ".docx").replace(/[^\w .()-]+/g, " ");
    return new Response(new Uint8Array(data), {
      headers: {
        "content-type": fmt === "md" ? "text/markdown; charset=utf-8" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ...(fmt === "docx" ? { "content-disposition": `attachment; filename="${name}"` } : {}),
      },
    });
  }
  if (url.searchParams.get("recent") === "1") return Response.json({ recent: url.searchParams.get("local") === "1" ? recentReports(60) : await allRecentReports(60) });
  const [projects, recent] = await Promise.all([listProjects(), allRecentReports(60)]);
  return Response.json({ projects, settings: readSettings(), recent, digest: digestState() });
}

export const POST = tellWhy(async (req: Request) => {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (body.action === "run") {
    const kind = String(body.kind ?? "weekly");
    if (!["daily", "weekly", "monthly", "custom"].includes(kind)) return Response.json({ error: "kind must be daily, weekly, monthly or custom" }, { status: 400 });
    const r = await startReport({
      key: String(body.project ?? ""),
      kind: kind as "custom",
      from: typeof body.from === "string" ? body.from : undefined,
      to: typeof body.to === "string" ? body.to : undefined,
      days: typeof body.days === "number" ? body.days : undefined,
    });
    return Response.json(r, { status: r.id ? 200 : 400 });
  }
  if (body.action === "settings") {
    const patch: Partial<ReportSettings> = {};
    if (body.kinds && typeof body.kinds === "object") patch.kinds = body.kinds as ReportSettings["kinds"];
    if (typeof body.hour === "number") patch.hour = body.hour;
    if (Array.isArray(body.skip)) patch.skip = body.skip as string[];
    if (typeof body.perDay === "number") patch.perDay = body.perDay;
    if (typeof body.once === "boolean") patch.once = body.once;
    if (body.email && typeof body.email === "object") patch.email = body.email as ReportSettings["email"];
    return Response.json({ settings: await saveSettings(patch) });
  }
  if (body.action === "digest") {
    const r = await sendDigest();
    return Response.json(r, { status: r.ok ? 200 : 400 });
  }
  if (body.action === "email") {
    const r = await emailAgain(String(body.id ?? ""));
    return Response.json(r, { status: r.ok ? 200 : 400 });
  }
  return Response.json({ error: "unknown action" }, { status: 400 });
});
