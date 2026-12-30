import { modelFor } from "./aiModels";
import { isAuthExpired } from "./signInRules";
import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import {
  DEFAULT_POST_SETTINGS,
  answerPrompt,
  cleanKnowledge,
  plainPost,
  type KnowledgeEntry,
  cleanPostSettings,
  decide,
  fieldOf,
  firstReplyPrompt,
  limitNote,
  followUpPrompt,
  guardPost,
  moveFields,
  moveNote,
  parsePlan,
  planBuildPrompt,
  planCandidates,
  planOutbox,
  planPrompt,
  postIdOf,
  productOf,
  sentToday,
  statusChanged,
  statusText,
  type OutPost,
  type PostKind,
  type PostSettings,
  type ProductPlan,
} from "./communityPostRules";
import { canSend } from "./communityPostRules";
import { CLOSED, addBusinessDays, firstReplyDue, htmlText, threadText, type CommunityItem, type ForumPost, type QueueThread, type Triage } from "./communityRules";
import { mustRead, readStored, renameOver } from "./safeWrite";

/**
 * Rule 169: Daedalus posts on MeYouSocial as the site's AI team account, from the agents' home (Legion7). The account
 * is the owner's: they make it on the site, give it the AI team role there (Community Queue 0.9.0+ → Settings → AI
 * team account), make a WordPress Application Password for it, and type that at the agents' home's OWN screen
 * (Community → Posting as the AI team). It is encrypted at once with Windows DPAPI (data/community-account.json, which
 * no backup, vault, summary or log carries) and decrypted only for the request that posts. Every post passes
 * `guardPost`, then `decide` sends it or keeps it for the owner's yes; every post is logged here and on the Board.
 */

interface Account {
  user: string;
  secret: string;
  setAt: number;
  who?: { login: string; name: string; steward: boolean; cap: number; today: number; at: number };
  whoError?: string;
}

interface Plan extends ProductPlan {
  id: string;
  from: { key: string; link: string; title: string; author: string; forumPost?: number; queue?: number };
  state: "ready" | "making" | "building" | "discarded" | "failed";
  note?: string;
  createdAt: number;
  host?: string;
  jobId?: string;
  folder?: string;
  sessionJob?: string;
  error?: string;
}

interface State {
  settings: PostSettings;
  posts: OutPost[];
  /** thread id → the status Daedalus last saw (status posts are for changes after that) */
  statusSeen: Record<string, string>;
  /** keys looked at and left alone (an answer the pages didn't cover, a follow-up that needed nothing) */
  skipped: Record<string, number>;
  plans: Plan[];
  /** product slug → its public pages' text, read at most once a day */
  docs: Record<string, { at: number; v?: number; pages: { url: string; text: string }[] }>;
}

const DATA = path.join(process.cwd(), "data");
const FILE = path.join(DATA, "community-posts.json");
const ACCOUNT = path.join(DATA, "community-account.json");
const KEEP_POSTS = 400;
const DRAFTS_PER_TICK = 3;
const UA = "Daedalus AI team";

async function readState(): Promise<State> {
  try {
    const s = (await readStored(FILE)) as State;
    return { settings: cleanPostSettings(s.settings ?? {}, DEFAULT_POST_SETTINGS), posts: s.posts ?? [], statusSeen: s.statusSeen ?? {}, skipped: s.skipped ?? {}, plans: s.plans ?? [], docs: s.docs ?? {} };
  } catch {
    return { settings: { ...DEFAULT_POST_SETTINGS, auto: { ...DEFAULT_POST_SETTINGS.auto } }, posts: [], statusSeen: {}, skipped: {}, plans: [], docs: {} };
  }
}
let chain: Promise<unknown> = Promise.resolve();
function change<T>(fn: (s: State) => T | Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const s = await readState();
    mustRead(FILE);
    const out = await fn(s);
    s.posts = s.posts.slice(-KEEP_POSTS);
    await fsp.mkdir(DATA, { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(s));
    await renameOver(tmp, FILE);
    return out;
  });
  chain = run.catch(() => {});
  return run;
}

async function readAccount(): Promise<Account | null> {
  try {
    const a = (await readStored(ACCOUNT)) as Account;
    return a?.user && a?.secret ? a : null;
  } catch {
    return null;
  }
}
async function writeAccount(a: Account | null): Promise<void> {
  if (!a) return void (await fsp.rm(ACCOUNT, { force: true }));
  await fsp.mkdir(DATA, { recursive: true });
  const tmp = `${ACCOUNT}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(a), { mode: 0o600 });
  await renameOver(tmp, ACCOUNT);
}

const err = (message: string, status = 400) => Object.assign(new Error(message), { status });

// ─── the site ───

async function siteBase(): Promise<string> {
  try {
    const s = JSON.parse(await fsp.readFile(path.join(DATA, "community.json"), "utf8")) as { settings?: { site?: string } };
    return (s.settings?.site || "https://www.meyousocial.com").replace(/\/+$/, "");
  } catch {
    return "https://www.meyousocial.com";
  }
}

/** One authenticated call to the site's REST API as the AI team account. The password lives only for this call. */
async function siteCall(method: "GET" | "POST", route: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const a = await readAccount();
  if (!a) throw err("The AI team account isn't set up on this machine yet (Community → Posting as the AI team).", 409);
  const { unprotect } = await import("./dpapi");
  const auth = `Basic ${Buffer.from(`${a.user}:${(await unprotect(a.secret)).replace(/\s+/g, "")}`, "utf8").toString("base64")}`;
  const r = await fetch(`${await siteBase()}/wp-json/mysq/v1${route}`, {
    method,
    headers: { Authorization: auth, "User-Agent": UA, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45_000),
    redirect: "error",
  });
  const text = (await r.text()).slice(0, 200_000);
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { message: text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) };
  }
  return { status: r.status, json };
}

const siteMessage = (r: { status: number; json: Record<string, unknown> }) => {
  const m = typeof r.json.message === "string" ? r.json.message : "";
  if (r.status === 401) return "The site refused the account's Application Password (wrong, revoked, or Application Passwords are switched off by a security plugin).";
  if (r.status === 404 && /rest_no_route/.test(String(r.json.code ?? ""))) return "The site doesn't have the AI team endpoints: update the Community Queue plugin to 0.9.0.";
  return `${m || "The site answered"} (HTTP ${r.status}).`;
};

/** Ask the site who the account is; remembered for the page and for "never answer yourself". */
export async function checkAccount(): Promise<Account["who"] | null> {
  const a = await readAccount();
  if (!a) return null;
  try {
    const r = await siteCall("GET", "/ai/whoami");
    if (r.status !== 200) throw new Error(siteMessage(r));
    const j = r.json;
    a.who = { login: String(j.user_login ?? ""), name: String(j.display_name ?? ""), steward: j.is_steward === true, cap: Number(j.cap ?? 0), today: Number(j.posts_today ?? 0), at: Date.now() };
    a.whoError = undefined;
  } catch (e) {
    a.whoError = (e as Error).message.slice(0, 400);
  }
  await writeAccount(a);
  return a.who ?? null;
}

// ─── the guard's context: everything private this fleet knows the names of ───

async function guardContext() {
  const [{ secretIn }, { clusterStatus }] = await Promise.all([import("./vaultBackupRules"), import("./cluster")]);
  const words = new Set<string>();
  const st = await clusterStatus().catch(() => null);
  for (const n of st?.nodes ?? []) {
    if (n.host) words.add(n.host);
    if (n.label) words.add(n.label);
  }
  try {
    const c = JSON.parse(await fsp.readFile(path.join(DATA, "community.json"), "utf8")) as { settings?: { repos?: Record<string, string> } };
    for (const r of Object.values(c.settings?.repos ?? {})) {
      words.add(r);
      words.add(r.split("/")[0]);
    }
  } catch {}
  for (const r of ["igrant9679/levelup-second-brain", "igrant9679/usip", "sgrant5724/spark", "igrant9679/producer-studio", "igrant9679", "sgrant5724", "AIOSGV75"]) words.add(r);
  return { site: await siteBase(), privateWords: [...words], secretIn };
}

// ─── topics for site updates (lib/teamsUpdates.ts, Community Queue 0.10.0) ───

/** Why a site update can't go on the public forums whoever approves it (a key, an address, a private name), or null. */
export async function sitePrivateProblem(text: string): Promise<string | null> {
  const { privateIn } = await import("./communityPostRules");
  return privateIn(text, await guardContext());
}

/** The AI team account's names on the site (its own posts are never counted as members' replies). */
export async function aiTeamNames(): Promise<string[]> {
  const a = await readAccount();
  return a?.who ? [a.who.name, a.who.login].filter(Boolean) : [];
}

/**
 * Start a topic in one forum as the AI team account (only after the owner's Yes on that exact text). A topic of that
 * title from the account in that forum within 30 days is the same topic: the site answers 409 with its address, which
 * counts as posted (a retry never posts twice).
 */
export async function siteTopic(forum: string, title: string, body: string): Promise<{ id?: number; url?: string; already?: boolean; held?: boolean }> {
  const r = await siteCall("POST", "/ai/forum-topic", { forum, title, body });
  if (r.status === 409 && r.json.code === "mysq_duplicate") return { id: Number(r.json.id ?? 0) || undefined, url: typeof r.json.url === "string" ? r.json.url : undefined, already: true };
  if (r.status === 404 && /rest_no_route/.test(String(r.json.code ?? ""))) throw err("The site can't take topics from the AI team yet: install Community Queue 0.10.0.", 409);
  if (r.status !== 201 && r.status !== 200) throw err(siteMessage(r), r.status >= 400 && r.status < 600 ? r.status : 502);
  return { id: Number(r.json.id ?? 0) || undefined, url: typeof r.json.url === "string" ? r.json.url : undefined, held: r.json.held === true };
}

/** The forums the AI team account may start topics in (Community Queue 0.10.0), or why they can't be listed. */
export async function siteForums(): Promise<{ forums: { id: number; slug: string; title: string; url: string }[]; error?: string }> {
  if (!(await readAccount())) return { forums: [], error: "The AI team account isn't set up (Community → Posting as the AI team)." };
  try {
    const r = await siteCall("GET", "/ai/forums");
    if (r.status === 404 && /rest_no_route/.test(String(r.json.code ?? ""))) return { forums: [], error: "The site has Community Queue 0.9.0 or older: install 0.10.0." };
    if (r.status !== 200) return { forums: [], error: siteMessage(r) };
    const list = Array.isArray(r.json.forums) ? (r.json.forums as Record<string, unknown>[]) : [];
    return { forums: list.map((f) => ({ id: Number(f.id ?? 0), slug: String(f.slug ?? "").slice(0, 60), title: String(f.title ?? "").slice(0, 120), url: String(f.url ?? "").slice(0, 300) })).filter((f) => f.slug) };
  } catch (e) {
    return { forums: [], error: (e as Error).message.slice(0, 300) };
  }
}

// ─── making posts ───

/** Add a post (once per key) through the guard and the policy. Returns the post, or why it was refused. */
async function addPost(p: Omit<OutPost, "id" | "state" | "createdAt">): Promise<OutPost | { error: string }> {
  const ctx = await guardContext();
  const g = guardPost(p.body, p.kind, ctx);
  if (g.error) return { error: g.error };
  return change((s) => {
    const had = s.posts.find((x) => x.key === p.key && x.state !== "discarded" && x.state !== "failed");
    if (had) return had;
    const d = decide({ kind: p.kind, needsYes: g.needsYes }, s.settings, sentToday(s.posts));
    const post: OutPost = { ...p, body: g.body, id: `p-${crypto.randomBytes(5).toString("hex")}`, state: d.state, ...(d.why ? { why: d.why } : {}), createdAt: Date.now() };
    s.posts.push(post);
    return post;
  });
}

/** Send one post that may go (queued, or the owner pressed Post). */
async function send(id: string, ownerYes = false): Promise<OutPost> {
  const s = await readState();
  const p = s.posts.find((x) => x.id === id);
  if (!p) throw err("That post isn't in the list.", 404);
  if (p.state === "sent") return p;
  if (!canSend(p.state)) throw err("It was discarded: it stays unposted.", 409);
  if (!ownerYes && sentToday(s.posts) >= s.settings.dailyCap) throw err(`Today's cap of ${s.settings.dailyCap} posts is reached.`, 429);
  let made: OutPost["made"];
  let failed = "";
  try {
    if (p.kind === "move" && p.move && p.forumPost) {
      const r = await siteCall("POST", "/ai/queue-from-forum", { post_id: p.forumPost, ...p.move });
      if (r.status === 409 && r.json.code === "mysq_open_limit") {
        // The member already has the most problems waiting for a decision: the post stays in the forum, and they are told why.
        const base = await siteBase();
        const form = typeof r.json.post_url === "string" && r.json.post_url.startsWith(`${base}/`) ? r.json.post_url : undefined;
        const r2 = await siteCall("POST", "/ai/forum-reply", { post_id: p.forumPost, body: plainPost(limitNote(Number(r.json.waiting ?? 0), Number(r.json.limit ?? 0), form)) });
        if (r2.status !== 201 && r2.status !== 200) throw new Error(`Not moved: ${siteMessage(r)} The note to the member didn't post either: ${siteMessage(r2)}`);
        made = { id: Number(r2.json.id ?? 0), url: typeof r2.json.url === "string" ? r2.json.url : undefined };
        failed = "Not moved into the queue: the member already has the most problems waiting for a decision there, so the AI team told them in the forum instead.";
      } else {
        if (r.status === 409 && typeof r.json.url === "string") made = { id: Number(r.json.id ?? 0), url: r.json.url };
        else if (r.status !== 201 && r.status !== 200) throw new Error(siteMessage(r));
        else made = { id: Number(r.json.id ?? 0), url: typeof r.json.url === "string" ? r.json.url : undefined };
        // then tell the member, in their own topic
        const note = moveNote(made.url ?? "", p.move.type);
        const r2 = await siteCall("POST", "/ai/forum-reply", { post_id: p.forumPost, body: plainPost(note) });
        if (r2.status !== 201 && r2.status !== 200) failed = `Moved into the queue, but the note in the forum didn't post: ${siteMessage(r2)}`;
      }
    } else if (p.queue) {
      const r = await siteCall("POST", `/threads/${p.queue}/replies`, { body: plainPost(p.body) });
      if (r.status !== 201 && r.status !== 200) throw new Error(siteMessage(r));
      made = { id: Number(r.json.id ?? 0), url: typeof r.json.url === "string" ? r.json.url : undefined };
    } else if (p.forumPost) {
      const r = await siteCall("POST", "/ai/forum-reply", { post_id: p.forumPost, body: plainPost(p.body) });
      if (r.status !== 201 && r.status !== 200) throw new Error(siteMessage(r));
      made = { id: Number(r.json.id ?? 0), url: typeof r.json.url === "string" ? r.json.url : undefined };
    } else throw new Error("The post has nowhere to go.");
  } catch (e) {
    failed = (e as Error).message.slice(0, 400);
  }
  return change((st) => {
    const x = st.posts.find((y) => y.id === id)!;
    x.tries = (x.tries ?? 0) + 1;
    if (made) {
      x.state = "sent";
      x.sentAt = Date.now();
      x.made = made;
      x.why = undefined;
      x.error = failed || undefined;
    } else {
      x.error = failed;
      // a site that is down is tried again; three failures (or a refusal) wait for the owner
      x.state = x.tries >= 3 || /HTTP (4\d\d|501)\b/.test(failed) ? "failed" : "queued";
    }
    return { ...x };
  });
}

// ─── the tick: draft what is due, send what may go ───

interface Read {
  threads: QueueThread[];
  forum: ForumPost[];
  triage: Record<string, Triage>;
  startedAt: number;
  dismissed: Record<string, number>;
}

async function readCommunityState(): Promise<Read> {
  try {
    const c = JSON.parse(await fsp.readFile(path.join(DATA, "community.json"), "utf8")) as { threads?: Record<string, QueueThread>; forum?: ForumPost[]; triage?: Record<string, Triage>; startedAt?: number; dismissed?: Record<string, number> };
    return { threads: Object.values(c.threads ?? {}), forum: c.forum ?? [], triage: c.triage ?? {}, startedAt: c.startedAt ?? Date.now(), dismissed: c.dismissed ?? {} };
  } catch {
    return { threads: [], forum: [], triage: {}, startedAt: Date.now(), dismissed: {} };
  }
}

type Reply = QueueThread["replies"][number];

async function docsFor(product: string): Promise<{ url: string; text: string }[]> {
  const s = await readState();
  const cached = s.docs[product];
  if (cached && cached.v === DOCS_V && Date.now() - cached.at < 86_400_000) return cached.pages;
  const base = await siteBase();
  const urls = s.settings.docs[product]?.length ? s.settings.docs[product] : [`${base}/${product}/`];
  const pages: { url: string; text: string }[] = [];
  for (const url of urls) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30_000) });
      if (r.status === 200) pages.push({ url, text: pageText(await r.text()) });
    } catch {}
  }
  await change((st) => void (st.docs[product] = { at: Date.now(), v: DOCS_V, pages }));
  return pages;
}

/**
 * The site's approved knowledge matched to one question: the Virtual Assistants plugin's approved entries and the
 * product documentation sections synced from the apps' GitHub repositories (Community Queue 0.11.0, GET /ai/knowledge).
 * Only what the owner approved there for visitors; never the repositories themselves (rule 169). An older plugin, or
 * no Virtual Assistants plugin, gives nothing and the answer uses the public pages alone.
 */
async function knowledgeFor(product: string, question: string): Promise<KnowledgeEntry[]> {
  try {
    const r = await siteCall("GET", `/ai/knowledge?q=${encodeURIComponent(question.slice(0, 1500))}&product=${encodeURIComponent(product)}`);
    return r.status === 200 ? cleanKnowledge(r.json) : [];
  } catch {
    return [];
  }
}

/**
 * A product page as the answer model reads it. The first version kept 8,000 characters (and the prompt 6,000) of pages
 * that run to ~30,000, so "What CRM features does Velocity offer?" went unanswered although its page lists them
 * (2026-12-19). Menus and empty list items are dropped and most of the page is kept (DOCS_MAX).
 */
const DOCS_V = 2;
const DOCS_MAX = 24_000;
function pageText(html: string): string {
  return htmlText(html.replace(/<(nav|header|footer)[\s\S]*?<\/\1>/gi, " "))
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && l !== "-")
    .join("\n")
    .slice(0, DOCS_MAX);
}

let busy = false;
/** Called by communityTick on the agents' home after it reads and triages. Held by the fleet pause like every agent. */
export async function postingTick(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const s = await readState();
    const acct = await readAccount();
    const c = await readCommunityState();
    // status: remember each thread's status; a change after that is a post
    const changes: { t: QueueThread; state: string }[] = [];
    await change((st) => {
      for (const t of c.threads) {
        const ch = statusChanged(st.statusSeen[String(t.id)], t.status);
        if (ch) changes.push({ t, state: ch });
        st.statusSeen[String(t.id)] = t.status;
      }
    });
    // new-product plans (#20, rule 174) are proposals for the owner, not posts: made whether posting is on or not
    const { isPaused } = await import("./fleetPause");
    const paused = await isPaused();
    if (!paused) await planTick(c).catch((e) => console.warn("[community] plans:", (e as Error).message));
    if (!s.settings.on || !acct) {
      await followPlans();
      return; // switched off, or no account: nothing is drafted by itself (manual drafts still wait on the Board)
    }
    if (paused) return;
    if (!acct.who || Date.now() - acct.who.at > 3600_000) await checkAccount(); // hourly: a renamed account must not hide the owner's posts as its own for long
    const aiName = ((await readAccount())?.who?.name ?? "").toLowerCase();
    const have = new Set(s.posts.map((p) => p.key));
    const skip = (k: string) => have.has(k) || s.skipped[k];
    for (const { t, state } of changes) {
      const text = statusText(t, state);
      if (text && !skip(`status:q:${t.id}:${state}`)) await addPost({ key: `status:q:${t.id}:${state}`, kind: "status", queue: t.id, link: t.url, title: t.title, body: text, by: "daedalus" });
    }
    const { claudeNoTools } = await import("./githubReport");
    let drafted = 0;
    const draft = async (prompt: string, field: string) => {
      drafted++;
      const r = await claudeNoTools(prompt, modelFor("community")).catch((e: Error) => ({ text: "", error: e.message }));
      if (/limit|quota/i.test(r.error ?? "") || isAuthExpired(r.error)) throw Object.assign(new Error("limit"), { limit: true });
      return r.text ? fieldOf(r.text, field) : null; // null = no answer (tried again next time), "" = nothing to say
    };
    try {
      for (const t of c.threads) {
        if (drafted >= DRAFTS_PER_TICK) break;
        if (CLOSED.includes(t.status) || t.locked) continue;
        const replies = t.replies as Reply[];
        const ai = replies.filter((r) => r.by_ai);
        // a first reply: none from the team yet (a steward's counts), and it is still due
        if (!ai.length && firstReplyDue(t) !== null && !skip(`first:q:${t.id}`)) {
          const decideBy = t.due_at ? new Date(t.due_at).toUTCString().slice(0, 16) : new Date(addBusinessDays(Date.parse(t.created_at ?? "") || Date.now(), 10)).toUTCString().slice(0, 16);
          const body = await draft(firstReplyPrompt(threadText(t), t.type, decideBy, t.id), "reply");
          if (body) await addPost({ key: `first:q:${t.id}`, kind: "first-reply", queue: t.id, link: t.url, title: t.title, body, by: "daedalus" });
          else if (body === "") await change((st) => void (st.skipped[`first:q:${t.id}`] = Date.now()));
          continue;
        }
        // a follow-up: the member answered after the team's last reply
        const last = replies[replies.length - 1];
        if (ai.length && last && !last.by_ai && last.role !== "steward" && replies.indexOf(ai[ai.length - 1]) < replies.length - 1) {
          const key = `follow:q:${t.id}:${last.id}`;
          if (skip(key)) continue;
          const body = await draft(followUpPrompt(threadText(t), t.id), "reply");
          if (body) await addPost({ key, kind: "follow-up", queue: t.id, link: t.url, title: t.title, body, by: "daedalus" });
          else if (body === "") await change((st) => void (st.skipped[key] = Date.now()));
        }
      }
      for (const p of c.forum) {
        if (drafted >= DRAFTS_PER_TICK) break;
        if (p.at < c.startedAt || (aiName && p.author.toLowerCase() === aiName)) continue;
        const tri = c.triage[`f:${p.guid}`];
        const pid = postIdOf(p.guid) ?? postIdOf(p.link);
        if (!tri || tri.error || !pid) continue;
        const product = productOf(p.forum, tri.product);
        if (tri.toQueue && product) {
          const key = `move:f:${pid}`;
          if (skip(key)) continue;
          const kind = tri.kind === "bug" ? "bug" : "problem";
          await addPost({ key, kind: "move", forumPost: pid, link: p.link, title: p.title, body: moveNote("(the new thread's address)", kind), move: moveFields(p, kind, product), by: "daedalus" });
        } else if (tri.kind === "question" && product) {
          const key = `answer:f:${pid}`;
          if (skip(key)) continue;
          const [docs, knowledge] = await Promise.all([docsFor(product), knowledgeFor(product, `${p.title.replace(/^Reply To:\s*/i, "")}\n${p.text}`)]);
          if (!docs.length && !knowledge.length) {
            await change((st) => void (st.skipped[key] = Date.now()));
            continue;
          }
          const body = await draft(answerPrompt(p, docs, knowledge), "answer");
          if (body) await addPost({ key, kind: "answer", forumPost: pid, link: p.link, title: p.title, body, by: "daedalus" });
          else if (body === "") await change((st) => void (st.skipped[key] = Date.now()));
        }
      }
    } catch (e) {
      if (!(e as { limit?: boolean }).limit) throw e;
    }
    // send what may go, one at a time
    for (const p of (await readState()).posts.filter((x) => x.state === "queued").slice(0, 5)) await send(p.id).catch(() => {});
    await followPlans();
  } finally {
    busy = false;
  }
}

// ─── new-product plans (#20, rule 174) ───

/** One plan a tick: a forum request or an open queue problem that fits none of the four products (planCandidates). */
async function planTick(c: Read): Promise<void> {
  const s = await readState();
  const day = Date.now() - 86_400_000;
  const [next] = planCandidates(
    {
      forum: c.forum.map((p) => ({ guid: p.guid, link: p.link, forum: p.forum, at: p.at, triage: c.triage[`f:${p.guid}`] })),
      threads: c.threads.map((t) => ({ id: t.id, type: t.type, status: t.status, triage: c.triage[`q:${t.id}`] })),
      startedAt: c.startedAt,
      plansToday: s.plans.filter((p) => p.createdAt > day).length,
    },
    (k) => !!s.skipped[k] || s.plans.some((x) => x.from.key === k),
  );
  if (!next) return;
  if (next.source === "forum") {
    const p = c.forum.find((x) => (postIdOf(x.guid) ?? postIdOf(x.link)) === next.id);
    if (p) await makePlan({ key: next.key, link: p.link, title: p.title.replace(/^Reply To:\s*/i, ""), author: p.author, forumPost: next.id, text: p.text, source: `the MeYouSocial ${p.forum} forum` });
  } else {
    const t = c.threads.find((x) => x.id === next.id);
    if (t) await makePlan({ key: next.key, link: t.url, title: t.title, author: t.raised_by || "a member", queue: t.id, text: threadText(t, 5000), source: `the MeYouSocial Request Queue (filed under ${t.product_name})` });
  }
}

/** Plans waiting on the owner, for LevelUp's Fleet panel (levelupTick's outbox). Empty where the agents don't live. */
export async function plansForOutbox() {
  return (await readState()).plans.map(planOutbox).filter((x): x is NonNullable<typeof x> => !!x);
}

async function makePlan(from: Plan["from"] & { text: string; source: string }): Promise<void> {
  const { claudeNoTools } = await import("./githubReport");
  const r = await claudeNoTools(planPrompt({ title: from.title, author: from.author, text: from.text, source: from.source }), modelFor("community")).catch((e: Error) => ({ text: "", error: e.message }));
  if (!r.text) {
    // a plan limit or a sign-in that ran out: try again later; anything else: leave this request (the owner can still write a plan by hand)
    if (r.error && !/limit|quota/i.test(r.error) && !isAuthExpired(r.error)) await change((st) => void (st.skipped[from.key] = Date.now()));
    return;
  }
  const plan = parsePlan(r.text);
  if ("error" in plan) return void (await change((st) => void (st.skipped[from.key] = Date.now())));
  const id = `plan-${crypto.randomBytes(4).toString("hex")}`;
  const { key, link, title, author, forumPost, queue } = from;
  let note: string | undefined;
  try {
    const { vaultInfo } = await import("./vault");
    const dir = path.join(vaultInfo().base, "Product Plans");
    await fsp.mkdir(dir, { recursive: true });
    note = path.join(dir, `${new Date().toISOString().slice(0, 10)} ${plan.name.replace(/[\\/:*?"<>|]/g, "")}.md`);
    await fsp.writeFile(note, `---\nkind: product-plan\nstate: waiting for approval\nfrom: ${link}\n---\n# ${plan.name}\n\nFrom a member's request in ${from.source}: "${title}".\n\n${plan.markdown}\n`, "utf8");
  } catch {
    note = undefined;
  }
  await change((st) => void st.plans.push({ ...plan, id, from: { key, link, title, author, forumPost, queue }, state: "ready", note: note ? path.basename(note) : undefined, createdAt: Date.now() }));
}

/** The plan's vault note says where it stands (its frontmatter "state:" line). Never throws. */
async function markPlanNote(note: string | undefined, state: string): Promise<void> {
  if (!note || /[\\/]/.test(note)) return;
  try {
    const { vaultInfo } = await import("./vault");
    const file = path.join(vaultInfo().base, "Product Plans", note);
    const text = await fsp.readFile(file, "utf8");
    await fsp.writeFile(file, text.replace(/^state: .*$/m, `state: ${state}`), "utf8");
  } catch {}
}

/** An approved plan: the project folder was asked for; once made, the first build session starts and the member is told. */
async function followPlans(): Promise<void> {
  const s = await readState();
  const making = s.plans.filter((p) => p.state === "making" && p.jobId);
  if (!making.length) return;
  const { listJobs, startJob } = await import("./sessionActions");
  const jobs = await listJobs();
  for (const p of making) {
    const j = jobs.find((x) => x.id === p.jobId);
    if (!j || j.status === "queued" || j.status === "running") continue;
    if (j.status !== "done" || !j.madeFolder) {
      await change((st) => Object.assign(st.plans.find((x) => x.id === p.id)!, { state: "failed", error: (j.error || j.reply || "The project folder wasn't made.").slice(0, 400) }));
      continue;
    }
    const sj = await startJob({ mode: "new", host: p.host, folder: j.madeFolder, tool: "claude", access: "edit", permit: "auto", prompt: planBuildPrompt(p, p.from.link), origin: "community", dispatch: "Community: an approved product plan", collect: true, project: p.slug }).catch((e: Error) => ({ id: "", status: "error", error: e.message }) as { id: string; status: string; error?: string });
    await change((st) => Object.assign(st.plans.find((x) => x.id === p.id)!, sj.status === "error" ? { state: "failed", error: sj.error } : { state: "building", folder: j.madeFolder, sessionJob: sj.id }));
    if (sj.status !== "error" && (p.from.forumPost || p.from.queue))
      await addPost({ key: `status:plan:${p.id}`, kind: "status", ...(p.from.queue ? { queue: p.from.queue } : { forumPost: p.from.forumPost }), link: p.from.link, title: p.from.title, body: `Update from the AI team: thank you for this idea. It doesn't fit one of our current products, so it has been written up as a new product, and work on a first version has started. We'll post here as it moves.`, by: "daedalus" });
  }
}

// ─── the Board, the page, the actions ───

export async function postingItems(): Promise<CommunityItem[]> {
  const s = await readState();
  const out: CommunityItem[] = [];
  const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  for (const p of s.posts) {
    if (p.state !== "waiting" && p.state !== "failed") continue;
    const where = p.queue ? `queue thread ${p.queue}` : "the forums";
    out.push({
      id: `agent:community:post:${p.id}`,
      kindLabel: p.state === "failed" ? "MeYouSocial: a post didn't go" : "MeYouSocial: post waiting for your yes",
      title: `${KIND_WORD[p.kind]} in ${where}: ${clip(p.title.replace(/^Reply To:\s*/i, ""), 100)}`,
      detail: `${p.state === "failed" ? `Didn't post: ${p.error ?? "?"}` : p.why ?? ""} · "${clip(p.body.replace(/\s+/g, " "), 260)}"`,
      at: p.createdAt,
      href: "/feedback",
      actions: [
        { label: p.state === "failed" ? "Try again" : "Post it", style: "primary", method: "POST", path: "/api/community", body: { action: "post-send", id: p.id }, said: "Posted as the AI team." },
        { label: "Discard", method: "POST", path: "/api/community", body: { action: "post-discard", id: p.id } },
      ],
    });
  }
  // A forum question Daedalus chose not to answer (neither the public pages nor the approved knowledge cover it) is the owner's to answer:
  // said on the Board, never left silent (2026-12-19: a roadmap question vanished with no trace).
  const c = await readCommunityState();
  for (const p of c.forum) {
    const pid = postIdOf(p.guid) ?? postIdOf(p.link);
    const key = pid ? `answer:f:${pid}` : "";
    if (!key || !s.skipped[key] || Date.now() - s.skipped[key] > 14 * 86_400_000 || s.posts.some((x) => x.key === key)) continue;
    const id = `agent:community:unanswered:${pid}`;
    if (c.dismissed[id]) continue;
    out.push({
      id,
      kindLabel: "MeYouSocial forum: a question for you",
      title: clip(p.title.replace(/^Reply To:\s*/i, ""), 130),
      detail: `${p.author} in ${p.forum}: "${clip(p.text.replace(/\s+/g, " "), 220)}" · Daedalus didn't answer: neither the product's public pages nor the site's approved knowledge cover it, and it never guesses. Answer it yourself, or add it under Virtual Assistants → Knowledge and press Try again.`,
      at: s.skipped[key],
      href: p.link,
      actions: [
        { label: "Try again", method: "POST", path: "/api/community", body: { action: "answer-retry", id: pid }, said: "It will look at the question again in the next pass, with the product's pages read afresh." },
        { label: "Dismiss", method: "POST", path: "/api/community", body: { action: "dismiss", key: id } },
      ],
    });
  }
  for (const p of s.plans.filter((x) => x.state === "ready" || x.state === "failed"))
    out.push({
      id: `agent:community:plan:${p.id}`,
      kindLabel: p.state === "failed" ? "MeYouSocial: a product plan didn't start" : "MeYouSocial: new product plan",
      title: `${p.name}: from "${clip(p.from.title, 90)}" by ${p.from.author}`,
      detail: p.state === "failed" ? `It didn't start: ${p.error ?? "?"}` : `A plan for a product none of the four covers.${p.note ? ` In the vault: Product Plans/${p.note}.` : ""} Approve makes the project on this machine and starts its first build session.`,
      at: p.createdAt,
      href: "/feedback",
      actions: [
        { label: "Approve and start", style: "primary", method: "POST", path: "/api/community", body: { action: "plan-approve", id: p.id }, said: "The project is being made; its first build session starts when it is." },
        { label: "Discard", method: "POST", path: "/api/community", body: { action: "plan-discard", id: p.id } },
      ],
    });
  return out;
}
const KIND_WORD: Record<PostKind, string> = { "first-reply": "First reply", "follow-up": "Follow-up", answer: "Answer", move: "Move into the queue", status: "Status post", manual: "Post" };

export async function postingView() {
  const s = await readState();
  const a = await readAccount();
  const { canStore } = await import("./testerLogins");
  return {
    posting: {
      settings: s.settings,
      account: a ? { user: `${a.user.slice(0, 2)}…`, setAt: a.setAt, who: a.who ?? null, whoError: a.whoError ?? null } : null,
      canStore: canStore(),
      sentToday: sentToday(s.posts),
      posts: s.posts.slice(-60).reverse(),
      plans: s.plans.filter((p) => p.state !== "discarded").slice(-20).reverse().map((p) => ({ ...p, markdown: p.markdown.slice(0, 4000) })),
    },
  };
}

/** Rule 169's actions; the route sends them here. `atScreen`: the request was made at this machine's own screen. */
export async function postingPost(b: Record<string, unknown>, atScreen: boolean): Promise<unknown> {
  switch (b.action) {
    case "account-save": {
      if (!atScreen) throw err("The AI team account's password is typed at the agents' home's own screen, never sent from anywhere else.", 403);
      const user = String(b.user ?? "").trim().slice(0, 120);
      const pass = typeof b.password === "string" ? b.password.trim() : "";
      if (!user) throw err("Give the account's user name on the site.");
      if (!/^[A-Za-z0-9 ]{16,80}$/.test(pass)) throw err("Paste the account's Application Password (24 letters and digits, spaces allowed), not its normal password.");
      const { protect } = await import("./dpapi");
      await writeAccount({ user, secret: await protect(pass), setAt: Date.now() });
      const who = await checkAccount();
      const a = await readAccount();
      return { said: who ? `Saved. The site says this is ${who.name}${who.steward ? " (a steward)" : ""}, ${who.today} of ${who.cap} posts today.` : `Saved, but the site didn't confirm it: ${a?.whoError ?? "no answer"}` };
    }
    case "account-remove":
      await writeAccount(null);
      return { said: "The account is forgotten on this machine. Revoke its Application Password on the site too." };
    case "account-check": {
      const who = await checkAccount();
      return { said: who ? `The site says this is ${who.name}, ${who.today} of ${who.cap} posts today.` : ((await readAccount())?.whoError ?? "No account set.") };
    }
    case "posting":
      return change(async (s) => {
        s.settings = cleanPostSettings(b.settings, s.settings, await siteBase());
        // switched off: nothing queued goes out
        if (!s.settings.on) for (const p of s.posts) if (p.state === "queued") Object.assign(p, { state: "waiting", why: "Posting is switched off." });
        return { settings: s.settings };
      });
    case "draft": {
      // by hand (the page) or by Hermes / the connector: the same guard; Hermes's kinds follow the auto settings
      const by = b.by === "hermes" ? "hermes" : "owner";
      const queue = Number(b.queue ?? 0) || undefined;
      const forumPost = Number(b.forumPost ?? 0) || undefined;
      if (!queue === !forumPost) throw err("Name one place: a queue thread (queue) or a forum post (forumPost).");
      const kind: PostKind = by === "hermes" && (b.kind === "answer" || b.kind === "follow-up" || b.kind === "first-reply" || b.kind === "status") ? b.kind : "manual";
      const c = await readCommunityState();
      const t = queue ? c.threads.find((x) => x.id === queue) : undefined;
      const fp = forumPost ? c.forum.find((x) => (postIdOf(x.guid) ?? postIdOf(x.link)) === forumPost) : undefined;
      if (queue && !t) throw err("That thread isn't in the queue Daedalus has read.", 404);
      if (forumPost && !fp) throw err("That forum post isn't one Daedalus has read.", 404);
      const r = await addPost({ key: `${by}:${crypto.randomBytes(4).toString("hex")}`, kind, queue, forumPost, link: t?.url ?? fp!.link, title: t?.title ?? fp!.title, body: String(b.body ?? ""), by });
      if (!("id" in r)) throw err(r.error);
      if (r.state === "queued") {
        const sent = await send(r.id);
        return { post: sent, said: sent.state === "sent" ? "Posted as the AI team." : `It didn't post: ${sent.error}` };
      }
      return { post: r, said: `It waits for the owner's yes on the Board: ${r.why}` };
    }
    case "post-send": {
      const id = String(b.id ?? "");
      const body = typeof b.body === "string" ? b.body : undefined;
      await change(async (s) => {
        const p = s.posts.find((x) => x.id === id);
        if (!p) throw err("That post isn't in the list.", 404);
        if (p.state === "sent") return;
        if (!canSend(p.state)) throw err("It was discarded: it stays unposted. Write a new one if it should go after all.", 409);
        if (body !== undefined) {
          const g = guardPost(body, p.kind, await guardContext());
          if (g.error) throw err(g.error);
          p.body = g.body;
        }
        // the owner's yes: a decision-like or off-site post may go now; refused content never does
        const g = guardPost(p.body, p.kind, await guardContext());
        if (g.error) throw err(g.error);
        p.state = "queued";
        p.tries = 0;
      });
      const sent = await send(id, true);
      if (sent.state !== "sent") throw err(`It didn't post: ${sent.error ?? "?"}`, 502);
      return { said: `Posted as the AI team${sent.made?.url ? `: ${sent.made.url}` : "."}${sent.error ? ` (${sent.error})` : ""}` };
    }
    case "answer-retry": {
      // a forum question it chose not to answer: look again (after a product page was added or changed)
      const pid = Number(b.id);
      if (!Number.isInteger(pid) || pid <= 0) throw err("Which forum post?", 400);
      return change((s) => {
        const key = `answer:f:${pid}`;
        if (!s.skipped[key]) throw err("That question isn't one it passed over.", 404);
        delete s.skipped[key];
        s.docs = {};
        return { said: "It will look at the question again in the next pass, with the product's pages read afresh." };
      });
    }
    case "post-discard":
      return change((s) => {
        const p = s.posts.find((x) => x.id === String(b.id ?? ""));
        if (!p) throw err("That post isn't in the list.", 404);
        if (p.state === "sent") throw err("It is already on the site: remove it there.");
        p.state = "discarded";
        return { said: "Discarded: it won't be drafted again." };
      });
    case "plan-approve": {
      const s = await readState();
      const p = s.plans.find((x) => x.id === String(b.id ?? ""));
      if (!p || (p.state !== "ready" && p.state !== "failed")) throw err("That plan isn't waiting for approval.", 404);
      const { startJob } = await import("./sessionActions");
      const host = typeof b.host === "string" && /^[\w.-]{1,64}$/.test(b.host) ? b.host : undefined;
      const job = await startJob({ mode: "setup", host, setupAction: "project-new", setupTarget: p.slug, access: "edit", origin: "community" });
      if (job.status === "error") throw err(job.error ?? "The project couldn't be made.");
      await change((st) => Object.assign(st.plans.find((x) => x.id === p.id)!, { state: "making", jobId: job.id, host: job.host, error: undefined }));
      await markPlanNote(p.note, `approved by the owner ${new Date().toISOString().slice(0, 10)}`);
      return { said: `Making the project "${p.slug}" on ${job.hostLabel ?? "this machine"}; its first build session starts when it's made.` };
    }
    case "plan-discard": {
      const r = await change((s) => {
        const p = s.plans.find((x) => x.id === String(b.id ?? ""));
        if (!p) throw err("That plan isn't in the list.", 404);
        p.state = "discarded";
        return p.note;
      });
      await markPlanNote(r, "discarded by the owner");
      return { said: "Discarded." };
    }
  }
  return undefined;
}

/** Build it was pressed: tell the thread (a status post, under the same policy). */
export async function noteBuilding(t: QueueThread): Promise<void> {
  if (!(await readAccount())) return;
  const text = statusText(t, "building");
  if (text) await addPost({ key: `status:q:${t.id}:building`, kind: "status", queue: t.id, link: t.url, title: t.title, body: text, by: "daedalus" }).catch(() => {});
}
