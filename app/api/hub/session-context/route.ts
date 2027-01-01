import { sessionContext } from "@/lib/sessionContext";
import { noteAsked } from "@/lib/startMemory";
import { isStartProgram } from "@/lib/startMemoryRules";

export const dynamic = "force-dynamic";

/**
 * GET ?cwd=<folder>[&session=<id>][&program=codex|gemini|zcode]  → { text, project, sessions, why? }: what a new session
 * starting in that folder is told about earlier work there, from the fleet's session notes and the project's page: in Claude
 * Code (rule 139), or in one of the three others when that is switched on (rule 362). Asked by this machine's SessionStart
 * hook (scripts/mc-hook.mjs). Reads only; kept is no more than when one of the three last asked.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const cwd = (q.get("cwd") ?? "").slice(0, 400);
  const session = (q.get("session") ?? "").slice(0, 80);
  const asks = q.get("program");
  const program = isStartProgram(asks) ? asks : undefined;
  try {
    const said = await sessionContext(cwd, /^[\w-]{1,80}$/.test(session) ? session : undefined, program);
    if (program) void noteAsked(program, Boolean(said.text));
    return Response.json(said);
  } catch (e) {
    return Response.json({ text: null, project: null, sessions: 0, why: (e as Error).message }, { status: 500 });
  }
}
