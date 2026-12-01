import { fleetInventory, localInventory } from "@/lib/inventory";

export const dynamic = "force-dynamic";

/**
 * GET → every session and saved chat on every machine (each online machine asked live, its full list), filtered:
 * kind=sessions|chats|all; idle=6m|180d|1y or before=YYYY-MM-DD (last active before: dormant); active=7d or
 * after=YYYY-MM-DD (active since); machine=a,b (label, part ok); tool=claude,codex; q=words in title/project;
 * sort=oldest|newest; limit (default 200, max 5000). Returns counts (matched, byMachine, byTool, byKind), coverage
 * per machine (asked live / shared copy and what that misses), columns + rows. Use it for any "which / how many
 * sessions or chats" question. local=1: this machine's own rows only (what the gathering machine asks).
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  try {
    return Response.json(sp.get("local") === "1" ? await localInventory(sp) : await fleetInventory(sp));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
