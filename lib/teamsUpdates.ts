import { draftHref, updateDraft } from "./draftRules";
import { modelFor } from "./aiModels";
import { isAuthExpired } from "./signInRules";
import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import { mustRead, readStoredSync, replaceFile } from "./safeWrite";
import {
  askSince,
  cleanAsk,
  emailOnlyProblem,
  type TuAsk,
  autoDue,
  draftBell,
  draftNote,
  draftsToTell,
  cleanAuto,
  cleanEmail,
  emailParts,
  pickRecipients,
  sameRecipients,
  stillListed,
  cleanQuiet,
  cleanWatch,
  lastReplies,
  watchAfterDraft,
  watchLine,
  watchOpen,
  watchStep,
  WATCH_CHECK_MS,
  type TuWatch,
  type WatchSeen,
  cleanSchedule,
  cleanStream,
  defaultStreams,
  draftProblems,
  draftPrompt,
  draftText,
  alsoCovered,
  dueSlot,
  slotBeside,
  waitingLike,
  firstLine,
  CUT_OFF,
  redoDue,
  writerFailed,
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
  olderStays,
  watchKept,
  replyFlags,
  repliesTo,
  topicBase,
  topicParts,
  runForPage,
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
import { wholeText } from "./wholeText";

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
  /** rule 198: what a Draft now asked for (a recap of the last days, email only), by stream id */
  askedHow: Record<string, TuAsk>;
  /** questions for members asked on the page: drafted one at a time by the scheduler's pass */
  questions: { id: string; stream: string; gist: string; at: number }[];
  /** the owner's rule: which area's posts go where (CommunityForce → Teams, LSI Media → the MeYouSocial forums) */
  routes: TuRoutes;
  /** "Draft when this session finishes" (rule 192) */
  watches: TuWatch[];
}

function readSync(): Store {
  try {
    const j = readStoredSync(FILE) as Partial<Store>;
    const streams = (Array.isArray(j.streams) ? j.streams : []).map((s) => cleanStream(s)).filter((s): s is TuStream => !!s);
    const questions = (Array.isArray(j.questions) ? j.questions : []).filter((q) => q && typeof q.id === "string" && typeof q.stream === "string" && typeof q.gist === "string");
    const watches = (Array.isArray(j.watches) ? j.watches : []).map(cleanWatch).filter((w): w is TuWatch => !!w);
    const askedHow: Record<string, TuAsk> = {};
    for (const [k, v] of Object.entries(j.askedHow && typeof j.askedHow === "object" ? j.askedHow : {})) {
      const a = cleanAsk(v);
      if (a.days || a.via) askedHow[k] = a;
    }
    return { streams, runs: Array.isArray(j.runs) ? (j.runs as TuRun[]) : [], asked: Array.isArray(j.asked) ? j.asked.filter((x): x is string => typeof x === "string") : [], askedHow, questions, routes: j.routes ? cleanRoutes(j.routes) : { ...DEFAULT_ROUTES }, watches };
  } catch {
    return { streams: defaultStreams(), runs: [], asked: [], askedHow: {}, questions: [], routes: { ...DEFAULT_ROUTES }, watches: [] };
  }
}

let chain: Promise<unknown> = Promise.resolve();
/** Read, change, write: fresh each time (the route and the scheduler are separate module instances, rule 1). */
function update<T>(fn: (s: Store) => T): Promise<T> {
  const run = chain.then(async () => {
    const s = readSync();
    mustRead(FILE);
    const out = fn(s);
    s.runs = s.runs.sort((a, b) => b.ranAt - a.ranAt).slice(0, KEEP_RUNS);
    await fsp.mkdir(DATA, { recursive: true });
    await replaceFile(FILE, JSON.stringify(s, null, 1));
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
  return (await ghToken(account)) ?? undefined;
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

async function notify(title: string, body: string, url = "/teams-updates"): Promise<void> {
  await import("./push").then((m) => m.sendPush({ title, body, tag: "teams-updates", url })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram(`📣 ${title}: ${body}`, { pushed: true })).catch(() => {});
}
/** Drafts that wait for the Yes: the tap opens the one whole (rule 247), or several one after another (rule 262). */
async function tellReady(runs: TuRun[]): Promise<void> {
  const { title, body } = draftNote(runs);
  const { roundHref } = await import("./inboxRules");
  await notify(title, body, runs.length === 1 ? draftHref(`update:${runs[0].id}`) : roundHref(runs.map((r) => `agent:teams:draft:${r.id}`)));
}
/** Rule 290: what was written by itself is told together, now and then, and not at night. */
async function tellWritten(now: number): Promise<void> {
  const runs = readSync().runs;
  if (!runs.some((r) => r.state === "drafted" && r.untold !== undefined)) return;
  const [{ effectiveNetSettings }, { readTalosSettings }, { inWindow }] = await Promise.all([import("./netSettings"), import("./talosNotify"), import("./inboxRules")]);
  const { quietFrom, quietTo } = await readTalosSettings();
  const d = new Date(now);
  const quiet = inWindow(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`, quietFrom, quietTo);
  const due = draftsToTell(runs, now, effectiveNetSettings().alertsDrafts * 60_000, quiet);
  if (!due.length) return;
  // marked first, and only what still waits at this moment is told
  const told = await update((s) => {
    const mine = s.runs.filter((r) => r.state === "drafted" && r.untold !== undefined && due.some((x) => x.id === r.id));
    for (const r of mine) {
      delete r.untold;
      r.toldAt = now;
    }
    return due.flatMap((x) => mine.filter((r) => r.id === x.id).map((r) => ({ ...r })));
  });
  if (told.length) await tellReady(told);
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

/** A question for members, drafted from the owner's gist (the site only). */
async function draftQuestion(run: TuRun, st: TuStream): Promise<TuRun | null> {
  const help: ReturnType<typeof pickHelp> = [];
  for (const src of st.sources.filter((x) => x.kind === "help" && x.path)) {
    const text = await rawFile(src.repo, src.branch, src.path!, await ghFor(src.repo));
    if (text) help.push(...pickHelp(helpSections(text, src.path!), run.gist ?? "", 12_000));
  }
  const { claudeNoTools, extractJson } = await import("./githubReport");
  const { redactSecrets } = await import("./sessionDigest");
  const wishes = (await import("./draftRewrite")).wishesFor(`question:${st.id}`);
  let problems: string[] | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await claudeNoTools(questionPrompt({ app: st.app, forums: st.forums ?? [], gist: run.gist ?? "", help, avoid: st.avoid, wishes }, problems), modelFor("updates"));
    if (r.error) return patchRun(run.id, { state: "failed", error: writerFailed(r.error, isAuthExpired(r.error)), finishedAt: Date.now() });
    const q = parseQuestion(extractJson(r.text));
    if (!q) return patchRun(run.id, { state: "failed", error: "The writer's answer wasn't a question post. Try again, or say more in the gist.", finishedAt: Date.now() });
    const text = redactSecrets(questionText(q));
    problems = await problemsOf(text, st);
    if (!problems.length || attempt === 1) {
      const done = await patchRun(run.id, { state: "drafted", text, hash: textHash(text), problems: problems.length ? problems : undefined, finishedAt: Date.now() });
      if (done) await tellReady([done]);
      return done;
    }
  }
  return null;
}

async function draftRun(streamId: string, by: TuRun["by"], slot?: number, gist?: string, session?: { title: string; text: string }, ask: TuAsk = {}, replaces?: TuRun): Promise<TuRun | null> {
  const now = Date.now();
  const st = readSync().streams.find((s) => s.id === streamId);
  if (!st) return null;
  const email = !gist && ask.via === "email";
  const since = gist ? sinceOf(st, now) : askSince(st, now, ask);
  // an email-only update posts nowhere, so the owner's rule for where each area's posts go doesn't apply (rule 198)
  const blocked = email ? emailOnlyProblem(st) : await routeCheck(st, readSync().routes);
  const run: TuRun = { id: `tu-${now.toString(36)}-${crypto.randomBytes(2).toString("hex")}`, stream: st.id, streamName: st.name, chatName: st.chatName, target: st.target, kind: gist ? "question" : "update", ...(gist ? { gist } : {}), ...(email ? { via: "email" as const } : {}), ...(!gist && ask.days ? { recap: ask.days } : {}), by, ...(session ? { afterSession: session.title } : {}), ...(pickRecipients(st.email).length ? { emailTo: pickRecipients(st.email) } : {}), scheduledFor: slot, ranAt: now, since, until: now, state: "drafting", commits: [] };
  await update((s) => {
    s.runs.unshift(run);
    if (slot) {
      const x = s.streams.find((y) => y.id === st.id);
      if (x) x.lastSlot = slot;
    }
  });
  try {
    if (blocked) return await patchRun(run.id, { state: "failed", error: email ? `Not drafted: ${blocked}.` : `Not drafted: ${blocked}. Change the stream's area or where it posts.`, finishedAt: Date.now() });
    if (gist) return await draftQuestion(run, st);
    if (!st.sources.length) return await patchRun(run.id, { state: "nothing", why: "This stream reads no repository: it is for questions only.", finishedAt: Date.now() });
    const { facts, notes } = await gather(st, since, now);
    if (session?.text) facts.session = session;
    facts.wishes = (await import("./draftRewrite")).wishesFor(`update:${st.id}`);
    const commits = facts.commits.map((c) => ({ sha: c.sha, title: c.title, date: c.date }));
    const docs = facts.docs.map((d) => d.label);
    if (!facts.commits.length) return await patchRun(run.id, { state: "nothing", commits, docs, why: `Nothing went live since ${new Date(since).toLocaleString()}.${notes.length ? ` (${notes.join("; ")})` : ""}`, finishedAt: Date.now() });
    const { claudeNoTools, extractJson } = await import("./githubReport");
    const { redactSecrets } = await import("./sessionDigest");
    let problems: string[] | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await claudeNoTools(draftPrompt(facts, problems), modelFor("updates"));
      if (r.error) return await patchRun(run.id, { state: "failed", commits, docs, error: writerFailed(r.error, isAuthExpired(r.error)), finishedAt: Date.now() });
      const p = parseDraft(extractJson(r.text), facts.commits.map((c) => c.sha), docs);
      if (p.nothing) return await patchRun(run.id, { state: "nothing", commits, docs, why: p.nothing, dropped: p.dropped.length ? p.dropped : undefined, finishedAt: Date.now() });
      const text = redactSecrets(draftText(p.draft!));
      problems = await problemsOf(text, email ? { avoid: st.avoid, target: "teams" } : st);
      if (!problems.length || attempt === 1) {
        const { ring, toldAt, untold } = draftBell(by, replaces, problems.length > 0, Date.now());
        const done = await patchRun(run.id, { state: "drafted", toldAt, untold, commits, docs, text, hash: textHash(text), problems: problems.length ? problems : undefined, dropped: p.dropped.length ? p.dropped : undefined, finishedAt: Date.now() });
        if (done && ring === "now") await tellReady([done]);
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
  if (run.via === "email") return emailOnly(run, st);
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
    await emailRun(id);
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
  else await emailRun(run.id);
}

/**
 * Rule 193: after the post, email it from the owner's mailbox to the people ticked on the draft (the Yes covered them:
 * `approve` checks the ticks it was shown). One email per person, so nobody sees the others' addresses; a person
 * already sent to is never sent again (Send the emails again tries only the failures), and nobody who was taken off the
 * stream's list since (rule 391). Says how many went and how many are off the list.
 */
async function emailRun(id: string): Promise<{ sent: number; off: number }> {
  const s = readSync();
  const run = s.runs.find((r) => r.id === id);
  const st = run && s.streams.find((x) => x.id === run.stream);
  // a post's emails go once it has landed; an email-only update's (rule 198) while it is being sent
  if (!run || !run.text || !(run.state === "posted" || (run.via === "email" && run.state === "posting")) || !run.emailTo?.length) return { sent: 0, off: 0 };
  const sent = new Set((run.emailed ?? []).filter((e) => e.ok).map((e) => e.to));
  const left = run.emailTo.filter((a) => !sent.has(a));
  const todo = stillListed(st?.email, left);
  const off = left.length - todo.length;
  if (!left.length) return { sent: 0, off };
  const { sendAsOwner } = await import("./mailAgent");
  const { subject, body } = emailParts(run.text);
  const html = textToHtml(run.text);
  const results: { to: string; ok: boolean; error?: string; at: number }[] = [];
  for (const to of todo) {
    try {
      await sendAsOwner({ to, subject, text: body, html, account: st?.email?.account });
      results.push({ to, ok: true, at: Date.now() });
    } catch (e) {
      results.push({ to, ok: false, error: (e as Error).message.slice(0, 200), at: Date.now() });
    }
  }
  await update((x) => {
    const y = x.runs.find((z) => z.id === id);
    if (y) y.emailed = [...(y.emailed ?? []).filter((e) => !left.includes(e.to)), ...results];
  });
  const bad = results.filter((r) => !r.ok);
  if (bad.length) await notify(`Update email not sent: ${run.streamName}`, `${bad.length} of ${results.length}: ${bad[0].error}`);
  return { sent: results.length - bad.length, off };
}

const OFF_LIST = "whoever it was meant for isn't on this stream's email list any more";

/**
 * Rule 198: an email-only update. The Yes covered the text and the ticked people; nothing is posted to Teams or the site.
 * Sent when at least one email went (the rest: Send the emails again); none = failed, and Try again sends only to those
 * not yet sent. It moves the stream's email coverage, never its post coverage: the chat hasn't seen it.
 */
async function emailOnly(run: TuRun, st: TuStream): Promise<void> {
  const { off } = await emailRun(run.id);
  const after = readSync().runs.find((r) => r.id === run.id);
  const ok = (after?.emailed ?? []).filter((e) => e.ok && (after?.emailTo ?? []).includes(e.to));
  const now = Date.now();
  if (!ok.length) {
    const bad = (after?.emailed ?? []).find((e) => !e.ok);
    await patchRun(run.id, { state: "failed", route: "email", error: `Not emailed: ${bad?.error ?? (off ? OFF_LIST : "no mailbox of yours could send it")}`.slice(0, 400), finishedAt: now });
    return;
  }
  await update((x) => {
    const y = x.runs.find((z) => z.id === run.id);
    if (y) Object.assign(y, { state: "posted", postedAt: now, route: "email", finishedAt: now, error: undefined });
    const z = x.streams.find((w) => w.id === st.id);
    if (z) {
      z.lastEmailAt = now;
      z.emailCoveredTo = Math.max(z.emailCoveredTo ?? 0, run.until ?? run.ranAt);
    }
  });
}

/** Rule 193: the newest commit on a stream's branches since its last post (null: none, or GitHub didn't answer). */
async function newestCommit(st: TuStream, since: number): Promise<number | null> {
  let newest: number | null = null;
  const { rest } = await import("./github");
  for (const src of st.sources.filter((x) => x.kind === "commits")) {
    const token = await ghFor(src.repo);
    const got = await rest<GhCommit[]>(`/repos/${src.repo}/commits?sha=${encodeURIComponent(src.branch)}&since=${new Date(since).toISOString()}&per_page=1`, token).catch(() => null);
    const c = got?.[0];
    const date = c ? Date.parse(c.commit.committer?.date ?? c.commit.author?.date ?? "") : NaN;
    if (date > since && (!newest || date > newest)) newest = date;
  }
  return newest;
}

const AUTO_CHECK_MS = 10 * 60_000;

/**
 * Rule 255: what one update was made from, for changing it in words: the commits of its period read again (with what
 * their messages say), the write-up and the app's help text; and the checks its new words must pass.
 */
export async function rewriteFacts(id: string): Promise<{ what: string; facts: string; avoid: string[]; open: boolean; problems: (text: string) => Promise<string[]> }> {
  const s = readSync();
  const run = s.runs.find((r) => r.id === id);
  const st = run && s.streams.find((x) => x.id === run.stream);
  const avoid = st?.avoid ?? [];
  const site = run?.target === "site";
  const email = run?.via === "email";
  const lines: string[] = [];
  if (run?.gist) lines.push(`What the owner asked to have put to members: ${run.gist}`);
  if (run && st && !run.gist) {
    // GitHub not answering is no reason to refuse "shorter": the titles are in the register
    const got = await Promise.race([gather(st, run.since, run.until ?? run.ranAt).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 60_000))]);
    const commits: TuFacts["commits"] = got?.facts.commits.length ? got.facts.commits : run.commits;
    lines.push("Commits that went live:", ...commits.map((c) => `- ${c.title}${c.body ? `\n  ${c.body.replace(/\s+/g, " ").slice(0, 600)}` : ""}`));
    for (const d of got?.facts.docs ?? []) lines.push(`\nFrom ${d.label}:\n${d.text.slice(0, 12_000)}`);
    if (got?.facts.help.length) lines.push(`\nThe app's own help text (button and page names exactly as here):\n${got.facts.help.map((h) => `## ${h.title}\n${h.text}`).join("\n\n").slice(0, 15_000)}`);
  }
  return {
    what: run?.kind === "question" ? "a question for members, posted by the site's AI team as a topic in a community forum" : email ? "an update on what went live in an app, sent by email" : site ? "an update on what went live in an app, posted by the site's AI team in a community forum" : "an update on what went live in an app, posted in a Teams chat",
    facts: lines.join("\n"),
    avoid,
    open: site && !email,
    problems: (text) => problemsOf(text, { avoid, target: email ? "teams" : (run?.target ?? "teams") }),
  };
}

/**
 * A newer draft was written in place of one that waits: one of the two steps back. The newer one stands for the older,
 * which nobody said Yes to, unless the owner answered or changed the older one meanwhile (rule 255). True = the older stays.
 */
const settleTwo = (olderId: string, newerId: string, newerAt: number, reason: string): Promise<boolean> =>
  update((x) => {
    const older = x.runs.find((r) => r.id === olderId);
    const newer = x.runs.find((r) => r.id === newerId);
    const stays = !!older && olderStays(older);
    const out = stays ? newer : older;
    if (stays && older.state === "drafted") older.newerAt = newerAt;
    if (out?.state === "drafted") Object.assign(out, { state: "declined", declinedBy: "Daedalus", declinedAt: Date.now(), reason: stays ? "The draft before it was answered or changed while this one was being written." : reason, finishedAt: Date.now() });
    return stays;
  });

/** Rule 193: one stream whose new work has landed and gone quiet drafts by itself (one per pass). */
async function autoTick(s: Store, now: number): Promise<boolean> {
  const seen = (G.__mcTuAutoSeen ??= {});
  for (const st of s.streams) {
    if (!st.auto?.on || st.sources.length === 0 || now - (seen[st.id] ?? 0) < AUTO_CHECK_MS) continue;
    seen[st.id] = now;
    const newest = await newestCommit(st, sinceOf(st, now));
    const runs = s.runs.filter((r) => r.stream === st.id);
    const act = autoDue(st, newest, runs, now);
    if (act === "none") continue;
    const waiting = runs.find((r) => r.state === "drafted" && r.kind !== "question" && r.via !== "email");
    // rule 255: the owner's own words stay; the draft says that newer work is out there
    if (act === "keep") {
      if (waiting && !waiting.newerAt) await patchRun(waiting.id, { newerAt: newest! });
      continue;
    }
    const old = act === "replace" ? waiting : undefined;
    if (old && (await import("./draftRewrite")).isRewriting(`update:${old.id}`)) continue;
    const made = await draftRun(st.id, "work", undefined, undefined, undefined, {}, old);
    if (old && made?.state === "drafted") await settleTwo(old.id, made.id, newest!, "Replaced by a newer draft: more work landed.");
    return true;
  }
  return false;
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
    return readStoredSync(RFILE) as Record<string, Replies>;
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
  await replaceFile(RFILE, JSON.stringify(all)).catch(() => {});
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
  const r = await claudeNoTools(answersPrompt({ title: t.title, text: t.body }, rep.list), modelFor("updates"));
  await patchRun(id, { answersAsked: undefined, answers: { at: Date.now(), count: rep.list.length, text: r.error ? `Couldn't sum them up: ${r.error.slice(0, 200)}` : redactSecrets(r.text.trim()).slice(0, 4000) }, seenReplies: rep.list.length });
}

// ─── the scheduler's pass ───

const G = globalThis as { __mcTuBusy?: boolean; __mcTuAutoSeen?: Record<string, number> };

/** Every minute in the scheduler's instance, on the agents' home only: posts what was approved, then drafts. */
// ─── Draft when a session finishes (rule 192) ───

/** The session as the live list of its network shows it: this network's own, or a managed one's through the web front. */
async function seeSession(w: TuWatch): Promise<WatchSeen | null | { error: string }> {
  try {
    let live: { key: string; status: string; lastActivity?: number }[];
    if (w.env) {
      // only the scheduler's instance holds the web front connection, and only it runs this (rule 1)
      const { envFetch } = await import("./webFront");
      const r = await envFetch(w.env, "/api/hub/live", 60_000);
      if (r.status !== 200) return { error: `its network answered ${r.status}` };
      live = ((r.json as { live?: unknown[] })?.live ?? []) as typeof live;
    } else {
      live = (await (await import("./fleetLive")).fleetLive()).live;
    }
    const x = live.find((l) => l && l.key === w.key);
    return x ? { status: String(x.status), lastActivity: typeof x.lastActivity === "number" ? x.lastActivity : undefined } : null;
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** The session's closing words: the replies after the owner's last message, from its conversation (secrets redacted there). */
async function sessionWords(w: TuWatch): Promise<string> {
  const q = `/api/hub/conversation?key=${encodeURIComponent(w.key)}`;
  try {
    let md: unknown;
    if (w.env) {
      const { envFetch } = await import("./webFront");
      const r = await envFetch(w.env, q, 90_000);
      md = r.status === 200 ? (r.json as { markdown?: unknown })?.markdown : null;
    } else {
      const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}${q}`, { signal: AbortSignal.timeout(60_000) });
      md = r.ok ? ((await r.json()) as { markdown?: unknown }).markdown : null;
    }
    if (typeof md !== "string") return "";
    const { redactSecrets } = await import("./sessionDigest");
    return redactSecrets(lastReplies(md));
  } catch {
    return ""; // the commits and help text still make a draft
  }
}

const patchWatch = (id: string, next: TuWatch) =>
  update((s) => {
    const i = s.watches.findIndex((x) => x.id === id);
    if (i >= 0 && watchOpen(s.watches[i])) s.watches[i] = next; // a Stop pressed meanwhile wins
  });

/** A waiting draft may be written again only while its words are still the writer's (rule 255). */
const unedited = (r: TuRun | undefined): TuRun | undefined => (r && !r.edited ? r : undefined);

/** One check of one watch; true when it drafted (one model call per pass). */
async function watchTick(w: TuWatch, now: number): Promise<boolean> {
  const s = readSync();
  const st = s.streams.find((x) => x.id === w.stream);
  if (!st) {
    await patchWatch(w.id, { ...w, state: "cancelled", endedAt: now, why: "Its stream was removed." });
    return false;
  }
  const seen = await seeSession(w);
  const run = w.runId ? s.runs.find((r) => r.id === w.runId) : undefined;
  const { w: next, act } = watchStep(w, seen, run, now);
  if (act === "keep") {
    await patchWatch(w.id, next);
    if (!run!.newerAt) await patchRun(run!.id, { newerAt: next.lastActivity ?? now });
    return false;
  }
  if (act === "replace" && (await import("./draftRewrite")).isRewriting(`update:${w.runId}`)) return false; // looked at again in a minute
  if (act === "none" || s.runs.some((r) => r.stream === st.id && r.state === "drafting")) {
    await patchWatch(w.id, next);
    return false;
  }
  // rule 269: the first draft after the session takes the place of one that already waits for the same post
  const before = act === "replace" ? undefined : unedited(waitingLike(s.runs, st.id));
  if (before && (await import("./draftRewrite")).isRewriting(`update:${before.id}`)) return false; // looked at again in a minute
  await patchWatch(w.id, { ...next, note: "Drafting now." });
  const text = await sessionWords(w);
  const made = await draftRun(st.id, "session", undefined, undefined, { title: w.title || "the coding session", text }, {}, before);
  if (before && made?.state === "drafted") await settleTwo(before.id, made.id, now, `Replaced by a newer draft: the session "${(w.title || "you picked").slice(0, 80)}" finished.`);
  if (act === "replace" && made?.state === "drafted" && w.runId) {
    if (await settleTwo(w.runId, made.id, next.lastActivity ?? now, "Replaced by a newer draft: the session did more work.")) {
      await patchWatch(w.id, watchKept(next, Date.now()));
      return true;
    }
  }
  await patchWatch(w.id, watchAfterDraft({ ...next, note: undefined }, made, Date.now()));
  return true;
}

/** Rule 261: a draft that Claude's sign-in or a restart stopped, made again as it was asked for. */
async function redo(r: TuRun): Promise<void> {
  const made = await draftRun(r.stream, r.by, undefined, r.kind === "question" ? r.gist : undefined, r.afterSession ? { title: r.afterSession, text: "" } : undefined, { ...(r.recap ? { days: r.recap } : {}), ...(r.via ? { via: r.via } : {}) });
  if (!made) return;
  await patchRun(made.id, { redos: (r.redos ?? 0) + 1 });
  // the watched session whose draft it was goes on with this one, so its next work replaces it
  const w = r.by === "session" && made.state === "drafted" ? readSync().watches.find((x) => watchOpen(x) && x.stream === r.stream && !x.runId) : undefined;
  if (w) await patchWatch(w.id, watchAfterDraft({ ...w, note: undefined }, made, Date.now()));
}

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
      if (r.state === "drafting") await patchRun(r.id, { state: "failed", error: CUT_OFF, finishedAt: now });
      if (r.state === "posting") await patchRun(r.id, (r.tries ?? 0) >= 3 ? { state: "failed", error: "Posting was cut off three times (Daedalus restarted): look in the chat, then Try again.", finishedAt: now } : { state: "approved" });
    }
    // rule 290: what was written by itself rings together
    await tellWritten(now).catch((e) => console.warn("[teams-updates] tell", (e as Error).message));
    // 1. the owner's Yes: post (not held by the fleet pause: it was just asked for)
    const approved = readSync().runs.filter((r) => r.state === "approved").sort((a, b) => (a.approvedAt ?? 0) - (b.approvedAt ?? 0))[0];
    if (approved) return void (await postRun(approved.id));
    // 2. Draft now, and questions asked on the page
    const asked = s.asked[0];
    if (asked) {
      const how = s.askedHow[asked] ?? {};
      await update((x) => {
        x.asked = x.asked.filter((a) => a !== asked);
        delete x.askedHow[asked];
      });
      if (s.runs.some((r) => r.stream === asked && r.state === "drafting")) return;
      // rule 269: asked for again, the one that waits is written again, so two never wait about the same changes
      const old = unedited(waitingLike(s.runs, asked, how));
      const before = old && !(await import("./draftRewrite")).isRewriting(`update:${old.id}`) ? old : undefined;
      const made = await draftRun(asked, "you", undefined, undefined, undefined, how, before);
      if (before && made?.state === "drafted") await settleTwo(before.id, made.id, now, "Replaced: you asked for a new draft.");
      return;
    }
    const q = s.questions[0];
    if (q) {
      await update((x) => void (x.questions = x.questions.filter((y) => y.id !== q.id)));
      return void (await draftRun(q.stream, "you", undefined, q.gist));
    }
    // rule 261: while Claude can't write here or anywhere on the same sign-in, what comes by itself waits: a schedule's
    // slot, a watched session or new work would only be used up by a draft that fails
    const { isPaused } = await import("./fleetPause");
    if (await import("./standIn").then((m) => m.claudeOut())) return void (await readTopicReplies(now).catch(() => {}));
    const left = readSync();
    const lost = redoDue(left.runs, left.streams, now, isAuthExpired);
    if (lost && (lost.by === "you" || !isPaused())) return void (await redo(lost));
    // 2b. "Draft when this session finishes": the owner armed it, so the fleet pause doesn't hold it (like Draft now)
    const w = s.watches.filter((x) => watchOpen(x) && now - (x.checkedAt ?? 0) >= WATCH_CHECK_MS).sort((a, b) => (a.checkedAt ?? 0) - (b.checkedAt ?? 0))[0];
    if (w && (await watchTick(w, now))) return;
    // 3. answers the owner asked to have summed up, and members' replies (public feeds)
    const sum = s.runs.find((r) => r.answersAsked);
    if (sum) return void (await summarizeAnswers(sum.id));
    await readTopicReplies(now).catch(() => {});
    // 4. the schedules (held by the fleet pause, rule 32)
    if (isPaused()) return;
    for (const st of s.streams) {
      const slot = dueSlot(st, now);
      if (!slot) continue;
      // rule 269: a draft for the same post may already wait
      const waits = waitingLike(s.runs, st.id);
      const act = slotBeside(waits, waits ? await newestCommit(st, sinceOf(st, now)) : null);
      if (act === "same" || act === "keep") {
        await update((x) => {
          const y = x.streams.find((z) => z.id === st.id);
          if (y) y.lastSlot = slot;
          const r = act === "keep" ? x.runs.find((z) => z.id === waits!.id) : undefined;
          if (r && !r.newerAt) r.newerAt = now;
        });
        continue;
      }
      if (waits && (await import("./draftRewrite")).isRewriting(`update:${waits.id}`)) continue; // looked at again in a minute
      const made = await draftRun(st.id, "schedule", slot, undefined, undefined, {}, waits);
      if (waits && made?.state === "drafted") await settleTwo(waits.id, made.id, now, "Replaced by the scheduled draft: more work landed.");
      return;
    }
    // 5. ongoing updates: new work that has landed and gone quiet (rule 193)
    await autoTick(s, now);
  } finally {
    G.__mcTuBusy = false;
  }
}

// ─── the page ───

const withReplies = (runs: TuRun[], rep: Record<string, Replies>) => runs.map((r) => ({ ...r, replyCount: rep[r.id]?.count ?? 0 }));
const allFlags = (s: Store, now: number) => [...flagsFrom(s.runs, now), ...replyFlags(withReplies(s.runs, readReplies()), now)];

export async function teamsUpdatesView(now = Date.now(), forPage = false) {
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
      // who would get it if the Yes came now: nobody who was taken off the stream's list since (rule 391)
      ...(r.state === "drafted" && r.emailTo ? { emailTo: stillListed(s.streams.find((x) => x.id === r.stream)?.email, r.emailTo) } : {}),
      html: r.text && (r.state === "drafted" || r.state === "approved" || r.state === "posting" || r.state === "posted" || r.state === "failed") ? textToHtml(r.text) : undefined,
      replyCount: rep[r.id]?.count ?? 0,
      replies: rep[r.id]?.list.slice(-30).reverse(),
    })).map((r) => (forPage ? runForPage(r) : r)),
    flags: allFlags(s, now),
    asked: s.asked,
    askedHow: s.askedHow,
    questions: s.questions,
    watches: s.watches.slice(0, 30).map((w) => ({ ...w, line: watchLine(w, now) })),
    // the networks a watched session may be on (the page's picker): names stay on this machine
    networks: [{ id: "home", name: "This network" }, ...(await import("./environments")).readEnvConfig().envs.map((e) => ({ id: e.id, name: e.name }))],
    // the owner's mailboxes that can send a post by email (rule 193)
    ...(await import("./mailSend").then((m) => m.senders()).then((x) => (x ? { mailboxes: x.list, usualSender: x.usual } : {}))),
  };
}

/** The register in a few lines, for the agents' card and Ask. */
export function teamsUpdatesSummary(now = Date.now()): string {
  const s = readSync();
  const on = s.streams.filter((x) => x.enabled);
  const flags = allFlags(s, now);
  const watching = s.watches.filter(watchOpen);
  return `${on.length ? `${on.map((x) => x.name).join(", ")} on` : "No stream switched on"}${watching.length ? ` · ${watching.map((w) => watchLine(w, now)).join(" ")}` : ""}${flags.length ? ` · ${flags.length} waiting on you` : ""}${s.runs[0] ? ` · last run ${s.runs[0].streamName}: ${s.runs[0].state}` : ""}`;
}

export async function teamsUpdatesPost(b: Record<string, unknown>, actor: { name: string; role: string }): Promise<unknown> {
  if (actor.role !== "owner") throw err("Updates are the owner's alone.", 403);
  const id = typeof b.id === "string" ? b.id.slice(0, 60) : "";
  switch (b.action) {
    case "draft": {
      // Draft now; rule 198: { days: 7 | 14 | 30 } a recap of those days, { via: "email" } an email-only update
      const sid = String(b.stream ?? "");
      const s = readSync();
      const st = s.streams.find((x) => x.id === sid);
      if (!st) throw err("No such stream.", 404);
      if (s.runs.some((r) => r.stream === sid && r.state === "drafting")) throw err("A draft for it is being written already.", 409);
      if (!st.sources.length) throw err("This stream reads no repository: it is for questions only.", 409);
      const ask = cleanAsk(b);
      if (ask.via === "email") {
        const problem = emailOnlyProblem(st);
        if (problem) throw err(`${problem}.`, 409);
      }
      await update((x) => {
        if (!x.asked.includes(sid)) x.asked.push(sid);
        if (ask.days || ask.via) x.askedHow[sid] = ask;
        else delete x.askedHow[sid];
      });
      const covers = ask.days ? `the last ${ask.days} days` : ask.via === "email" ? "what went live since the last update" : "what went live since the last post";
      return { said: `Drafting within a minute (${covers}${ask.via === "email" ? ", by email only" : ""}): a minute or two to write. Nothing is ${ask.via === "email" ? "sent" : "posted"} until your Yes.` };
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
    case "watch": {
      // "Draft when this session finishes" (rule 192): a session key, the network it is on, how long it must be quiet
      const sid = String(b.stream ?? "");
      const key = typeof b.key === "string" ? b.key.trim() : "";
      const env = typeof b.env === "string" && b.env && b.env !== "home" ? b.env.trim() : "";
      const st = readSync().streams.find((x) => x.id === sid);
      if (!st) throw err("No such stream.", 404);
      if (env) {
        const { readEnvConfig } = await import("./environments");
        if (!readEnvConfig().envs.some((e) => e.id === env)) throw err("Pick one of your networks.");
      }
      const w = cleanWatch({ id: `w-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`, stream: sid, key, env, machine: b.machine, title: b.title, quietMin: cleanQuiet(b.quietMin), armedAt: Date.now(), by: actor.name, state: "watching", worked: true });
      if (!w) throw err("Pick the session to watch (its key looks like claude:<id>).");
      return update((s) => {
        // one watch per stream: a new one stands for the old
        for (const o of s.watches) if (o.stream === sid && watchOpen(o)) Object.assign(o, { state: "cancelled", endedAt: Date.now(), why: "Replaced by a newer watch." });
        s.watches = [w, ...s.watches].slice(0, 60);
        return { said: `Watching ${w.title ? `\u201c${w.title}\u201d` : "the session"}: once it has been quiet for ${w.quietMin} minutes, ${st.name}'s update is drafted for your Yes. Nothing is posted without it.`, watch: w };
      });
    }
    case "unwatch": {
      return update((s) => {
        const w = s.watches.find((x) => x.id === id);
        if (!w) throw err("No such watch.", 404);
        if (!watchOpen(w)) return { said: "It isn't watching any more." };
        Object.assign(w, { state: "cancelled", endedAt: Date.now(), why: "You stopped it." });
        return { said: "Stopped watching. A draft it made stays on the page." };
      });
    }
    case "live": {
      // the page's picker: sessions open on this network or a managed one right now (a read; no state changes)
      const env = typeof b.env === "string" && b.env && b.env !== "home" ? b.env : "";
      type L = { key: string; host?: string; hostLabel?: string; title?: string; project?: string; status?: string; lastActivity?: number };
      let live: L[];
      if (env) {
        const { askPeek } = await import("./environments");
        const r = await askPeek(env, "/api/hub/live");
        if (r.status !== 200) throw err(`That network answered ${r.status}.`, 502);
        live = ((r.json as { live?: unknown[] })?.live ?? []) as L[];
      } else live = (await (await import("./fleetLive")).fleetLive()).live;
      return { sessions: live.filter((l) => l && typeof l.key === "string").slice(0, 60).map((l) => ({ key: l.key, machine: l.hostLabel || l.host || "", title: l.title || "", project: l.project || "", status: l.status || "", lastActivity: l.lastActivity })) };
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
        if (b.auto !== undefined) st.auto = cleanAuto({ ...(st.auto ?? {}), ...(typeof b.auto === "object" && b.auto ? b.auto : {}) });
        if (b.email !== undefined) st.email = cleanEmail(b.email) ?? undefined;
        if (typeof b.lastPostAt === "number" && b.lastPostAt > 0 && b.lastPostAt <= Date.now()) st.lastPostAt = st.coveredTo = b.lastPostAt;
        return { said: "Saved." };
      });
    }
    case "question": {
      // a question for members, from the owner's gist (the site only): drafted by the scheduler's pass, then the same Yes
      const sid = String(b.stream ?? "");
      const gist = wholeText(b.gist, 3000, "what to ask");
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
      const text = wholeText(b.text, 12_000, "an update");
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
      const byEmail = r0?.via === "email";
      const problems = r0?.text ? await problemsOf(r0.text, { avoid: st0?.avoid ?? [], target: byEmail ? "teams" : (r0.target ?? "teams") }) : [];
      // an email-only update posts nowhere: the routing rule is about posts (rule 198)
      const blocked = st0 && !byEmail ? await routeCheck(st0, s0.routes) : null;
      if (blocked) throw err(`Not approved: ${blocked}.`, 409);
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r || !r.text) throw err("No such draft.", 404);
        if (r.state !== "drafted") throw err(`It is ${r.state}: there is no draft waiting for a Yes.`, 409);
        if (typeof b.hash !== "string" || b.hash !== r.hash || r.text !== r0?.text) throw err("The draft changed since this page showed it: look at it again, then press Yes.", 409);
        const to = stillListed(s.streams.find((x) => x.id === r.stream)?.email, r.emailTo);
        if (!sameRecipients(to, b.to ?? [])) throw err("Who gets it by email changed since this page showed it: look at the ticks again, then press Yes.", 409);
        if (problems.length) throw err(`Held: ${problems.join("; ")}. Edit the text first.`, 409);
        if (r.via === "email" && !to.length) throw err("Tick who gets it by email first: an email-only update goes to nobody else.", 409);
        Object.assign(r, { state: "approved", approvedBy: actor.name, approvedAt: Date.now(), error: undefined, emailTo: to.length ? to : undefined });
        // rule 269: another draft with the same changes in it steps back, or they would be posted twice
        const twice = new Set(alsoCovered(r, s.runs));
        for (const x of s.runs) if (twice.has(x.id)) Object.assign(x, { state: "declined", declinedBy: "Daedalus", declinedAt: Date.now(), reason: "Its changes go out with the other draft you said Yes to.", finishedAt: Date.now() });
        if (r.via === "email") return { said: `Approved: emailing it to ${to.length} ${to.length === 1 ? "person" : "people"} within a minute. Nothing is posted.` };
        return { said: `Approved: posting to ${r.target === "site" ? r.chatName : `"${r.chatName}"`} within a minute.${twice.size ? ` ${twice.size === 1 ? "Another draft" : `${twice.size} other drafts`} with the same changes stepped back.` : ""}` };
      });
    }
    case "decline": {
      const reason = typeof b.reason === "string" ? b.reason.trim().slice(0, 500) : "";
      if (!reason) throw err("Say why (it is kept in the register).");
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r) throw err("No such draft.", 404);
        if (r.state !== "drafted" && r.state !== "failed") throw err(`It is ${r.state}: nothing to decline.`, 409);
        // rule 247: "already posted" / "not worth a post" is about the changes, not only this draft: read on from here
        const st = s.streams.find((x) => x.id === r.stream);
        const skip = b.skip === true && r.kind !== "question" && r.commits.length > 0 && !!st;
        Object.assign(r, { state: "declined", declinedBy: actor.name, declinedAt: Date.now(), reason, finishedAt: Date.now(), ...(skip ? { skipped: true } : {}) });
        if (skip) {
          const upTo = r.until ?? r.ranAt;
          if (r.via === "email") st.emailCoveredTo = Math.max(st.emailCoveredTo ?? 0, upTo);
          else st.coveredTo = Math.max(st.coveredTo ?? 0, upTo);
        }
        const n = r.commits.length;
        return { said: skip ? `Declined: nothing was posted, and ${n === 1 ? "this change won't" : `these ${n} changes won't`} be brought up again.` : r.kind === "question" || !n ? "Declined: nothing was posted." : "Declined: nothing was posted. Its changes come along in the next draft." };
      });
    }
    case "email-to": {
      // the ticks on one draft: only people on its stream's list (rule 193)
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r) throw err("No such draft.", 404);
        if (r.state !== "drafted") throw err(`It is ${r.state}: only a draft waiting for your Yes can change who gets it.`, 409);
        const st = s.streams.find((x) => x.id === r.stream);
        r.emailTo = pickRecipients(st?.email, b.to);
        if (r.via === "email") return { said: r.emailTo.length ? `It will be emailed to ${r.emailTo.length} ${r.emailTo.length === 1 ? "person" : "people"} on your Yes.` : "Nobody is ticked: an email-only update needs at least one.", emailTo: r.emailTo };
        return { said: r.emailTo.length ? `It will also be emailed to ${r.emailTo.length} ${r.emailTo.length === 1 ? "person" : "people"} on your Yes.` : "It won't be emailed.", emailTo: r.emailTo };
      });
    }
    case "email-retry": {
      const r = readSync().runs.find((x) => x.id === id);
      if (!r || r.state !== "posted" || !(r.emailed ?? []).some((e) => !e.ok)) throw err("Only a posted update whose email didn't go can be sent again.", 409);
      const { sent, off } = await emailRun(id);
      const after = readSync().runs.find((x) => x.id === id);
      const bad = (after?.emailed ?? []).filter((e) => !e.ok);
      return { said: bad.length ? `Still not sent to ${bad.length}: ${bad[0].error}` : sent || !off ? "Sent." : `Not sent: ${OFF_LIST}.` };
    }
    case "redraft": {
      // rule 261: a draft that wasn't made: asked for again as it was (the same recap, by email only, or question)
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r) throw err("No such run.", 404);
        if (r.state !== "failed" || r.approvedAt) throw err("Only a draft that wasn't made can be drafted again.", 409);
        if (s.runs.some((x) => x.stream === r.stream && x.state === "drafting")) throw err("A draft for it is being written already.", 409);
        if (r.kind === "question") s.questions.push({ id: crypto.randomBytes(4).toString("hex"), stream: r.stream, gist: r.gist ?? "", at: Date.now() });
        else {
          if (!s.asked.includes(r.stream)) s.asked.push(r.stream);
          const how = { ...(r.recap ? { days: r.recap } : {}), ...(r.via ? { via: r.via } : {}) };
          if (how.days || how.via) s.askedHow[r.stream] = how;
          else delete s.askedHow[r.stream];
        }
        return { said: "Drafting within a minute: a minute or two to write. Nothing goes out until your Yes." };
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

/** One draft, whole, for the Inbox's card (rule 247); one that isn't waiting any more says what became of it. */
export function teamsDraft(id: string): import("./drafts").DraftAnswer & { /** rule 391: the mailbox its stream's emails go from */ sender?: string } {
  const s = readSync();
  const r = s.runs.find((x) => x.id === id);
  if (!r) return { gone: "That draft isn't in the register any more.", unknown: true };
  const mail = s.streams.find((x) => x.id === r.stream)?.email;
  if (r.state === "drafted" && r.text) return { draft: updateDraft(r, mail?.people ?? []), ...(mail?.account ? { sender: mail.account } : {}) };
  const on = (t?: number) => (t ? ` on ${new Date(t).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "");
  if (r.state === "declined" && r.declinedBy === "Daedalus") {
    const next = s.runs.find((x) => x.stream === r.stream && x.state === "drafted" && x.via === r.via && x.kind === r.kind);
    return { gone: next && next.ranAt < r.ranAt ? "You changed the draft before it, so that one stays instead of this." : next ? "A newer draft took its place, with the work that landed since." : "Another draft took its place.", ...(next ? { newer: `update:${next.id}` } : {}) };
  }
  if (r.state === "declined") return { gone: `You said No to it${on(r.declinedAt)}${r.reason ? `: ${r.reason}` : ""}.` };
  if (r.state === "posted") return { gone: `It was ${r.via === "email" ? "emailed" : "posted"}${on(r.postedAt)}.` };
  if (r.state === "approved" || r.state === "posting") return { gone: "You said Yes to it: it goes out within a minute." };
  return { gone: r.state === "failed" ? `It couldn't be ${r.approvedAt ? (r.via === "email" ? "emailed" : "posted") : "drafted"}: ${(r.error ?? "").slice(0, 200)}` : "That draft isn't waiting any more." };
}

/** Board items (rule 147's agent items) on the home: drafts waiting, drafts waiting over 2 days, a failed run. */
export function teamsBoardFacts(now = Date.now()) {
  return allFlags(readSync(), now);
}
