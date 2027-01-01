import { autoAssign, startSmartAssign, readSmartLast, fleetBots, placesForPage, readTasks, readWorkSettings, saveWorkSettings, smartAssign, startAllAssigned, startTask, syncTasksFromReport, updateTask, updateMany, archiveTasks, restoreTasks, deleteTasks, readArchive, type Assignee, type TaskStatus } from "@/lib/repoTasks";
import { MODEL_NAME_RE } from "@/lib/repoTaskRules";
import { readTeam } from "@/lib/team";
import { approveLevelupTask, connectLevelup, disconnectLevelup, levelupForPage, levelupTick, saveAreas } from "@/lib/levelup";
import { answerParts } from "@/lib/answerParts";
import os from "os";
import { readConfig } from "@/lib/cluster";
import { isWorkHome, packWork, readWorkHome, writeWorkHome } from "@/lib/workHome";

/**
 * Work lives on ONE machine, the Work home (lib/workHome.ts, rule 48). Anywhere else this route is answered
 * by the home over the LAN; a request the home itself forwards (x-mc-work-proxied) is always answered here.
 */
async function viaHome(req: Request, method: "GET" | "POST", body?: unknown): Promise<Response | null> {
  if (req.headers.get("x-mc-work-proxied") === "1" || isWorkHome()) return null;
  if (method === "POST" && (body as { action?: string })?.action === "move-home") return null; // handled below
  const home = readWorkHome()!;
  try {
    const { peerFetch } = await import("@/lib/peer");
    const q = new URL(req.url).searchParams;
    const view = q.get("picks") === "1" ? "?picks=1" : q.get("archived") === "1" ? "?archived=1" : "";
    if (method === "POST") await sent(home, `Work: ${String((body as { action?: string })?.action ?? "?")}`);
    const data = await peerFetch<Record<string, unknown>>(home.host, method === "GET" ? `/peer/work${view}` : "/peer/work", method === "GET" ? { timeoutMs: 30_000, force: true } : { body, timeoutMs: 115_000, force: true });
    return method === "GET" ? answerParts(req, { ...data, home: { host: home.host, label: home.label, here: false } }) : Response.json(data);
  } catch (e) {
    // the home answered and said no (a 4xx): that is its answer, not a connection problem
    const refused = /^4\d\d: ([\s\S]+)$/.exec((e as Error).message);
    if (refused) return Response.json({ error: refused[1] }, { status: 400 });
    return Response.json({ error: `Work lives on ${home.label}, which can't be reached right now (${(e as Error).message}).`, home: { host: home.host, label: home.label, here: false, unreachable: true } }, { status: method === "GET" ? 200 : 502 });
  }
}

/** What this machine asked of another one is written down here too (rule 35); the other end writes its own. */
async function sent(to: { host: string; label?: string }, what: string, id = "work"): Promise<void> {
  const { logRemote } = await import("@/lib/remoteLog");
  await logRemote({ id: `${id}-${Date.now().toString(36)}-${to.host}`, dir: "out", host: to.host, hostLabel: to.label || to.host, from: os.hostname(), kind: "work", via: "lan", what, outcome: "sent" });
}

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Work (lib/repoTasks.ts): the tasks the repositories mention, assigned to the owner or the fleet.
 * GET                                         → { tasks, settings, places: { repo: Place[] }, teammates }
 * POST { action: "sync" }                     bring in the latest GitHub report's tasks
 * POST { action: "auto-assign" }              assign open tasks by rules
 * POST { action: "smart-assign" }             ask the picker (Claude, or the Hermes Bot set as picker; no tools) who does each task, where and on which model. With a Hermes picker it runs in the background: → { started, picker } and GET's smartLast says how it went
 * POST { action: "update", id, assignee?, status?, access?, notes?, keep? }   keep: true = stays open though its source dropped it (rule 231)
 * POST { action: "sync" }   read the documents and GitHub again now, then → { added, updated, reworded, gone, closed, back }
 * POST { action: "update-many", ids, status }   e.g. dismiss many tasks at once (the Board's Dismiss all)
 * GET  ?archived=1                              → { archived[] } the tasks put away
 * GET  ?picks=1                                 → { picks[] } what Smart assign picked and how it turned out (rule 175)
 * POST { action: "list-archived" }               → { archived[] } (the same, through the Work home)
 * POST { action: "archive", ids }   dismissed or done tasks out of Work into the archive (open ones are left)
 * POST { action: "restore", ids }   archived tasks back into Work
 * POST { action: "delete", ids }    dismissed, done or archived tasks deleted for good (a sync never brings them back)
 * POST { action: "start", id } | { action: "start-all" }
 * POST { action: "settings", autoAssign?, autoStart?, accounts?, coder?, routes?, picker? }   routes: the owner's job rules [{ id?, on, name?, repos?, area?, words?, to: { tool?, bot?, model?, host? } }] tried in order before the coding Bot; picker: { tool: "hermes", bot } makes Smart assign ask that Hermes Bot (tools off) for place and model (null = Claude)   accounts: { tool: fingerprint } keeps a tool on one login ({} = any); coder: { tool: "hermes", bot } sends coding jobs to that Hermes Bot (null = the usual rules)
 * LevelUp (lib/levelup.ts, rule 46):
 * POST { action: "levelup-connect", url, key } | { action: "levelup-disconnect" } | { action: "levelup-sync" }
 * POST { action: "approve", id }               a LevelUp hand-off: approve it here
 * POST { action: "area-repo", repo, area } | { action: "area-folder", area, place } | { action: "area-clients", clients }
 */
export async function GET(req: Request) {
  try {
    const forwarded = await viaHome(req, "GET");
    if (forwarded) return forwarded;
    // rule 175: what Smart assign picked and how it turned out (archived tasks included)
    if (new URL(req.url).searchParams.get("picks") === "1") {
      const { workPickRecords } = await import("@/lib/pickTrackRules");
      return Response.json({ picks: workPickRecords([...(await readTasks()), ...(await readArchive())] as never) });
    }
    if (new URL(req.url).searchParams.get("archived") === "1") return Response.json({ archived: (await readArchive()).map(({ brief: _b, ...t }) => t) });
    const wh = readWorkHome();
    const [tasks, settings, places, team, levelup] = await Promise.all([readTasks(), readWorkSettings(), placesForPage(), readTeam(), levelupForPage()]);
    const bots = await fleetBots().catch(() => []);
    // opening Work looks at its sources again behind the page, at most every half hour (rule 231)
    const gr = await import("@/lib/githubReport");
    const rep = await gr.readGithubReport();
    if (process.env.MC_NO_BACKGROUND !== "1") void gr.rereadSources().catch(() => null);
    // the prompt (brief) stays out of the page: it is the owner's own LevelUp text and only the worker needs it
    return answerParts(req, { tasks: tasks.map(({ brief: _b, ...t }) => t), settings, places, teammates: team.members.map((m) => ({ id: m.id, name: m.name, host: m.hostLabel, folder: m.folder })), levelup, bots, smartLast: readSmartLast(), sourcesAt: rep && !rep.anonymous ? Date.parse(rep.docsAt ?? rep.generatedAt) : null, home: wh ? { host: wh.host, label: wh.label, here: wh.host === os.hostname() } : null });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

const STATUSES: TaskStatus[] = ["inbox", "todo", "doing", "review", "done", "dismissed"];

export async function POST(req: Request) {
  let b: { action?: string; id?: string; ids?: unknown[]; assignee?: Assignee; status?: string; access?: string; notes?: string; autoAssign?: boolean; autoStart?: boolean; accounts?: Record<string, string>; coder?: unknown; routes?: unknown; picker?: unknown; url?: string; key?: string; repo?: string; area?: string | null; place?: { host: string; hostLabel: string; folder: string; tool: string; agent?: string; agentLabel?: string } | null; clients?: string[] };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const forwarded = await viaHome(req, "POST", b);
  if (forwarded) return forwarded;
  try {
    switch (b.action) {
      case "move-home": {
        // make another machine (or this one) the Work home; this machine's Work goes with it
        const target = String((b as { host?: string }).host ?? "");
        if (!target) throw new Error("Which machine?");
        const { clusterStatus } = await import("@/lib/cluster");
        const st = await clusterStatus();
        const node = st.nodes.find((n) => n.host === target || n.label === target);
        if (!node) throw new Error(`No machine called ${target} in the fleet.`);
        const cfg = await readConfig().catch(() => null);
        const me = cfg?.label || os.hostname();
        let moved: { written: string[]; backup?: string } = { written: [] };
        if (node.host !== os.hostname()) {
          if (!isWorkHome()) throw new Error(`Move it from the machine that has Work now (${readWorkHome()?.label}).`);
          const { peerFetch } = await import("@/lib/peer");
          await sent(node, "Move Work there", "work-move");
          moved = await peerFetch(node.host, "/peer/work-import", { body: { files: await packWork() }, timeoutMs: 120_000 });
        }
        await writeWorkHome({ host: node.host, label: node.label ?? node.host, at: Date.now(), by: me });
        return Response.json({ ok: true, home: node.label ?? node.host, moved });
      }
      case "sync": {
        // the documents and GitHub as they are now where this machine can read them, else the latest report (rule 231)
        const { rereadSources } = await import("@/lib/githubReport");
        return Response.json((await rereadSources({ now: true })) ?? (await syncTasksFromReport()));
      }
      case "auto-assign":
        return Response.json(await autoAssign());
      case "smart-assign": {
        // a Hermes picker can take minutes over 60 tasks, longer than a page (or the relay from another machine)
        // waits: it runs in the background and its result is kept for the page (`smartLast` on GET)
        if ((await readWorkSettings()).picker) {
          const r = await startSmartAssign();
          return Response.json(r);
        }
        return Response.json(await smartAssign());
      }
      case "update": {
        if (!b.id) throw new Error("Which task?");
        let assignee = b.assignee && ["none", "me", "teammate", "machine"].includes(b.assignee.kind) ? b.assignee : undefined;
        // a model is a name only (lib/repoTaskRules.ts MODEL_NAME_RE); anything else is dropped, never passed to a CLI
        if (assignee?.kind === "machine" && assignee.model !== undefined && !(typeof assignee.model === "string" && MODEL_NAME_RE.test(assignee.model))) assignee = { ...assignee, model: undefined };
        const status = STATUSES.includes(b.status as TaskStatus) ? (b.status as TaskStatus) : undefined;
        const access = b.access === "edit" || b.access === "answer" ? b.access : undefined;
        return Response.json({ task: await updateTask(b.id, { assignee, status, access, notes: typeof b.notes === "string" ? b.notes : undefined, keep: (b as { keep?: unknown }).keep === true }) });
      }
      case "update-many": {
        const ids = Array.isArray(b.ids) ? b.ids.filter((x: unknown): x is string => typeof x === "string") : [];
        if (!STATUSES.includes(b.status as TaskStatus)) throw new Error("Which status?");
        return Response.json(await updateMany(ids, b.status as TaskStatus));
      }
      case "list-archived":
        return Response.json({ archived: (await readArchive()).map(({ brief: _b, ...t }) => t) });
      case "archive":
      case "restore":
      case "delete": {
        const ids = Array.isArray(b.ids) ? b.ids.filter((x: unknown): x is string => typeof x === "string") : [];
        if (!ids.length) throw new Error("Which tasks?");
        return Response.json(b.action === "archive" ? await archiveTasks(ids) : b.action === "restore" ? await restoreTasks(ids) : await deleteTasks(ids));
      }
      case "start":
        if (!b.id) throw new Error("Which task?");
        return Response.json({ task: await startTask(b.id) });
      case "start-all":
        return Response.json(await startAllAssigned());
      case "settings":
        return Response.json({ settings: await saveWorkSettings({ autoAssign: b.autoAssign, autoStart: b.autoStart, accounts: b.accounts, ...(b.coder !== undefined ? { coder: (b.coder ?? null) as never } : {}), ...(b.routes !== undefined ? { routes: (b.routes ?? []) as never } : {}), ...(b.picker !== undefined ? { picker: (b.picker ?? null) as never } : {}) }) });
      case "levelup-connect":
        if (!b.url || !b.key) throw new Error("Paste LevelUp's address and the key from LevelUp's Fleet panel.");
        return Response.json(await connectLevelup(b.url, b.key));
      case "levelup-disconnect":
        await disconnectLevelup();
        return Response.json({ ok: true });
      case "levelup-sync":
        await levelupTick();
        return Response.json({ ok: true });
      case "approve":
        if (!b.id) throw new Error("Which task?");
        await approveLevelupTask(b.id);
        return Response.json({ ok: true });
      case "area-repo":
        if (!b.repo) throw new Error("Which repository?");
        return Response.json({ areas: await saveAreas({ repo: { repo: b.repo, area: b.area ?? null } }) });
      case "area-folder":
        if (!b.area) throw new Error("Which area?");
        return Response.json({ areas: await saveAreas({ folder: { area: b.area, place: b.place && b.place.host && b.place.folder ? b.place : null } }) });
      case "area-clients":
        return Response.json({ areas: await saveAreas({ clients: Array.isArray(b.clients) ? b.clients : [] }) });
      default:
        return Response.json({ error: "unknown action" }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
