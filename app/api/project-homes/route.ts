export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Project homes (rule 199): the machine and folders a project lives on, one list for the network (vault
 * Cluster/project-homes.json). Work, Incidents, Community intake and LevelUp send a homed repository's work only there,
 * and a request that names the project starts there (POST /api/hub/sessions {action:"new", home:"<name>"}; the Hub's
 * Agent mode; Hermes and the Claude connector's daedalus_start_session `project`).
 * GET → { homes: [{ id, name, words, repo?, host, hostLabel, folder (sessions start here), code? (the git folder when
 * it isn't `folder`) }] }   ?live=1 adds each home's machine state and code folder (online, branch, base, uncommitted,
 * problem: why an automatic fix would wait)   ?options=1 → { machines: [{ host, label, online, folders: [{ folder,
 * project, last }] }] } (the folders each machine's sessions used, for picking one)
 * POST { action: "set", name, words?: [other names], host (computer name or label), folder, code? } checks both folders
 * on that machine (only folders its sessions used or projects made there) and reads the repository from the code
 * folder's git remote; replaces a home of the same name. | { action: "remove", id }. The owner's alone.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const m = await import("@/lib/projectHomes");
  try {
    if (u.searchParams.get("options") === "1") return Response.json(await m.homeOptions());
    return Response.json(await m.homesView(u.searchParams.get("live") === "1"));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const { actorOf } = await import("@/lib/people");
  const actor = await actorOf(req);
  if (actor.role !== "owner") return Response.json({ error: "Project homes are the owner's to set." }, { status: 403 });
  const m = await import("@/lib/projectHomes");
  try {
    if (b.action === "set") return Response.json(await m.setHome(b, actor.name || "Owner"));
    if (b.action === "remove") return Response.json(await m.removeHome(b.id));
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
