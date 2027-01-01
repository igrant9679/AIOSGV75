import { notesStatus, readNotesSettings, saveNotesSettings, searchNotes } from "@/lib/sessionIndex";

export const dynamic = "force-dynamic";

/**
 * Session record and session notes (rule 66): every machine keeps a complete record of its sessions in the vault, and a
 * short note of each one once it has been quiet a while (what was asked, what was done, what is left open, files,
 * commits), written by Claude with no tools.
 *
 * GET → the setting, this machine's notes today, and per machine: sessions in its record, noted, waiting, with
 *       something open, no longer on disk.
 * GET ?q=words&machine=&open=1&days=30&limit=30 → sessions on every machine whose title, project, first prompt or
 *       note has every word (newest first), each with its full note: summary, done, open, outcome, files, commits.
 *       Use it for "what was done about X", "which session fixed Y", "what is still open" questions; works for
 *       machines that are off (their record is in the vault).
 * GET ?work=7|30|90 → what the fleet did (rule 331): minutes sessions were at work and prompts they got, per day (per
 *       week for 90) and machine, by project, by weekday and hour, today against a usual day at this hour, and the
 *       period before. For "how much did we do today / this week", "which machine works most", "when is it busy".
 * GET ?activity=7|30|90|180 → the period's session totals across the fleet, a weekday × hour grid of when sessions
 *       happen, and the top projects (the Analytics page). For full reports: /api/reports?id=session-insights&days=….
 * POST { action: "settings", enabled?, perDay?, idleMinutes?, model?: "haiku"|"sonnet"|"opus" } → for every machine.
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  try {
    if (sp.has("work")) {
      const W = await import("@/lib/workHoursRules");
      const { dedupeRows } = await import("@/lib/sessionReportRules");
      const { readAllIndexes } = await import("@/lib/sessionIndex");
      const rows = dedupeRows((await readAllIndexes()).flatMap((m) => Object.values(m.rows).map((r) => ({ machine: m.label, r }))));
      const work = W.fleetWork(
        rows.map(({ machine, r }) => ({ machine, key: r.key, tool: r.tool, project: r.project, startedAt: r.startedAt, updatedAt: r.updatedAt, userTurns: r.userTurns, origin: r.origin, folder: r.folder, days: W.cleanWorkDays(r.days) })),
        Date.now(),
        W.cleanPeriod(sp.get("work")),
      );
      return Response.json({ work, at: Date.now() });
    }
    if (sp.has("activity")) {
      const R = await import("@/lib/sessionReportRules");
      const { readAllIndexes } = await import("@/lib/sessionIndex");
      const days = R.cleanDays(sp.get("activity"));
      const all = R.dedupeRows((await readAllIndexes()).flatMap((m) => Object.values(m.rows).map((r) => ({ machine: m.label, r }))));
      const now = Date.now();
      const ins = R.sessionInsights(all, now, days);
      const projects = ins.charts.find((c) => c.title === "Prompts by project")?.bars.slice(0, 10) ?? [];
      return Response.json({ days, grid: R.activityGrid(all, now, days), kpis: ins.kpis, projects });
    }
    if (sp.has("q") || sp.has("open") || sp.has("machine") || sp.has("days")) {
      return Response.json(
        await searchNotes({
          q: (sp.get("q") ?? "").slice(0, 200),
          machine: sp.get("machine") ?? undefined,
          open: /^(1|true|yes)$/i.test(sp.get("open") ?? ""),
          days: Number(sp.get("days")) || undefined,
          limit: Number(sp.get("limit")) || undefined,
        }),
      );
    }
    const semantic = await import("@/lib/semanticIndex").then((m) => m.semanticStatus()).catch(() => null);
    const memory = await import("@/lib/startMemory").then((m) => m.startMemoryView()).catch(() => null);
    return Response.json({ ...(await notesStatus()), semantic, memory });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (b.action === "settings") {
      const cur = readNotesSettings();
      const next = await saveNotesSettings({
        enabled: typeof b.enabled === "boolean" ? b.enabled : cur.enabled,
        perDay: typeof b.perDay === "number" ? b.perDay : cur.perDay,
        idleMinutes: typeof b.idleMinutes === "number" ? b.idleMinutes : cur.idleMinutes,
        model: b.model === "sonnet" || b.model === "haiku" || b.model === "opus" ? b.model : cur.model,
        startContext: typeof b.startContext === "boolean" ? b.startContext : cur.startContext,
        startContextOthers: typeof b.startContextOthers === "boolean" ? b.startContextOthers : cur.startContextOthers,
      });
      // rule 362: here at once; the other machines follow within ten minutes
      if (typeof b.startContextOthers === "boolean") await import("@/lib/startMemory").then((m) => m.keepStartMemory()).catch((e) => console.warn(`[start memory] ${(e as Error).message}`));
      return Response.json({ settings: next });
    }
    return Response.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
