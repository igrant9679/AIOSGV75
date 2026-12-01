import { fleetInventory, localInventory } from "@/lib/inventory";

export const dynamic = "force-dynamic";

/**
 * GET → every session and saved chat on every machine (each online machine asked live, its full list), filtered:
 * kind=sessions|chats|all; idle=6m|180d|1y or before=YYYY-MM-DD (last active before: dormant); active=7d or
 * after=YYYY-MM-DD (active since); machine=a,b (label, part ok); tool=claude,codex; q=words (all of them) in the
 * title, project or the session's note; open=1: only sessions whose note lists something left open;
 * sort=oldest|newest; limit (default 200, max 5000). Returns counts (matched, byMachine, byTool, byKind), coverage
 * per machine (asked live / its complete session record in the vault / shared copy, and what that misses), columns +
 * rows (each with its note's summary and open items), and needsUpdate: machines on a version without the session
 * record. Use it for any "which / how many sessions or chats" question; for "what happened / what was done about X"
 * read /api/session-index?q=… (the notes in full). local=1: this machine's own rows only (what the gathering machine asks).
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  try {
    return Response.json(sp.get("local") === "1" ? await localInventory(sp) : await fleetInventory(sp));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
