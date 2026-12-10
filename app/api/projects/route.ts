import fs from "fs";
import os from "os";
import { readConfig } from "@/lib/cluster";
import { sessionsSnapshot } from "@/lib/sessions";
import { forgetLanSummaries, mergeRemoteSessions } from "@/lib/sessionShare";
import { startJob } from "@/lib/sessionActions";
import { GITHUB_REPO_RE, PROJECT_NAME_RE, listProjectFolders, listRemovedProjects, projectsRoot, setProjectsRoot } from "@/lib/projectFolders";
import { actorOf } from "@/lib/people";
import { PROJECT_TEMPLATES } from "@/lib/projectTemplates";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * New projects (rule 79): an empty folder with git started, or a copy of a GitHub repository, in a machine's own
 * projects folder, so a new app can start from the browser.
 *
 * GET [?fresh=1]  → { host, label, root, folders[{path,name,createdAt,kind,repo?}], removed[{name,removedAt}], gone[path],
 *          machines[{host,label,root,folders[],level,canRemove,removed[name]}], templates[{id,label,what}] }
 *        this machine's projects folder, the projects made here and the removed ones it still keeps; the same for
 *        each other machine that can make one
 * POST { action: "create", host?, name, repo? }   make it on that machine (default: this one). `name` is letters, digits,
 *        . _ - ; `repo` is "owner/repository" on github.com (left out = empty project). Returns { job }: a setup job that
 *        ends with `madeFolder`, the folder to start a session in (POST /api/hub/sessions action "new", folder = madeFolder).
 *        Another machine makes one only when it allows file edits from the fleet.
 * POST { action: "remove", host?, name }    take a project MADE FROM DAEDALUS off that machine: its folder is moved to a
 *        holding folder beside the projects (".removed"), never deleted. Refused while a session works in it, and for
 *        any folder Daedalus didn't make. The owner's alone. Returns { job }.
 * POST { action: "restore", host?, name }   put the newest removed project of that name back where it was. Returns { job }.
 * POST { action: "purge", host?, name }     DELETE a removed project for good (the newest of that name in that machine's
 *        holding folder). It cannot be undone. Only a project that was removed first; the owner's alone. Returns { job }.
 * POST { action: "root", root }   this machine's projects folder (a full path), at the machine only
 */
export async function GET(req: Request) {
  try {
    // ?fresh=1: a project was just made, removed or put back on another machine, so ask the machines again
    if (new URL(req.url).searchParams.get("fresh")) forgetLanSummaries();
    const snap = await sessionsSnapshot();
    const merged = await mergeRemoteSessions(snap.sessions);
    const cfg = await readConfig().catch(() => null);
    return Response.json({
      host: os.hostname(),
      label: cfg?.label || os.hostname(),
      root: projectsRoot(),
      folders: listProjectFolders(),
      // task copies made here (rule 134): the Workbench lists them as places of their own
      copies: await import("@/lib/worktrees").then((m) => m.listCopies().map((c) => ({ path: c.path, of: c.of, branch: c.branch }))).catch(() => []),
      removed: listRemovedProjects().map((f) => ({ name: f.name, removedAt: f.removedAt })),
      // folders this machine's sessions ran in that are no longer there: the Workbench leaves them out of its list
      gone: [...new Set(snap.sessions.map((s) => s.cwd).filter((p): p is string => Boolean(p) && p !== "~"))]
        .filter((p) => {
          try {
            return !fs.statSync(p).isDirectory();
          } catch {
            return true;
          }
        })
        .slice(0, 500),
      machines: merged.remote.filter((m) => m.projects && !m.stale).map((m) => ({ host: m.host, label: m.label, root: m.projects!.root, folders: m.projects!.folders, copies: m.projects!.copies ?? [], level: m.acceptsReplies, canRemove: m.projects!.remove === 1, removed: m.projects!.removed ?? [] })),
      templates: PROJECT_TEMPLATES.map(({ id, label, what }) => ({ id, label, what })),
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let b: { action?: string; host?: string; name?: string; repo?: string; root?: string };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (b.action === "root") {
      if (req.headers.get("x-mc-web-front")) return Response.json({ error: "A machine's projects folder is chosen on the machine itself." }, { status: 403 });
      return Response.json({ root: await setProjectsRoot(String(b.root ?? "")) });
    }
    if (b.action === "create") {
      const name = String(b.name ?? "").trim();
      // a pasted GitHub address is fine: only owner/repository is kept
      const repo = String(b.repo ?? "")
        .trim()
        .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
        .replace(/^git@github\.com:/i, "")
        .replace(/\.git$/i, "")
        .replace(/\/+$/, "");
      if (!PROJECT_NAME_RE.test(name)) return Response.json({ error: "A project name is letters, digits, dots, dashes and underscores (no spaces), starting with a letter or digit." }, { status: 400 });
      if (repo && !GITHUB_REPO_RE.test(repo)) return Response.json({ error: "Name the repository as owner/repository, or paste its github.com address." }, { status: 400 });
      const host = typeof b.host === "string" && /^[\w.-]{1,64}$/.test(b.host) ? b.host : undefined;
      const job = await startJob({ mode: "setup", host, setupAction: "project-new", setupTarget: name, setupRepo: repo || undefined, access: "edit", origin: "you" });
      if (job.status === "error") return Response.json({ error: job.error, job }, { status: 400 });
      return Response.json({ job });
    }
    if (b.action === "remove" || b.action === "restore" || b.action === "purge") {
      const me = await actorOf(req);
      if (me.role !== "owner") return Response.json({ error: "Removing a project, putting one back or deleting one is the owner's." }, { status: 403 });
      const name = String(b.name ?? "").trim();
      if (!PROJECT_NAME_RE.test(name)) return Response.json({ error: "Which project? Give its name." }, { status: 400 });
      const host = typeof b.host === "string" && /^[\w.-]{1,64}$/.test(b.host) ? b.host : undefined;
      const job = await startJob({ mode: "setup", host, setupAction: b.action === "remove" ? "project-remove" : b.action === "restore" ? "project-restore" : "project-purge", setupTarget: name, access: "edit", origin: "you" });
      if (job.status === "error") return Response.json({ error: job.error, job }, { status: 400 });
      return Response.json({ job });
    }
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: (e as { status?: number }).status ?? 400 });
  }
}
