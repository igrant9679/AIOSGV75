import { PeerUnavailable } from "@/lib/peer";
import { codeCall, isReadOp, isWriteOp, type CodeBody } from "@/lib/codeApi";
import { actorOf, mayChangeCode } from "@/lib/people";

export const dynamic = "force-dynamic";
export const maxDuration = 240;

/**
 * The Workbench's view of a project folder (rule 80), on this machine or another one (`host`, over your home
 * network). `folder` must be a folder that machine's sessions use, or a project made from Daedalus.
 *
 * GET ?op=status&folder=[&host=]            → { git, branch, base, onBase, ahead, behind, remote, last, files[{path,status,added,removed}], checkpoints[] }
 * GET ?op=diff&folder=[&base=work|branch|cp:<id>][&path=]   → { against, files[{path,status,hunks[{header,lines[{t,a,b,text}]}]}], truncated? }
 * GET ?op=tree&folder=[&path=<dir>]         → { dir, entries[{name,dir,size}] }
 * GET ?op=file&folder=&path=                → { path, text?, size, binary?, truncated?, hidden? }  (key files are not shown)
 * GET ?op=pr-status&folder=                 → { pr: {url,number,title,state,checks?,review?} | null, why? }
 * POST { op: "branch", folder, name }       start (or switch to) a branch for a task; a title becomes task/<words>
 * POST { op: "commit", folder, message, files? }   commit everything that changed (or the named files); nothing is pushed
 * POST { op: "push", folder, allowBase? }   push the current branch to origin; the main line only with allowBase
 * POST { op: "pull", folder }               bring in GitHub's commits when that needs no merge
 * POST { op: "pr", folder, title?, body?, draft? }   open a pull request for the branch (that machine's GitHub CLI sign-in)
 * POST { op: "checkpoint", folder, label? } remember the files as they are now (undo point)
 * POST { op: "restore", folder, id }        put the files back as they were at a checkpoint (the present is checkpointed first)
 * POST { op: "discard", folder, path }      one file back to its last commit
 * GET ?op=checks&folder=                    → { defined[{name,command?,timeoutSec}], results[{name,state,tail?,error?}], suggestions[], auto }
 *                                             that project's checks (tests, lint, build) and how each last ended
 * POST { op: "check-run", folder, name? }   run the project's checks now (all, or the one named); the commands are that
 *                                             machine's own list, set on the machine (POST /api/runs/checks)
 * All POSTs take host?. A change on another machine needs that machine to allow file edits from the fleet.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const op = u.searchParams.get("op") ?? "status";
  if (!isReadOp(op)) return Response.json({ error: "unknown op" }, { status: 400 });
  try {
    return Response.json(await codeCall(u.searchParams.get("host") || undefined, op, { folder: u.searchParams.get("folder"), path: u.searchParams.get("path") ?? undefined, base: u.searchParams.get("base") ?? undefined }));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  let b: CodeBody & { host?: string };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const op = String(b.op ?? "");
  if (!isWriteOp(op)) return Response.json({ error: "unknown action" }, { status: 400 });
  try {
    const actor = await actorOf(req);
    const no = mayChangeCode(actor, op, b);
    if (no) return Response.json({ error: no }, { status: 403 });
    return Response.json(await codeCall(b.host || undefined, op, { ...b, by: actor.role === "owner" ? undefined : actor.name }));
  } catch (e) {
    return fail(e);
  }
}

function fail(e: unknown): Response {
  const lan = e instanceof PeerUnavailable;
  return Response.json({ error: lan ? `That machine can't be reached right now (${(e as Error).message}).` : (e as Error).message }, { status: lan ? 503 : ((e as { status?: number }).status ?? 400) });
}
