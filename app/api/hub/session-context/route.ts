import { sessionContext } from "@/lib/sessionContext";

export const dynamic = "force-dynamic";

/**
 * GET ?cwd=<folder>[&session=<id>]  → { text, project, sessions, why? }: what a new Claude Code session starting in
 * that folder is told about earlier work there, from the fleet's session notes and the project's page (rule 139).
 * Asked by this machine's SessionStart hook (scripts/mc-hook.mjs). Reads only; nothing is kept.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const cwd = (q.get("cwd") ?? "").slice(0, 400);
  const session = (q.get("session") ?? "").slice(0, 80);
  try {
    return Response.json(await sessionContext(cwd, /^[\w-]{1,80}$/.test(session) ? session : undefined));
  } catch (e) {
    return Response.json({ text: null, project: null, sessions: 0, why: (e as Error).message }, { status: 500 });
  }
}
