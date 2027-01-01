import { sessionsSnapshot } from "@/lib/sessions";
import { sessionHref } from "@/lib/sessionAddress";
import { mergeRemoteSessions } from "@/lib/sessionShare";
import { findNamed, worthAsking, type FindRow } from "@/lib/quickFindRules";
import { toolLabel } from "@/lib/sessionTools";

export const dynamic = "force-dynamic";

/**
 * GET ?q=<words> → { sessions: [{ id, label, hint, href, at }], projects: [...] }: the conversations (every machine's) and
 * projects whose name holds the words typed in the quick search (rule 296), newest first between equals; five of each at
 * most. Names only, from what this machine already has of the others: no machine is asked, so it answers while someone types.
 * What was said IN a conversation: /api/hub/search.
 */
export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 200);
  if (!worthAsking(q)) return Response.json({ q, sessions: [], projects: [] });
  try {
    const { sessions, remote } = await mergeRemoteSessions((await sessionsSnapshot()).sessions);
    const label = new Map(remote.map((r) => [r.host.toLowerCase(), r.label]));
    const rows: FindRow[] = [];
    const projects = new Map<string, FindRow>();
    for (const s of sessions) {
      if (s.indexing || s.hidden) continue;
      const project = s.project && s.project !== "Unsorted" ? s.project : "";
      const machine = label.get(s.host.toLowerCase());
      rows.push({ id: s.key, kind: "session", label: s.title, hint: [project, toolLabel(s.tool), machine].filter(Boolean).join(" · "), href: sessionHref(s.key), at: s.updatedAt || s.startedAt, minor: s.userTurns < 2 || s.hub === true });
      if (!project) continue;
      const p = projects.get(project);
      if (!p) projects.set(project, { id: `project:${project}`, kind: "project", label: project, hint: "1 conversation", href: `/projects?project=${encodeURIComponent(project)}`, at: s.updatedAt, words: "1" });
      else {
        p.at = Math.max(p.at, s.updatedAt);
        p.words = String(Number(p.words) + 1);
        p.hint = `${p.words} conversations`;
      }
    }
    const now = Date.now();
    const show = ({ id, kind, label: name, hint, href, at }: FindRow) => ({ id, kind, label: name.slice(0, 140), hint, href, at });
    return Response.json({ q, sessions: findNamed(rows, q, now).map(show), projects: findNamed([...projects.values()].map((p) => ({ ...p, words: "" })), q, now, 3).map(show) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
