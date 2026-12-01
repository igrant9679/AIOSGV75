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
 * POST { action: "settings", enabled?, perDay?, idleMinutes?, model?: "haiku"|"sonnet" } → for every machine.
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  try {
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
    return Response.json(await notesStatus());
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
        model: b.model === "sonnet" || b.model === "haiku" ? b.model : cur.model,
      });
      return Response.json({ settings: next });
    }
    return Response.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
