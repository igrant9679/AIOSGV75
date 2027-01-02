import { counted } from "./countWords";
import { modelFor } from "./aiModels";
import { cutWords } from "./plainAlertRules";
import { isAuthExpired } from "./signInRules";
import fsp from "fs/promises";
import path from "path";
import { mustRead, readStored, replaceFile } from "./safeWrite";
import {
  BUILD_STATUSES,
  CLOSED,
  DEFAULT_REPOS,
  FORUMS,
  buildBrief,
  communityItems,
  keepPosts,
  ownPost,
  parseRss,
  parseTriage,
  triagePrompt,
  type ForumPost,
  type QueueThread,
  type Triage,
} from "./communityRules";

/**
 * Community intake (rule 156), on the agents' home (lib/agentHome.ts). Every 10 minutes it reads MeYouSocial's queue
 * (GET /wp-json/mysq/v1/feed, the Community Queue plugin 0.8.0+) and the five product forums' RSS feeds: public
 * pages only, no account. New posts are triaged by Claude with no tools (the post fenced as data). The Board gets
 * what the site's published clocks need (first replies, decisions) and what a steward decided to build; "Build it"
 * (the owner's tap) starts Autopilot (rule 155) on a machine that has that product's repository, on its own branch,
 * and tracks it as a Work task. Since rule 169 (14 Dec 2026, the owner's decision) it also POSTS as the site's AI team
 * account (lib/communityPost.ts): first replies, follow-ups, answers, moves into the queue and status posts, under a
 * policy with one stop switch. It never changes a thread's status and never ships: decisions stay the stewards'.
 */

interface Settings {
  site: string;
  everyMin: number;
  forums: string[];
  repos: Record<string, string>;
  triage: boolean;
}
interface TaskLink {
  id: string;
  status: "doing" | "review" | "failed";
  host: string;
  hostLabel: string;
  folder: string;
  repo: string;
  at: number;
  note?: string;
}
interface State {
  settings: Settings;
  startedAt: number;
  lastRead?: number;
  lastError?: string;
  /** the site answered 404 for the feed: the queue plugin is older than 0.8.0 */
  feedMissing?: boolean;
  threads: Record<string, QueueThread>;
  forum: ForumPost[];
  triage: Record<string, Triage>;
  tasks: Record<string, TaskLink>;
  dismissed: Record<string, number>;
  toldProblems: Record<string, number>;
  requested?: number;
}

const FILE = path.join(process.cwd(), "data", "community.json");
const DEFAULTS: Settings = { site: "https://www.meyousocial.com", everyMin: 10, forums: FORUMS, repos: DEFAULT_REPOS, triage: true };
const FORUM_KEEP = 300;
const OWN_KEEP = 100;
const TRIAGE_PER_TICK = 6;
const UA = "Daedalus community intake (read-only)";

async function read(): Promise<State> {
  try {
    const s = (await readStored(FILE)) as State;
    return { ...s, settings: { ...DEFAULTS, ...s.settings, repos: { ...DEFAULTS.repos, ...(s.settings?.repos ?? {}) } }, threads: s.threads ?? {}, forum: s.forum ?? [], triage: s.triage ?? {}, tasks: s.tasks ?? {}, dismissed: s.dismissed ?? {}, toldProblems: s.toldProblems ?? {} };
  } catch {
    return { settings: { ...DEFAULTS }, startedAt: Date.now(), threads: {}, forum: [], triage: {}, tasks: {}, dismissed: {}, toldProblems: {} };
  }
}
let chain: Promise<unknown> = Promise.resolve();
function change<T>(fn: (s: State) => T | Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const s = await read();
    mustRead(FILE);
    const out = await fn(s);
    await fsp.mkdir(path.dirname(FILE), { recursive: true });
    await replaceFile(FILE, JSON.stringify(s));
    return out;
  });
  chain = run.catch(() => {});
  return run;
}

/** Rule 339: what the site calls the AI team account, to tell its own posts from members'. None without an account. */
const ownNames = () => import("./communityPost").then((m) => m.aiTeamNames()).catch(() => [] as string[]);

async function getText(url: string): Promise<{ status: number; text: string }> {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json, application/rss+xml, */*" }, signal: AbortSignal.timeout(30_000), redirect: "follow" });
  return { status: r.status, text: (await r.text()).slice(0, 5_000_000) };
}

/** Read the queue and the forums once (the tick, or "Read now"). */
export async function readCommunity(): Promise<{ threads: number; forum: number; error?: string }> {
  const s = await read();
  const base = s.settings.site.replace(/\/+$/, "");
  const errors: string[] = [];
  let threads: QueueThread[] = [];
  let feedMissing = false;
  try {
    const r = await getText(`${base}/wp-json/mysq/v1/feed?limit=100`);
    if (r.status === 404) feedMissing = true;
    else if (r.status === 403) errors.push("The queue isn't public yet (its Settings → Who sees it is not Everyone).");
    else if (r.status !== 200) errors.push(`The queue feed answered HTTP ${r.status}.`);
    else threads = ((JSON.parse(r.text) as { threads?: QueueThread[] }).threads ?? []).filter((t) => t && typeof t.id === "number");
  } catch (e) {
    errors.push(`The queue feed couldn't be read: ${(e as Error).message}`);
  }
  const posts: ForumPost[] = [];
  // the product forums, plus the forums the site updates post in (an Announcements forum): members reply there too
  const extra = await import("./teamsUpdates").then((m) => m.siteStreamForums()).catch(() => [] as string[]);
  for (const f of [...new Set([...s.settings.forums, ...extra])]) {
    try {
      const r = await getText(`${base}/forums/forum/${encodeURIComponent(f)}/feed/`);
      if (r.status === 200) posts.push(...parseRss(r.text, f));
      else errors.push(`The ${f} forum feed answered HTTP ${r.status}.`);
    } catch (e) {
      errors.push(`The ${f} forum feed couldn't be read: ${(e as Error).message}`);
    }
  }
  const names = await ownNames();
  await change((st) => {
    for (const t of threads) st.threads[String(t.id)] = t;
    const seen = new Set(st.forum.map((p) => p.guid));
    for (const p of posts) if (!seen.has(p.guid)) st.forum.unshift(p);
    st.forum = keepPosts(st.forum, names, FORUM_KEEP, OWN_KEEP);
    st.lastRead = Date.now();
    st.feedMissing = feedMissing;
    st.lastError = errors.length ? errors.join(" ") : undefined;
  });
  return { threads: threads.length, forum: posts.length, ...(errors.length ? { error: errors.join(" ") } : {}) };
}

/** Triage what is new: queue threads not yet triaged, and forum posts newer than when the agent started. */
async function triageSome(): Promise<number> {
  const s = await read();
  if (!s.settings.triage) return 0;
  const todo: ({ key: string; kind: "queue"; t: QueueThread } | { key: string; kind: "forum"; p: ForumPost })[] = [];
  for (const t of Object.values(s.threads)) if (!s.triage[`q:${t.id}`] && !CLOSED.includes(t.status)) todo.push({ key: `q:${t.id}`, kind: "queue", t });
  const names = await ownNames();
  for (const p of s.forum) if (!s.triage[`f:${p.guid}`] && p.at >= s.startedAt && !ownPost(p, names)) todo.push({ key: `f:${p.guid}`, kind: "forum", p });
  const { claudeNoTools } = await import("./githubReport");
  let n = 0;
  for (const item of todo.slice(0, TRIAGE_PER_TICK)) {
    const r = await claudeNoTools(triagePrompt(item.kind === "queue" ? { kind: "queue", t: item.t } : { kind: "forum", p: item.p }), modelFor("community")).catch((e: Error) => ({ text: "", error: e.message }));
    if (/limit|quota/i.test(r.error ?? "") || isAuthExpired(r.error)) break; // the plan is at its limit, or signed out: try again later, not mark them failed
    const tri = r.text ? parseTriage(r.text) : { summary: "", kind: "other" as const, severity: "low" as const, clarify: [], reply: "", next: "", at: Date.now(), error: r.error || "No answer." };
    await change((st) => void (st.triage[item.key] = tri));
    n++;
  }
  return n;
}

/** Keep each "Build it" Work task in step with its Autopilot run. */
async function followBuilds(): Promise<void> {
  const s = await read();
  const doing = Object.entries(s.tasks).filter(([, l]) => l.status === "doing");
  if (!doing.length) return;
  const { codeCall } = await import("./codeApi");
  const { mutateTasks, noteTask } = await import("./repoTasks");
  for (const [tid, l] of doing) {
    let v: { run?: { state: string; why?: string; turns: number; tests: { status: string; text: string }[]; branch?: string } | null };
    try {
      v = (await codeCall(l.host, "autopilot", { folder: l.folder })) as typeof v;
    } catch {
      continue; // that machine is away: try again next time
    }
    const run = v.run;
    if (!run || run.state === "running" || run.state === "held") continue;
    const open = run.tests.filter((t) => t.status === "open").map((t) => `- ${t.text}`);
    const text = `Autopilot ${run.state} after ${counted(run.turns, "turn")}${run.why ? `: ${run.why}` : ""}.${run.branch ? ` Branch: ${run.branch} on ${l.hostLabel}.` : ""}${open.length ? `\nTo test:\n${open.slice(0, 12).join("\n")}` : ""}`;
    await mutateTasks((all) => {
      const t = all.find((x) => x.id === l.id);
      if (!t) return;
      t.status = "review";
      t.result = { text, at: Date.now() };
      t.updatedAt = Date.now();
      noteTask(t, `Autopilot ${run.state}`);
    }).catch(() => {});
    await change((st) => {
      const x = st.tasks[tid];
      if (x) Object.assign(x, { status: run.state === "done" ? "review" : "failed", note: cutWords(text, 600) });
    });
  }
}

let busy = false;
export async function communityTick(): Promise<void> {
  if (busy) return;
  const [{ agentHome }, { moduleOn }] = await Promise.all([import("./agentHome"), import("./modules")]);
  if (!moduleOn("community") || !(await agentHome()).isThis) return;
  busy = true;
  try {
    const s = await read();
    if (s.requested || !s.lastRead || Date.now() - s.lastRead >= s.settings.everyMin * 60_000) {
      await readCommunity();
      await change((st) => void (st.requested = undefined));
    }
    await triageSome();
    await followBuilds();
    await (await import("./communityPost")).postingTick().catch(() => {});
  } finally {
    busy = false;
  }
}

/** For the Board, the Inbox and the agent card (lib/agentWaiting.ts). */
export async function communityBoard() {
  const s = await read();
  const posting = await (await import("./communityPost")).postingItems().catch(() => []);
  const names = await ownNames();
  return [...posting, ...communityItems({ threads: Object.values(s.threads), triage: s.triage, tasks: Object.fromEntries(Object.entries(s.tasks).map(([k, v]) => [k, { id: v.id, status: v.status }])), forum: s.forum.filter((p) => !ownPost(p, names)).map((p) => ({ ...p, triage: s.triage[`f:${p.guid}`] })), dismissed: s.dismissed, toldProblems: s.toldProblems })];
}

export async function communityView() {
  const s = await read();
  const threads = Object.values(s.threads).sort((a, b) => b.id - a.id);
  const names = await ownNames();
  const own = s.forum.filter((p) => ownPost(p, names));
  return {
    settings: s.settings,
    lastRead: s.lastRead ?? null,
    lastError: s.lastError ?? null,
    feedMissing: Boolean(s.feedMissing),
    startedAt: s.startedAt,
    threads: threads.map((t) => ({ ...t, replies: t.replies.slice(-6), triage: s.triage[`q:${t.id}`] ?? null, task: s.tasks[String(t.id)] ?? null, repo: s.settings.repos[t.product] ?? null })),
    forum: s.forum.filter((p) => !ownPost(p, names)).slice(0, 80).map((p) => ({ ...p, text: p.text.slice(0, 1200), triage: s.triage[`f:${p.guid}`] ?? null })),
    /** rule 339: the AI team's own release notes and answers, on their own */
    own: { count: own.length, posts: own.slice(0, 40).map((p) => ({ guid: p.guid, title: p.title, link: p.link, at: p.at, forum: p.forum })) },
    items: await communityBoard(),
    ...(await (await import("./communityPost")).postingView()),
  };
}

/** Start building a decided thread: Autopilot on a machine with the product's repository, tracked as a Work task. */
async function build(id: unknown): Promise<{ said: string }> {
  const s = await read();
  const t = s.threads[String(id)];
  if (!t) throw Object.assign(new Error("That thread isn't in the queue Daedalus has read."), { status: 404 });
  if (!BUILD_STATUSES.includes(t.status)) throw Object.assign(new Error(`It is ${t.status_label}: a steward marks it Planned (a problem) or Confirmed (a bug) before it is built.`), { status: 400 });
  if (s.tasks[String(t.id)]?.status === "doing") throw Object.assign(new Error("It is already being built."), { status: 400 });
  const repo = s.settings.repos[t.product];
  if (!repo) throw Object.assign(new Error(`No repository is set for ${t.product_name} (Community → Settings).`), { status: 400 });
  const { fleetPlaces, mutateTasks, noteTask } = await import("./repoTasks");
  const places = ((await fleetPlaces()).get(repo) ?? []).filter((p) => p.kind === "machine" && p.edit && (p.tool ?? "claude") === "claude" && p.folder && p.folder !== "~");
  const place = places.find((p) => p.local) ?? places[0];
  if (!place) throw Object.assign(new Error(`No machine has ${repo} checked out where Daedalus may edit it. Open the project on one machine first (a session in its folder, or Projects → New project from GitHub).`), { status: 400 });
  const tri = s.triage[`q:${t.id}`];
  const brief = buildBrief(t);
  const { codeCall } = await import("./codeApi");
  await codeCall(place.local ? undefined : place.host, "autopilot-start", { folder: place.folder, goal: brief, done: t.type === "bug" ? "the bug is reproduced, fixed at its cause, covered by a test, the checks pass, and it is committed on the branch" : "the change works as the steward decided, has tests, the checks pass, and it is committed on the branch", permitAuto: true, branch: true, maxTurns: 30, maxHours: 4 });
  const now = Date.now();
  const taskId = `community-${t.id}`;
  await mutateTasks((all) => {
    let w = all.find((x) => x.id === taskId);
    if (!w) {
      w = { id: taskId, repo, title: cutWords(`${t.type === "bug" ? "Fix" : "Build"}: ${t.title}`, 200), source: { kind: "community", label: `MeYouSocial ${t.type} #${t.id} (${t.product_name})`, url: t.url }, owner: false, priority: tri?.severity === "high" ? 1 : 2, status: "doing", assignee: { kind: "none" }, access: "edit", firstSeen: now, lastSeen: now, updatedAt: now, history: [] };
      all.push(w);
    }
    w.status = "doing";
    w.assignee = { kind: "machine", host: place.host, hostLabel: place.hostLabel, tool: "claude", folder: place.folder };
    w.origin = { kind: "community", id: t.id };
    w.approval = "approved";
    w.brief = brief;
    w.updatedAt = now;
    noteTask(w, `Build it: Autopilot started on ${place.hostLabel}`);
  });
  await change((st) => void (st.tasks[String(t.id)] = { id: taskId, status: "doing", host: place.host, hostLabel: place.hostLabel, folder: place.folder, repo, at: now }));
  await (await import("./communityPost")).noteBuilding(t).catch(() => {});
  return { said: `Autopilot started on ${place.hostLabel} in ${place.folder.split(/[\\/]/).pop()}, on its own branch. It's tracked in Work; you'll hear when it's done or needs you.` };
}

export async function communityPost(b: Record<string, unknown>, atScreen = false): Promise<unknown> {
  const posted = await (await import("./communityPost")).postingPost(b, atScreen);
  if (posted !== undefined) return posted;
  switch (b.action) {
    case "read":
      return change((s) => {
        s.requested = Date.now();
        return { said: "Reading the queue and the forums within a minute." };
      });
    case "run-now": {
      // one pass now (read, triage, draft and send under the policy), for the page's Run now and for testing a
      // development copy, which runs no background duties
      const r = await readCommunity();
      const triaged = await triageSome();
      await (await import("./communityPost")).postingTick();
      return { said: `Read ${r.threads} queue threads and ${r.forum} forum posts, triaged ${triaged}, and ran the posting pass.${r.error ? ` ${r.error}` : ""}` };
    }
    case "build":
      return build(b.id);
    case "dismiss": {
      const key = String(b.key ?? "");
      if (!key.startsWith("agent:community:")) throw Object.assign(new Error("Not a community item."), { status: 400 });
      return change((s) => {
        s.dismissed[key] = Date.now();
        const tested = /^agent:community:tested:(\d+):(\d+)$/.exec(key);
        if (tested) s.toldProblems[tested[1]] = Number(tested[2]);
        return { ok: true };
      });
    }
    case "retriage":
      return change((s) => {
        delete s.triage[String(b.key ?? "")];
        return { said: "It will be triaged again within a minute." };
      });
    case "settings":
      return change((s) => {
        const v = (b.settings ?? {}) as Partial<Settings>;
        if (typeof v.site === "string") {
          const u = (() => {
            try {
              return new URL(v.site);
            } catch {
              return null;
            }
          })();
          if (!u || u.protocol !== "https:") throw Object.assign(new Error("The site is an https:// address."), { status: 400 });
          s.settings.site = u.origin;
        }
        if (typeof v.everyMin === "number") s.settings.everyMin = Math.min(240, Math.max(5, Math.round(v.everyMin)));
        if (typeof v.triage === "boolean") s.settings.triage = v.triage;
        if (Array.isArray(v.forums)) s.settings.forums = v.forums.filter((f) => typeof f === "string" && /^[a-z0-9-]{2,60}$/.test(f)).slice(0, 20);
        if (v.repos && typeof v.repos === "object") for (const [k, r] of Object.entries(v.repos)) if (/^[a-z0-9-]{2,40}$/.test(k) && typeof r === "string" && (r === "" || /^[\w.-]+\/[\w.-]+$/.test(r))) { if (r) s.settings.repos[k] = r; else delete s.settings.repos[k]; }
        return { settings: s.settings };
      });
  }
  throw Object.assign(new Error("Unknown action."), { status: 400 });
}
