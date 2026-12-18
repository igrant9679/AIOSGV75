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
  type TuFacts,
  type TuRun,
  type TuStream,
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
 */

const DATA = path.join(process.cwd(), "data");
const FILE = path.join(DATA, "teams-updates.json");
const WORK = path.join(DATA, "teams-updates-work");
const KEEP_RUNS = 400;
const POST_TIMEOUT_MS = 15 * 60_000;

interface Store {
  streams: TuStream[];
  runs: TuRun[];
  /** streams asked for with Draft now */
  asked: string[];
}

function readSync(): Store {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, "utf8")) as Partial<Store>;
    const streams = (Array.isArray(j.streams) ? j.streams : []).map((s) => cleanStream(s)).filter((s): s is TuStream => !!s);
    return { streams, runs: Array.isArray(j.runs) ? (j.runs as TuRun[]) : [], asked: Array.isArray(j.asked) ? j.asked.filter((x): x is string => typeof x === "string") : [] };
  } catch {
    return { streams: defaultStreams(), runs: [], asked: [] };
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
  const facts: TuFacts = { app: st.app, chatName: st.chatName, since, until, commits: [], docs: [], help: [], avoid: st.avoid };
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

async function draftRun(streamId: string, by: TuRun["by"], slot?: number): Promise<TuRun | null> {
  const now = Date.now();
  const st = readSync().streams.find((s) => s.id === streamId);
  if (!st) return null;
  const since = sinceOf(st, now);
  const run: TuRun = { id: `tu-${now.toString(36)}-${crypto.randomBytes(2).toString("hex")}`, stream: st.id, streamName: st.name, chatName: st.chatName, by, scheduledFor: slot, ranAt: now, since, until: now, state: "drafting", commits: [] };
  await update((s) => {
    s.runs.unshift(run);
    if (slot) {
      const x = s.streams.find((y) => y.id === st.id);
      if (x) x.lastSlot = slot;
    }
  });
  try {
    const { facts, notes } = await gather(st, since, now);
    const commits = facts.commits.map((c) => ({ sha: c.sha, title: c.title, date: c.date }));
    const docs = facts.docs.map((d) => d.label);
    if (!facts.commits.length) return await patchRun(run.id, { state: "nothing", commits, docs, why: `Nothing went live since ${new Date(since).toLocaleString()}.${notes.length ? ` (${notes.join("; ")})` : ""}`, finishedAt: Date.now() });
    const { claudeNoTools, extractJson } = await import("./githubReport");
    const { secretIn } = await import("./vaultBackupRules");
    const { redactSecrets } = await import("./sessionDigest");
    let problems: string[] | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await claudeNoTools(draftPrompt(facts, problems), "sonnet");
      if (r.error) return await patchRun(run.id, { state: "failed", commits, docs, error: `The writer failed: ${r.error.slice(0, 300)}`, finishedAt: Date.now() });
      const p = parseDraft(extractJson(r.text), facts.commits.map((c) => c.sha), docs);
      if (p.nothing) return await patchRun(run.id, { state: "nothing", commits, docs, why: p.nothing, dropped: p.dropped.length ? p.dropped : undefined, finishedAt: Date.now() });
      const text = redactSecrets(draftText(p.draft!));
      problems = draftProblems(text, st.avoid, secretIn);
      if (!problems.length || attempt === 1) {
        const done = await patchRun(run.id, { state: "drafted", commits, docs, text, hash: textHash(text), problems: problems.length ? problems : undefined, dropped: p.dropped.length ? p.dropped : undefined, finishedAt: Date.now() });
        await notify(`Teams update ready: ${st.name}`, `For "${st.chatName}", ${commits.length} commit${commits.length === 1 ? "" : "s"}. Nothing is posted until you press Yes on the Teams updates page.${problems.length ? ` Held: ${problems[0]}.` : ""}`);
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
      if (y) Object.assign(y, { state: "posted", postedAt: now, route: res.route, link: res.link, sessionId: r.sessionId, error: res.confirmed || res.already ? undefined : "Posted, but the poster couldn't find it in the chat afterwards: look in Teams.", finishedAt: now });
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
    // 2. Draft now
    const asked = s.asked[0];
    if (asked) {
      await update((x) => void (x.asked = x.asked.filter((a) => a !== asked)));
      if (!s.runs.some((r) => r.stream === asked && r.state === "drafting")) await draftRun(asked, "you");
      return;
    }
    // 3. the schedules (held by the fleet pause, rule 32)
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

export function teamsUpdatesView(now = Date.now()) {
  const s = readSync();
  return {
    streams: s.streams.map((st) => ({ ...st, nextSlot: slotAfter(st.schedule, now), since: sinceOf(st, now) })),
    runs: s.runs.slice(0, 150).map((r) => ({ ...r, html: r.text && (r.state === "drafted" || r.state === "approved" || r.state === "posting" || r.state === "posted" || r.state === "failed") ? textToHtml(r.text) : undefined })),
    flags: flagsFrom(s.runs, now),
    asked: s.asked,
  };
}

/** The register in a few lines, for the agents' card and Ask. */
export function teamsUpdatesSummary(now = Date.now()): string {
  const s = readSync();
  const on = s.streams.filter((x) => x.enabled);
  const flags = flagsFrom(s.runs, now);
  return `${on.length ? `${on.map((x) => x.name).join(", ")} on` : "No stream switched on"}${flags.length ? ` · ${flags.length} waiting on you` : ""}${s.runs[0] ? ` · last run ${s.runs[0].streamName}: ${s.runs[0].state}` : ""}`;
}

export async function teamsUpdatesPost(b: Record<string, unknown>, actor: { name: string; role: string }): Promise<unknown> {
  if (actor.role !== "owner") throw err("Teams updates are the owner's alone.", 403);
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
      const st = cleanStream({ ...(typeof b.stream === "object" && b.stream ? b.stream : {}), createdAt: Date.now() });
      if (!st) throw err("That stream isn't valid: it needs an id (a-z, 0-9, -), a Teams chat id, and a commit log among its sources.");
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
      return update((s) => {
        const st = s.streams.find((x) => x.id === sid);
        if (!st) throw err("No such stream.", 404);
        if (typeof b.enabled === "boolean" && b.enabled !== st.enabled) {
          st.enabled = b.enabled;
          if (b.enabled) st.enabledAt = Date.now();
        }
        if (b.schedule) st.schedule = cleanSchedule(b.schedule, st.schedule);
        if (Array.isArray(b.avoid)) st.avoid = b.avoid.map((a) => String(a).trim().slice(0, 80)).filter((a) => a.length >= 2).slice(0, 100);
        if (typeof b.lastPostAt === "number" && b.lastPostAt > 0 && b.lastPostAt <= Date.now()) st.lastPostAt = st.coveredTo = b.lastPostAt;
        return { said: "Saved." };
      });
    }
    case "edit": {
      const text = typeof b.text === "string" ? b.text.replace(/\r\n?/g, "\n").trim().slice(0, 12_000) : "";
      if (!text) throw err("The text is empty.");
      const { secretIn } = await import("./vaultBackupRules");
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r) throw err("No such draft.", 404);
        if (r.state !== "drafted") throw err(`It is ${r.state} already: only a draft waiting for your Yes can be edited.`, 409);
        const st = s.streams.find((x) => x.id === r.stream);
        const problems = draftProblems(text, st?.avoid ?? [], secretIn);
        Object.assign(r, { text, hash: textHash(text), edited: true, dropped: undefined, problems: problems.length ? problems : undefined });
        return { said: problems.length ? `Saved, but still held: ${problems.join("; ")}.` : "Saved.", hash: r.hash };
      });
    }
    case "approve": {
      const { secretIn } = await import("./vaultBackupRules");
      return update((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r || !r.text) throw err("No such draft.", 404);
        if (r.state !== "drafted") throw err(`It is ${r.state}: there is no draft waiting for a Yes.`, 409);
        if (typeof b.hash !== "string" || b.hash !== r.hash) throw err("The draft changed since this page showed it: look at it again, then press Yes.", 409);
        const st = s.streams.find((x) => x.id === r.stream);
        const problems = draftProblems(r.text, st?.avoid ?? [], secretIn);
        if (problems.length) throw err(`Held: ${problems.join("; ")}. Edit the text first.`, 409);
        Object.assign(r, { state: "approved", approvedBy: actor.name, approvedAt: Date.now(), error: undefined });
        return { said: `Approved: posting to "${r.chatName}" within a minute.` };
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

/** Board items (rule 147's agent items) on the home: drafts waiting, drafts waiting over 2 days, a failed run. */
export function teamsBoardFacts(now = Date.now()) {
  return flagsFrom(readSync().runs, now);
}
