import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import {
  cleanSchedule,
  cleanStream,
  defaultStreams,
  draftProblems,
  draftPrompt,
  draftText,
  dueSlot,
  firstLine,
  flagsFrom,
  globMatch,
  helpSections,
  parseDraft,
  parsePosterResult,
  pickHelp,
  posterPrompt,
  sinceOf,
  sinceSections,
  slotAfter,
  textHash,
  textToHtml,
  answersPrompt,
  cleanRoutes,
  DEFAULT_ROUTES,
  routeProblem,
  streamArea,
  type TuRoutes,
  cleanForums,
  MAX_FORUMS,
  siteChatName,
  parseQuestion,
  questionPrompt,
  questionText,
  replyFlags,
  repliesTo,
  topicBase,
  topicParts,
  what,
  type ForumReply,
  type TuFacts,
  type TuRun,
  type TuSitePost,
  type TuStream,
  chatIdFrom,
  streamIdFrom,
  repoSources,
  editStream,
  type StreamEdit,
} from "./teamsUpdatesRules";

/**
 * Rule 185: Teams updates. Recurring announcement and how-to posts to Microsoft Teams group chats (the owner's request,
 * 2026-12-18), on the agents' home (the Work home, Legion7; rule 143's `agentRoute`). Each stream names a chat and its
 * sources (a repository's commit log on its live branch, a weekly write-up, a change log, the app's help text). A run
 * reads what went live since the stream's last post; nothing = "nothing to post"; else Claude Sonnet with no tools
 * writes "What's new" and "How to use it" (sources fenced as data, every item traced to a commit or dropped), the text
 * is checked (`draftProblems`), and the draft waits for the owner's Yes on the Teams updates page. Nothing is sent
 * without that Yes on that exact text (its hash). The Yes is posted by the scheduler's instance (rule 1: one poster),
 * through the Microsoft 365 connector when it may send, else Claude in Chrome with the owner's existing Teams web
 * sign-in, and confirmed by finding the post in the chat. Every run is a row in the register. Drafts quote private
 * repositories: data/teams-updates.json on the home only, never the vault (rule 44).
 *
 * A stream may instead post on the MeYouSocial community forums (target "site", the owner's ask the same day): each Yes
 * starts a topic in each of the stream's forums as the site's AI team account (rule 169's account, Community Queue
 * 0.10.0's POST /ai/forum-topic), and a site stream can also ask members a QUESTION drafted from the owner's gist.
 * Members' replies in those topics are read from each topic's own feed (public, no account) and, for a question, summed
 * up on request; the Community agent reads the same forums and handles replies as it does any forum post.
 */

const DATA = path.join(process.cwd(), "data");
const FILE = path.join(DATA, "teams-updates.json");
const WORK = path.join(DATA, "teams-updates-work");
const KEEP_RUNS = 400;
/** replies are read from each topic's feed for this long after posting, every REPLIES_EVERY_MS */
const REPLIES_FOR_MS = 30 * 86_400_000;
const REPLIES_EVERY_MS = 15 * 60_000;
const POST_TIMEOUT_MS = 15 * 60_000;

interface Store {
  streams: TuStream[];
  runs: TuRun[];
  /** streams asked for with Draft now */
  asked: string[];
  /** questions for members asked on the page: drafted one at a time by the scheduler's pass */
  questions: { id: string; stream: string; gist: string; at: number }[];
  /** the owner's rule: which area's posts go where (CommunityForce → Teams, LSI Media → the MeYouSocial forums) */
  routes: TuRoutes;
}

function readSync(): Store {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, "utf8")) as Partial<Store>;
    const streams = (Array.isArray(j.streams) ? j.streams : []).map((s) => cleanStream(s)).filter((s): s is TuStream => !!s);
    const questions = (Array.isArray(j.questions) ? j.questions : []).filter((q) => q && typeof q.id === "string" && typeof q.stream === "string" && typeof q.gist === "string");
    return { streams, runs: Array.isArray(j.runs) ? (j.runs as TuRun[]) : [], asked: Array.isArray(j.asked) ? j.asked.filter((x): x is string => typeof x === "string") : [], questions, routes: j.routes ? cleanRoutes(j.routes) : { ...DEFAULT_ROUTES } };
  } catch {
    return { streams: defaultStreams(), runs: [], asked: [], questions: [], routes: { ...DEFAULT_ROUTES } };
  }
}

let chain: Promise<unknown> = Promise.resolve();
/** Read, change, write: fresh each time (the route and the scheduler are separate module instances, rule 1). */
function update<T>(fn: (s: Store) => T): Promise<T> {
  const run = chain.then(async () => {
    const s = readSync();
    const out = fn(s);
    s.runs = s.runs.sort((a, b) => b.ranAt - a.ranAt).slice(0, KEEP_RUNS);
    await fsp.mkdir(DATA, { recursive: true });
    const tmp = `${FILE}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(s, null, 1), "utf8");
    for (let i = 0; ; i++) {
      try {
        await fsp.rename(tmp, FILE);
        break;
      } catch (e) {
        if (i >= 6) throw e;
        await new Promise((r) => setTimeout(r, 200 * (i + 1)));
      }
    }
    return out;
  });
  chain = run.catch(() => {});
  return run as Promise<T>;
}
const patchRun = (id: string, patch: Partial<TuRun>) =>
  update((s) => {
    const r = s.runs.find((x) => x.id === id);
    if (r) Object.assign(r, patch);
    return r ? { ...r } : null;
  });

const err = (message: string, status = 400) => Object.assign(new Error(message), { status });

// ─── areas: whose work a stream is, and where the owner's rule sends it ───

/** A repository's area from the owner's Repositories by area (Work), else an obvious name match. */
async function areaOfRepoFn(): Promise<(repo: string) => string | null> {
  const [{ readAreas }, { areaOfRepo }] = await Promise.all([import("./levelup"), import("./levelupRules")]);
  const map = readAreas().repos;
  return (repo) => areaOfRepo(repo, map);
}
async function areaNames(routes: TuRoutes): Promise<string[]> {
  const [{ readAreas }, { DEFAULT_CLIENTS }] = await Promise.all([import("./levelup"), import("./levelupRules")]);
  return [...new Set([...DEFAULT_CLIENTS, ...readAreas().clients, ...Object.keys(routes)])];
}
/** Why the owner's routing rule forbids this stream posting where it does, or null. */
async function routeCheck(st: TuStream, routes: TuRoutes): Promise<string | null> {
  return routeProblem(st.target, streamArea(st, await areaOfRepoFn()), routes);
}

// ─── reading the sources ───

async function ghFor(repo: string): Promise<string | undefined> {
  const { ghToken } = await import("./github");
  const { readGithubReport } = await import("./githubReport");
  const rep = await readGithubReport().catch(() => null);
  const account = rep?.repos.find((r) => r.id === repo)?.account ?? repo.split("/")[0];
  return ghToken(account) ?? undefined;
}

async function rawFile(repo: string, branch: string, p: string, token?: string): Promise<string | null> {
  const { rest } = await import("./github");
  const enc = p.split("/").map(encodeURIComponent).join("/");
  const buf = await rest<Buffer>(`/repos/${repo}/contents/${enc}?ref=${encodeURIComponent(branch)}`, token, { raw: true }).catch(() => null);
  return buf ? buf.toString("utf8") : null;
}

interface GhCommit { sha: string; commit: { message: string; author?: { date?: string }; committer?: { date?: string } } }
interface GhCommitFull { files?: { filename?: string }[]; commit?: { message?: string } }

async function gather(st: TuStream, since: number, until: number): Promise<{ facts: TuFacts; notes: string[] }> {
  const { rest } = await import("./github");
  const facts: TuFacts = { app: st.app, chatName: st.chatName, target: st.target, since, until, commits: [], docs: [], help: [], avoid: st.avoid };
  const notes: string[] = [];
  const helpWanted: { src: (typeof st.sources)[number]; token?: string }[] = [];
  for (const src of st.sources) {
    const token = await ghFor(src.repo);
    if (!token) notes.push(`no GitHub sign-in on this machine for ${src.repo.split("/")[0]}`);
    if (src.kind === "commits") {
      for (let page = 1; page <= 3; page++) {
        const got = await rest<GhCommit[]>(`/repos/${src.repo}/commits?sha=${encodeURIComponent(src.branch)}&since=${new Date(since).toISOString()}&until=${new Date(until).toISOString()}&per_page=100&page=${page}`, token).catch((e: Error) => {
          throw err(`GitHub didn't list ${src.repo}'s commits: ${e.message}`, 502);
        });
        for (const c of got) {
          const date = Date.parse(c.commit.committer?.date ?? c.commit.author?.date ?? "");
          if (!(date > since)) continue; // GitHub's since is inclusive: the last post's own moment is covered already
          facts.commits.push({ sha: c.sha, date, title: c.commit.message.split("\n")[0].slice(0, 200) });
        }
        if (got.length < 100) break;
      }
      for (const c of facts.commits.slice(0, 40)) {
        const full = await rest<GhCommitFull>(`/repos/${src.repo}/commits/${c.sha}`, token).catch(() => null);
        if (!full) continue;
        const body = String(full.commit?.message ?? "").split("\n").slice(1).join("\n").replace(/^\s*Co-Authored-By:.*$/gim, "").trim();
        if (body) c.body = body.slice(0, 1500);
        c.files = (full.files ?? []).map((f) => String(f.filename ?? "")).filter(Boolean).slice(0, 12);
      }
    } else if (src.kind === "latest" && src.pattern) {
      const dir = src.pattern.includes("/") ? src.pattern.slice(0, src.pattern.lastIndexOf("/")) : "";
      const base = src.pattern.slice(dir ? dir.length + 1 : 0);
      const list = await rest<{ name: string; type: string; path: string }[]>(`/repos/${src.repo}/contents/${dir}?ref=${encodeURIComponent(src.branch)}`, token).catch(() => null);
      const pick = (Array.isArray(list) ? list : []).filter((f) => f.type === "file" && globMatch(base, f.name)).sort((a, b) => b.name.localeCompare(a.name))[0];
      const text = pick ? await rawFile(src.repo, src.branch, pick.path, token) : null;
      if (text) facts.docs.push({ label: pick!.name.replace(/\.md$/i, ""), text: text.slice(0, 30_000) });
      else notes.push(`no ${src.pattern} on ${src.branch}`);
    } else if (src.kind === "since" && src.path) {
      const text = await rawFile(src.repo, src.branch, src.path, token);
      const part = text ? sinceSections(text, since) : "";
      if (part) facts.docs.push({ label: src.path, text: part });
    } else if (src.kind === "help") helpWanted.push({ src, token });
  }
  // help text last: its sections are picked by what changed
  const about = [...facts.commits.map((c) => `${c.title} ${c.body ?? ""}`), ...facts.docs.map((d) => d.text.slice(0, 8000))].join("\n");
  for (const { src, token } of helpWanted) {
    if (!facts.commits.length) break;
    const text = await rawFile(src.repo, src.branch, src.path!, token);
    if (text) facts.help.push(...pickHelp(helpSections(text, src.path!), about, 25_000 / helpWanted.length));
    else notes.push(`couldn't read ${src.path}`);
  }
  return { facts, notes };
}

// ─── a run: draft ───

async function notify(title: string, body: string): Promise<void> {
  await import("./push").then((m) => m.sendPush({ title, body, tag: "teams-updates", url: "/teams-updates" })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram(`📣 ${title}: ${body}`)).catch(() => {});
}

/** Everything that holds a draft: Teams' rules, plus, on the public forums, anything private (rule 169's guard). */
async function problemsOf(text: string, st: Pick<TuStream, "avoid" | "target">): Promise<string[]> {
  const { secretIn } = await import("./vaultBackupRules");
  const out = draftProblems(text, st.avoid, secretIn);
  if (st.target === "site") {
    const priv = await (await import("./communityPost")).sitePrivateProblem(text).catch(() => null);
    if (priv) out.push(priv.replace(/: never posted\.\s*$/, "").replace(/[.\s]+$/, "").replace(/^It /, "it "));
  }
  return out;
}

const readyWords = (r: Pick<TuRun, "target" | "kind">) => (r.kind === "question" ? "Question for members ready" : r.target === "site" ? "Site update ready" : "Teams update ready");

/** A question for members, drafted from the owner's gist (the site only). */
async function draftQuestion(run: TuRun, st: TuStream): Promise<TuRun | null> {
  const help: ReturnType<typeof pickHelp> = [];
  for (const src of st.sources.filter((x) => x.kind === "help" && x.path)) {
    const text = await rawFile(src.repo, src.branch, src.path!, await ghFor(src.repo));
    if (text) help.push(...pickHelp(helpSections(text, src.path!), run.gist ?? "", 12_000));
  }
  const { claudeNoTools, extractJson } = await import("./githubReport");
  const { redactSecrets } = await import("./sessionDigest");
  let problems: string[] | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await claudeNoTools(questionPrompt({ app: st.app, forums: st.forums ?? [], gist: run.gist ?? "", help, avoid: st.avoid }, problems), "sonnet");
    if (r.error) return patchRun(run.id, { state: "failed", error: `The writer failed: ${r.error.slice(0, 300)}`, finishedAt: Date.now() });
    const q = parseQuestion(extractJson(r.text));
    if (!q) return patchRun(run.id, { state: "failed", error: "The writer's answer wasn't a question post. Try again, or say more in the gist.", finishedAt: Date.now() });
    const text = redactSecrets(questionText(q));
    problems = await problemsOf(text, st);
    if (!problems.length || attempt === 1) {
      const done = await patchRun(run.id, { state: "drafted", text, hash: textHash(text), problems: problems.length ? problems : undefined, finishedAt: Date.now() });
      await notify(`${readyWords(run)}: ${st.name}`, `For ${st.chatName}. Nothing is posted until you press Yes on the updates page.${problems.length ? ` Held: ${problems[0]}.` : ""}`);
      return done;
    }
  }
  return null;
}

async function draftRun(streamId: string, by: TuRun["by"], slot?: number, gist?: string): Promise<TuRun | null> {
  const now = Date.now();
  const st = readSync().streams.find((s) => s.id === streamId);
  if (!st) return null;
  const since = sinceOf(st, now);
  const blocked = await routeCheck(st, readSync().routes);
  const run: TuRun = { id: `tu-${now.toString(36)}-${crypto.randomBytes(2).toString("hex")}`, stream: st.id, streamName: st.name, chatName: st.chatName, target: st.target, kind: gist ? "question" : "update", ...(gist ? { gist } : {}), by, scheduledFor: slot, ranAt: now, since, until: now, state: "drafting", commits: [] };
  await update((s) => {
    s.runs.unshift(run);
    if (slot) {
      const x = s.streams.find((y) => y.id === st.id);
      if (x) x.lastSlot = slot;
    }
  });
  try {
    if (blocked) return await patchRun(run.id, { state: "failed", error: `Not drafted: ${blocked}. Change the stream's area or where it posts.`, finishedAt: Date.now() });
    if (gist) return await draftQuestion(run, st);
    if (!st.sources.length) return await patchRun(run.id, { state: "nothing", why: "This stream reads no repository: it is for questions only.", finishedAt: Date.now() });
    const { facts, notes } = await gather(st, since, now);
    const commits = facts.commits.map((c) => ({ sha: c.sha, title: c.title, date: c.date }));
    const docs = facts.docs.map((d) => d.label);
    if (!facts.commits.length) return await patchRun(run.id, { state: "nothing", commits, docs, why: `Nothing went live since ${new Date(since).toLocaleString()}.${notes.length ? ` (${notes.join("; ")})` : ""}`, finishedAt: Date.now() });
    const { claudeNoTools, extractJson } = await import("./githubReport");
    const { redactSecrets } = await import("./sessionDigest");
    let problems: string[] | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await claudeNoTools(draftPrompt(facts, problems), "sonnet");
      if (r.error) return await patchRun(run.id, { state: "failed", commits, docs, error: `The writer failed: ${r.error.slice(0, 300)}`, finishedAt: Date.now() });
      const p = parseDraft(extractJson(r.text), facts.commits.map((c) => c.sha), docs);
      if (p.nothing) return await patchRun(run.id, { state: "nothing", commits, docs, why: p.nothing, dropped: p.dropped.length ? p.dropped : undefined, finishedAt: Date.now() });
      const text = redactSecrets(draftText(p.draft!));
      problems = await problemsOf(text, st);
      if (!problems.length || attempt === 1) {
        const done = await patchRun(run.id, { state: "drafted", commits, docs, text, hash: textHash(text), problems: problems.length ? problems : undefined, dropped: p.dropped.length ? p.dropped : undefined, finishedAt: Date.now() });
        await notify(`${readyWords(run)}: ${st.name}`, `For ${st.target === "site" ? st.chatName : `"${st.chatName}"`}, ${commits.length} commit${commits.length === 1 ? "" : "s"}. Nothing is posted until you press Yes on the updates page.${problems.length ? ` Held: ${problems[0]}.` : ""}`);
        return done;
      }
    }
    return null;
  } catch (e) {
    return patchRun(run.id, { state: "failed", error: (e as Error).message.slice(0, 400), finishedAt: Date.now() });
  }
}

// ─── a run: post (the owner's Yes) ───

const POSTER_TOOLS = [
  "mcp__claude_ai_ms365__teams_send_chat_message",
  "mcp__claude_ai_ms365__chat_message_search",
  "mcp__claude_ai_ms365__teams_list_chats",
  "mcp__claude_ai_ms365__get_granted_scopes",
  "mcp__claude_ai_ms365__read_resource",
  "mcp__claude-in-chrome__list_connected_browsers",
  "mcp__claude-in-chrome__select_browser",
  "mcp__claude-in-chrome__tabs_context_mcp",
  "mcp__claude-in-chrome__tabs_create_mcp",
  "mcp__claude-in-chrome__tabs_close_mcp",
  "mcp__claude-in-chrome__navigate",
  "mcp__claude-in-chrome__computer",
  "mcp__claude-in-chrome__find",
  "mcp__claude-in-chrome__read_page",
  "mcp__claude-in-chrome__get_page_text",
  "mcp__claude-in-chrome__javascript_tool",
];
const BUILTIN_OFF = "Bash,PowerShell,Edit,Write,MultiEdit,NotebookEdit,Read,Glob,Grep,WebFetch,WebSearch,Task,TodoWrite";

async function postRun(id: string): Promise<void> {
  const s = readSync();
  const run = s.runs.find((r) => r.id === id);
  const st = run && s.streams.find((x) => x.id === run.stream);
  if (!run || !st || run.state !== "approved" || !run.text || !run.approvedAt) return;
  await patchRun(id, { state: "posting", tries: (run.tries ?? 0) + 1, error: undefined });
  if ((run.target ?? "teams") === "site") return postSite(run, st);
  const html = textToHtml(run.text);
  const plain = run.text.replace(/\*\*(.+?)\*\*/g, "$1");
  const first = firstLine(run.text);
  await fsp.mkdir(WORK, { recursive: true });
  const { runClaudeText } = await import("./runners");
  const { extractJson } = await import("./githubReport");
  // the connector and Claude in Chrome only; nothing that isn't listed may run (dontAsk denies it at once)
  const r = await runClaudeText(posterPrompt({ chatId: st.chatId, chatName: st.chatName, html, plain, first, approvedAt: run.approvedAt }), ["--model", "sonnet", "--chrome", "--permission-mode", "dontAsk", "--disallowedTools", BUILTIN_OFF, "--allowedTools", POSTER_TOOLS.join(",")], WORK, POST_TIMEOUT_MS);
  const res = parsePosterResult(extractJson(r.text));
  const now = Date.now();
  if (res && (res.posted || res.already)) {
    await update((x) => {
      const y = x.runs.find((z) => z.id === id);
      if (y) Object.assign(y, { state: "posted", postedAt: now, route: res.route, link: res.link, sessionId: r.sessionId, error: res.confirmed || res.already ? undefined : `Posted${res.route === "connector" ? " through the connector" : ""}, not yet confirmed: Teams' search can take a few minutes to show a new message. Look in Teams.`, finishedAt: now });
      const z = x.streams.find((w) => w.id === st.id);
      if (z) {
        z.lastPostAt = now;
        z.coveredTo = Math.max(z.coveredTo ?? 0, run.until ?? run.ranAt);
      }
    });
    return;
  }
  const error = res?.error || r.error || "The poster's answer wasn't in the expected shape.";
  await patchRun(id, { state: "failed", route: res?.route, sessionId: r.sessionId, error: error.slice(0, 400), finishedAt: now });
  await notify(`Teams update not posted: ${st.name}`, error.slice(0, 200));
}

/** A site post: one topic per forum, as the AI team account; a retry posts only where it didn't land. */
async function postSite(run: TuRun, st: TuStream): Promise<void> {
  const { siteTopic } = await import("./communityPost");
  const { title, body } = topicParts(run.text!);
  const done = new Map((run.posts ?? []).filter((p) => p.url && !p.error).map((p) => [p.forum, p]));
  const posts: TuSitePost[] = [];
  for (const forum of st.forums ?? []) {
    const had = done.get(forum);
    if (had) {
      posts.push(had);
      continue;
    }
    try {
      posts.push({ forum, ...(await siteTopic(forum, title, body)) });
    } catch (e) {
      posts.push({ forum, error: (e as Error).message.slice(0, 300) });
    }
  }
  const now = Date.now();
  const failed = posts.filter((p) => p.error);
  const landed = posts.filter((p) => !p.error);
  await update((x) => {
    const y = x.runs.find((z) => z.id === run.id);
    if (y) {
      Object.assign(y, { posts, route: "site", link: landed[0]?.url, finishedAt: now });
      if (failed.length) Object.assign(y, { state: "failed", error: `${failed.map((p) => `${p.forum}: ${p.error}`).join(" · ")}${landed.length ? ` (posted in ${landed.map((p) => p.forum).join(", ")}; Try again posts only the rest)` : ""}`.slice(0, 600) });
      else Object.assign(y, { state: "posted", postedAt: now, error: posts.some((p) => p.held) ? "Posted, but bbPress held it for a moderator: approve it in the forum's moderation queue." : undefined });
    }
    const z = x.streams.find((w) => w.id === st.id);
    if (z && !failed.length && run.kind !== "question") {
      z.lastPostAt = now;
      z.coveredTo = Math.max(z.coveredTo ?? 0, run.until ?? run.ranAt);
    }
  });
  if (failed.length) await notify(`${what(run).replace(/^an? /, "")} not posted: ${st.name}`.replace(/^./, (c) => c.toUpperCase()), failed[0].error!.slice(0, 200));
}

// ─── members' replies in the topics (the site) ───

interface Replies {
  at: number;
  count: number;
  list: ForumReply[];
}
const RFILE = path.join(DATA, "teams-updates-replies.json");
function readReplies(): Record<string, Replies> {
  try {
    return JSON.parse(fs.readFileSync(RFILE, "utf8")) as Record<string, Replies>;
  } catch {
    return {};
  }
}

/** Read each recent site topic's own feed (public pages, no account): members' replies, never the AI team's own. */
async function readTopicReplies(now: number): Promise<void> {
  const runs = readSync().runs.filter((r) => r.target === "site" && r.state === "posted" && (r.posts ?? []).some((p) => p.url) && now - (r.postedAt ?? r.ranAt) < REPLIES_FOR_MS);
  if (!runs.length) return;
  const all = readReplies();
  const due = runs.filter((r) => !all[r.id] || now - all[r.id].at >= REPLIES_EVERY_MS).slice(0, 6);
  if (!due.length) return;
  const { parseRss } = await import("./communityRules");
  const { aiTeamNames } = await import("./communityPost");
  const self = await aiTeamNames().catch(() => []);
  for (const r of due) {
    const items: ForumReply[] = [];
    for (const p of (r.posts ?? []).filter((x) => x.url)) {
      try {
        const res = await fetch(`${topicBase(p.url!)}feed/`, { headers: { "User-Agent": "Daedalus AI team (read-only)", Accept: "application/rss+xml, */*" }, signal: AbortSignal.timeout(30_000) });
        if (res.ok) items.push(...parseRss((await res.text()).slice(0, 3_000_000), p.forum).map((x) => ({ link: x.link, author: x.author, title: x.title, text: x.text.slice(0, 2000), at: x.at })));
      } catch {}
    }
    const list = repliesTo(r, items, self).slice(-80);
    all[r.id] = { at: now, count: list.length, list };
  }
  for (const k of Object.keys(all)) if (!runs.some((r) => r.id === k) && now - all[k].at > REPLIES_FOR_MS) delete all[k];
  await fsp.mkdir(DATA, { recursive: true });
  const tmp = `${RFILE}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(all), "utf8");
  await fsp.rename(tmp, RFILE).catch(() => {});
}

/** The owner asked for a question's answers to be summed up: Claude, tools off, the replies fenced as data. */
async function summarizeAnswers(id: string): Promise<void> {
  const run = readSync().runs.find((r) => r.id === id);
  const rep = readReplies()[id];
  if (!run || !run.text) return;
  if (!rep?.list.length) return void (await patchRun(id, { answersAsked: undefined, answers: { at: Date.now(), count: 0, text: "No member has replied yet." } } as Partial<TuRun>));
  const { claudeNoTools } = await import("./githubReport");
  const { redactSecrets } = await import("./sessionDigest");
  const t = topicParts(run.text);
  const r = await claudeNoTools(answersPrompt({ title: t.title, text: t.body }, rep.list), "sonnet");
  await patchRun(id, { answersAsked: undefined, answers: { at: Date.now(), count: rep.list.length, text: r.error ? `Couldn't sum them up: ${r.error.slice(0, 200)}` : redactSecrets(r.text.trim()).slice(0, 4000) }, seenReplies: rep.list.length });
}

// ─── the scheduler's pass ───

const G = globalThis as { __mcTuBusy?: boolean };

/** Every minute in the scheduler's instance, on the agents' home only: posts what was approved, then drafts. */
export async function teamsUpdatesTick(now = Date.now()): Promise<void> {
  if (G.__mcTuBusy) return;
  const { agentHome } = await import("./agentHome");
  if (!(await agentHome()).isThis) return;
  const { moduleOn } = await import("./modules");
  if (!moduleOn("teamsupdates")) return;
  G.__mcTuBusy = true;
  try {
    const s = readSync();
    // only this pass drafts and posts (one at a time, guarded above), so a run still "drafting" or "posting" now was left
    // half-way by a restart: a draft fails; a post is tried again (the poster first looks for it in the chat), 3 tries at most
    for (const r of s.runs) {
      if (r.state === "drafting") await patchRun(r.id, { state: "failed", error: "Daedalus restarted while it was drafting: press Draft now again.", finishedAt: now });
      if (r.state === "posting") await patchRun(r.id, (r.tries ?? 0) >= 3 ? { state: "failed", error: "Posting was cut off three times (Daedalus restarted): look in the chat, then Try again.", finishedAt: now } : { state: "approved" });
    }
    // 1. the owner's Yes: post (not held by the fleet pause: it was just asked for)
    const approved = readSync().runs.filter((r) => r.state === "approved").sort((a, b) => (a.approvedAt ?? 0) - (b.approvedAt ?? 0))[0];
    if (approved) return void (await postRun(approved.id));
    // 2. Draft now, and questions asked on the page
    const asked = s.asked[0];
    if (asked) {
      await update((x) => void (x.asked = x.asked.filter((a) => a !== asked)));
      if (!s.runs.some((r) => r.stream === asked && r.state === "drafting")) await draftRun(asked, "you");
      return;
    }
    const q = s.questions[0];
    if (q) {
      await update((x) => void (x.questions = x.questions.filter((y) => y.id !== q.id)));
      return void (await draftRun(q.stream, "you", undefined, q.gist));
    }
    // 3. answers the owner asked to have summed up, and members' replies (public feeds)
    const sum = s.runs.find((r) => r.answersAsked);
    if (sum) return void (await summarizeAnswers(sum.id));
    await readTopicReplies(now).catch(() => {});
    // 4. the schedules (held by the fleet pause, rule 32)
    const { isPaused } = await import("./fleetPause");
    if (isPaused()) return;
    for (const st of s.streams) {
      const slot = dueSlot(st, now);
      if (slot) return void (await draftRun(st.id, "schedule", slot));
    }
  } finally {
    G.__mcTuBusy = false;
  }
}

// ─── the page ───

const withReplies = (runs: TuRun[], rep: Record<string, Replies>) => runs.map((r) => ({ ...r, replyCount: rep[r.id]?.count ?? 0 }));
const allFlags = (s: Store, now: number) => [...flagsFrom(s.runs, now), ...replyFlags(withReplies(s.runs, readReplies()), now)];

export async function teamsUpdatesView(now = Date.now()) {
  const s = readSync();
  const rep = readReplies();
  const areaOf = await areaOfRepoFn();
  return {
    routes: s.routes,
    areas: await areaNames(s.routes),
    streams: s.streams.map((st) => {
      const area = streamArea(st, areaOf);
      return { ...st, areaShown: area, areaFrom: st.area ? "you" : area ? "repository" : null, routeProblem: routeProblem(st.target, area, s.routes), nextSlot: slotAfter(st.schedule, now), since: sinceOf(st, now) };
    }),
    runs: s.runs.slice(0, 150).map((r) => ({
      ...r,
      html: r.text && (r.state === "drafted" || r.state === "approved" || r.state === "posting" || r.state === "posted" || r.state === "failed") ? textToHtml(r.text) : undefined,
      replyCount: rep[r.id]?.count ?? 0,
      replies: rep[r.id]?.list.slice(-30).reverse(),
    })),
    flags: allFlags(s, now),
    asked: s.asked,
    questions: s.questions,
  };
}

/** The register in a few lines, for the agents' card and Ask. */
export function teamsUpdatesSummary(now = Date.now()): string {
  const s = readSync();
  const on = s.streams.filter((x) => x.enabled);
  const flags = allFlags(s, now);
  return `${on.length ? `${on.map((x) => x.name).join(", ")} on` : "No stream switched on"}${flags.length ? ` · ${flags.length} waiting on you` : ""}${s.runs[0] ? ` · last run ${s.runs[0].streamName}: ${s.runs[0].state}` : ""}`;
}

export async function teamsUpdatesPost(b: Record<string, unknown>, actor: { name: string; role: string }): Promise<unknown> {
  if (actor.role !== "owner") throw err("Updates are the owner's alone.", 403);
  const id = typeof b.id === "string" ? b.id.slice(0, 60) : "";
  switch (b.action) {
    case "draft": {
      const sid = String(b.stream ?? "");
      const s = readSync();
      if (!s.streams.some((x) => x.id === sid)) throw err("No such stream.", 404);
      if (s.runs.some((r) => r.stream === sid && r.state === "drafting")) throw err("A draft for it is being written already.", 409);
      await update((x) => void (x.asked.includes(sid) || x.asked.push(sid)));
      return { said: "Drafting within a minute: a minute or two to write." };
    }
    case "add": {
      // a new stream, or (replace: true) a stream's whole definition; runs are kept
      // the page sends plain words (a name, a chat link, repositories); the API may also send a whole definition
      const raw: Record<string, unknown> = { ...(typeof b.stream === "object" && b.stream ? (b.stream as Record<string, unknown>) : {}) };
      if (!raw.id && typeof raw.name === "string") raw.id = streamIdFrom(raw.name, readSync().streams.map((x) => x.id));
      if (raw.chat !== undefined) raw.chatId = chatIdFrom(raw.chat);
      if (raw.repos !== undefined) raw.sources = repoSources(raw.repos);
      const st = cleanStream({ ...raw, createdAt: Date.now() });
      if (!st) {
        if (raw.target !== "site" && !chatIdFrom(raw.chatId)) throw err("Not added: paste the Teams chat's link (in Teams: ⋯ next to the chat → Copy link) or its id.");
        if (raw.target === "site" && !cleanForums(raw.forums).length) throw err(`Not added: name at least one forum by its slug (up to ${MAX_FORUMS}).`);
        if (raw.target !== "site") throw err("Not added: a Teams stream reports what went live, so it needs at least one repository (owner/name).");
        throw err("That stream isn't valid: check its name, repositories (owner/name or owner/name@branch) and where it posts.");
      }
      const blocked = await routeCheck(st, readSync().routes);
      if (blocked) throw err(`Not added: ${blocked}.`, 409);
      return update((s) => {
        const i = s.streams.findIndex((x) => x.id === st.id);
        if (i >= 0 && b.replace !== true) throw err(`There is a stream called ${st.id} already.`, 409);
        if (i >= 0) s.streams[i] = { ...st, lastSlot: s.streams[i].lastSlot, createdAt: s.streams[i].createdAt };
        else s.streams.push(st);
        return { said: `${i >= 0 ? "Replaced" : "Added"} ${st.name}.` };
      });
    }
    case "remove-stream": {
      const sid = String(b.stream ?? "");
      return update((s) => {
        if (!s.streams.some((x) => x.id === sid)) throw err("No such stream.", 404);
        s.streams = s.streams.filter((x) => x.id !== sid);
        return { said: "Removed (its runs stay in the register)." };
      });
    }
    case "stream": {
      const sid = String(b.stream ?? "");
      const edit: StreamEdit = { name: b.name, target: b.target, chat: b.chat, chatName: b.chatName, forums: b.target !== undefined || b.repos !== undefined || b.name !== undefined || b.chat !== undefined ? b.forums : undefined, repos: b.repos };
      if ([edit.name, edit.target, edit.chat, edit.chatName, edit.repos].some((v) => v !== undefined)) {
        // where it posts, its name, its repositories: the whole stream is checked again, and the routing rule with it
        const cur = readSync();
        const st = cur.streams.find((x) => x.id === sid);
        if (!st) throw err("No such stream.", 404);
        const next = editStream(st, edit);
        if (!next) {
          if ((edit.target ?? st.target ?? "teams") === "teams") throw err("Not changed: a Teams stream needs the chat (its link or id) and at least one repository (owner/name).");
          throw err(`Not changed: a site stream needs 1 to ${MAX_FORUMS} forums (their slugs).`);
        }
        const blocked = await routeCheck(next, cur.routes);
        if (blocked) throw err(`Not changed: ${blocked}.`, 409);
        return update((s) => {
          const i = s.streams.findIndex((x) => x.id === sid);
          if (i < 0) throw err("No such stream.", 404);
          s.streams[i] = { ...next, enabled: s.streams[i].enabled, enabledAt: s.streams[i].enabledAt, lastSlot: s.streams[i].lastSlot };
          return { said: next.target === "site" ? `Saved: ${next.name} posts in ${next.forums?.join(", ")}.` : `Saved: ${next.name} posts to \u201c${next.chatName}\u201d.` };
        });
      }
      if (typeof b.area === "string") {
        const cur = readSync();
        const st = cur.streams.find((x) => x.id === sid);
        if (!st) throw err("No such stream.", 404);
        const area = b.area.trim().slice(0, 80);
        const blocked = await routeCheck({ ...st, area: area || undefined }, cur.routes);
        if (blocked) throw err(`Not changed: ${blocked}.`, 409);
      }
      return update((s) => {
        const st = s.streams.find((x) => x.id === sid);
        if (!st) throw err("No such stream.", 404);
        if (typeof b.area === "string") st.area = b.area.trim().slice(0, 80) || undefined;
        if (typeof b.enabled === "boolean" && b.enabled !== st.enabled) {
          st.enabled = b.enabled;
          if (b.enabled) st.enabledAt = Date.now();
        }
        if (b.schedule) st.schedule = cleanSchedule(b.schedule, st.schedule);
        if (b.forums !== undefined) {
          if (st.target !== "site") throw err("Only a site stream posts in forums.");
          const f = cleanForums(b.forums);
          if (!f.length) throw err(`Name at least one forum by its slug (up to ${MAX_FORUMS}).`);
          st.forums = f;
          st.chatName = siteChatName(f);
        }
        if (Array.isArray(b.avoid)) st.avoid = b.avoid.map((a) => String(a).trim().slice(0, 80)).filter((a) => a.length >= 2).slice(0, 100);
        if (typeof b.lastPostAt === "number" && b.lastPostAt > 0 && b.lastPostAt <= Date.now()) st.lastPostAt = st.coveredTo = b.lastPostAt;
        return { said: "Saved." };
      });
    }
    case "question": {
      // a question for members, from the owner's gist (the site only): drafted by the scheduler's pass, then the same Yes
      const sid = String(b.stream ?? "");
      const gist = typeof b.gist === "string" ? b.gist.replace(/\r\n?/g, "\n").trim().slice(0, 3000) : "";
      if (gist.length < 10) throw err("Say in a sentence or two what you want to ask members.");
      const st = readSync().streams.find((x) => x.id === sid);
      if (!st) throw err("No such stream.", 404);
      if (st.target !== "site") throw err("Questions go to the MeYouSocial forums: pick a site stream.");
      await update((x) => void x.questions.push({ id: crypto.randomBytes(4).toString("hex"), stream: sid, gist, at: Date.now() }));
      return { said: "Drafting the question within a minute. Nothing is posted until you press Yes." };
    }
    case "routes": {
      // the owner's rule: which area's posts go where; a stream already on the wrong side can't draft or be approved
      const routes = cleanRoutes(b.routes, {});
      return update((s) => {
        s.routes = routes;
        return { said: "Saved.", routes };
      });
    }
    case "forums":
      // the forums the AI team account may start topics in (Community Queue 0.10.0)
      return (await import("./communityPost")).siteForums();
    case "answers": {
      // sum up members' replies to a question (Claude, tools off, within a minute or two)
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r || r.target !== "site" || r.state !== "posted") throw err("Only a posted site topic has replies.", 409);
        r.answersAsked = true;
        return { said: "Summing up the replies within a minute or two." };
      });
    }
    case "seen": {
      const n = readReplies()[id]?.count ?? 0;
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r) throw err("No such run.", 404);
        r.seenReplies = n;
        return { ok: true };
      });
    }
    case "edit": {
      const text = typeof b.text === "string" ? b.text.replace(/\r\n?/g, "\n").trim().slice(0, 12_000) : "";
      if (!text) throw err("The text is empty.");
      const s0 = readSync();
      const r0 = s0.runs.find((x) => x.id === id);
      const st0 = r0 && s0.streams.find((x) => x.id === r0.stream);
      const problems = await problemsOf(text, { avoid: st0?.avoid ?? [], target: r0?.target ?? "teams" });
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r) throw err("No such draft.", 404);
        if (r.state !== "drafted") throw err(`It is ${r.state} already: only a draft waiting for your Yes can be edited.`, 409);
        Object.assign(r, { text, hash: textHash(text), edited: true, dropped: undefined, problems: problems.length ? problems : undefined });
        return { said: problems.length ? `Saved, but still held: ${problems.join("; ")}.` : "Saved.", hash: r.hash };
      });
    }
    case "approve": {
      const s0 = readSync();
      const r0 = s0.runs.find((x) => x.id === id);
      const st0 = r0 && s0.streams.find((x) => x.id === r0.stream);
      const problems = r0?.text ? await problemsOf(r0.text, { avoid: st0?.avoid ?? [], target: r0.target ?? "teams" }) : [];
      const blocked = st0 ? await routeCheck(st0, s0.routes) : null;
      if (blocked) throw err(`Not approved: ${blocked}.`, 409);
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r || !r.text) throw err("No such draft.", 404);
        if (r.state !== "drafted") throw err(`It is ${r.state}: there is no draft waiting for a Yes.`, 409);
        if (typeof b.hash !== "string" || b.hash !== r.hash || r.text !== r0?.text) throw err("The draft changed since this page showed it: look at it again, then press Yes.", 409);
        if (problems.length) throw err(`Held: ${problems.join("; ")}. Edit the text first.`, 409);
        Object.assign(r, { state: "approved", approvedBy: actor.name, approvedAt: Date.now(), error: undefined });
        return { said: `Approved: posting to ${r.target === "site" ? r.chatName : `"${r.chatName}"`} within a minute.` };
      });
    }
    case "decline": {
      const reason = typeof b.reason === "string" ? b.reason.trim().slice(0, 500) : "";
      if (!reason) throw err("Say why (it is kept in the register).");
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r) throw err("No such draft.", 404);
        if (r.state !== "drafted" && r.state !== "failed") throw err(`It is ${r.state}: nothing to decline.`, 409);
        Object.assign(r, { state: "declined", declinedBy: actor.name, declinedAt: Date.now(), reason, finishedAt: Date.now() });
        return { said: "Declined: nothing was posted." };
      });
    }
    case "retry": {
      // a post that failed after the Yes: try again (the poster first checks it isn't there already)
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r) throw err("No such run.", 404);
        if (r.state !== "failed" || !r.approvedAt) throw err("Only a post that failed after your Yes can be tried again.", 409);
        Object.assign(r, { state: "approved", error: undefined });
        return { said: "Trying again within a minute." };
      });
    }
  }
  throw err("Unknown action.");
}

/** The forums site streams post in: the Community agent reads them too, so members' replies there are triaged and answered. */
export function siteStreamForums(): string[] {
  return [...new Set(readSync().streams.flatMap((st) => (st.target === "site" ? (st.forums ?? []) : [])))];
}

/** Board items (rule 147's agent items) on the home: drafts waiting, drafts waiting over 2 days, a failed run. */
export function teamsBoardFacts(now = Date.now()) {
  return allFlags(readSync(), now);
}
