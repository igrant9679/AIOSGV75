import { modelFor } from "./aiModels";
import { draftHref } from "./draftRules";
import { readStored, readText, replaceFile } from "./safeWrite";
import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import {
  MAX_WATCHES,
  PAGE_MAX_BYTES,
  TEXT_KEEP,
  cleanWatch,
  diffLines,
  draftNote,
  focusText,
  isDue,
  judgePrompt,
  looksBlocked,
  parseJudge,
  plainSummary,
  privateHost,
  stableLines,
  textFromHtml,
  type WatchChange,
  type WatchState,
  type WebWatch,
} from "./webWatchRules";
import { wholeText } from "./wholeText";
import { senders } from "./mailSend";

/**
 * Rule 140: the website watcher. Watches live on ONE machine, the agents' home (`keyHome`: the Work home, Legion7,
 * else the master), whose scheduler instance reads them (rule 1); every other machine's /api/web-watch is answered
 * by the home over the LAN (the way schedules are, rule 91). Page text stays in data/ on the home, never the vault.
 */

const DIR = path.join(process.cwd(), "data", "web-watch");
const WATCHES = path.join(process.cwd(), "data", "web-watches.json");
const STATE = path.join(DIR, "state.json");
const CHANGES = path.join(DIR, "changes.json");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Daedalus-page-watcher";

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return (await readStored(file)) as T;
  } catch {
    return fallback;
  }
}
async function writeJson(file: string, v: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await replaceFile(file, JSON.stringify(v, null, 1));
}

export const listWatches = () => readJson<WebWatch[]>(WATCHES, []);
const readState = () => readJson<Record<string, WatchState>>(STATE, {});
export const listChanges = () => readJson<WatchChange[]>(CHANGES, []);
const textFile = (id: string) => path.join(DIR, `${id}.txt`);

/** Which machine keeps the watches, and whether it is this one. */
export async function watchHome(): Promise<{ host: string; label: string; isThis: boolean } | null> {
  const k = await (await import("./keyHome")).keyHome().catch(() => null);
  return k ? { host: k.host, label: k.label, isThis: k.isThis } : { host: os.hostname(), label: os.hostname(), isThis: true };
}

// ─── reading a page ───

/** A plain download, following at most 5 redirects, none of them to a private address; 3 MB at most. */
async function fetchFast(url: string): Promise<{ status: number; html: string; finalUrl: string }> {
  let cur = url;
  for (let hop = 0; hop < 6; hop++) {
    if (privateHost(new URL(cur).hostname)) throw new Error("The page redirected to a private address; not followed.");
    const r = await fetch(cur, { redirect: "manual", headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*;q=0.8", "Accept-Language": "en-GB,en;q=0.9" }, signal: AbortSignal.timeout(25_000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      cur = new URL(r.headers.get("location")!, cur).toString();
      continue;
    }
    const reader = r.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > PAGE_MAX_BYTES) {
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value);
      }
    }
    return { status: r.status, html: Buffer.concat(chunks).toString("utf8"), finalUrl: cur };
  }
  throw new Error("Too many redirects.");
}

function browserPath(): string | null {
  const c = [
    process.env.CHROME_PATH,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    path.join(os.homedir(), "AppData", "Local", "Google", "Chrome", "Application", "chrome.exe"),
  ].filter((x): x is string => !!x);
  return c.find((p) => fs.existsSync(p)) ?? null;
}

/** The page as a browser shows it: Edge or Chrome, headless, in a profile of its own (never the owner's). */
async function fetchBrowser(url: string): Promise<{ status: number; html: string; finalUrl: string }> {
  const exe = browserPath();
  if (!exe) throw new Error("No Edge or Chrome on this machine to read pages built by scripts. Use the fast reading.");
  const profile = path.join(DIR, "browser-profile");
  await fsp.mkdir(profile, { recursive: true });
  const args = ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--mute-audio", `--user-data-dir=${profile}`, `--user-agent=${UA}`, "--virtual-time-budget=10000", "--dump-dom", url];
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    p.stdout.on("data", (d: Buffer) => {
      if (out.length < PAGE_MAX_BYTES) out += d.toString("utf8");
    });
    const t = setTimeout(() => {
      p.kill();
      reject(new Error("The browser took over 60 seconds to show the page."));
    }, 60_000);
    p.on("error", (e) => {
      clearTimeout(t);
      reject(e);
    });
    p.on("close", () => {
      clearTimeout(t);
      out.trim() ? resolve({ status: 200, html: out, finalUrl: url }) : reject(new Error("The browser returned an empty page."));
    });
  });
}

// ─── one check ───

export interface CheckResult {
  changed: boolean;
  first?: boolean;
  change?: WatchChange;
  error?: string;
  blocked?: string;
  lines?: number;
}

let running = false;

export async function checkWatch(w: WebWatch, opts: { judge?: boolean } = {}): Promise<CheckResult> {
  const states = await readState();
  const st: WatchState = states[w.id] ?? { id: w.id };
  const now = Date.now();
  st.lastCheck = now;
  st.checks = (st.checks ?? 0) + 1;
  const save = async () => {
    const all = await readState();
    all[w.id] = st;
    await writeJson(STATE, all);
  };
  let page: { status: number; html: string };
  try {
    page = w.render === "browser" ? await fetchBrowser(w.url) : await fetchFast(w.url);
  } catch (e) {
    st.error = (e as Error).message.slice(0, 300);
    await save();
    return { changed: false, error: st.error };
  }
  const text = focusText(textFromHtml(page.html), w.focus).slice(0, TEXT_KEEP);
  const blocked = looksBlocked(text, page.status);
  if (blocked) {
    st.blocked = blocked;
    st.error = undefined;
    await save();
    await notify(`Watch paused: ${w.name}`, `${blocked} Daedalus doesn't work around such checks. Open the watch to try the browser reading or remove it.`, `webwatch-blocked-${w.id}`).catch(() => {});
    return { changed: false, blocked };
  }
  if (page.status >= 400) {
    st.error = `The site answered ${page.status}.`;
    await save();
    return { changed: false, error: st.error };
  }
  st.error = undefined;
  const lines = stableLines(text);
  const hash = crypto.createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 24);
  let before: string | null;
  try {
    before = await readText(textFile(w.id));
    await replaceFile(textFile(w.id), text);
  } catch (e) {
    // the last look's text is busy: taken for "never looked", a change since then would go by unsaid. The next look compares.
    st.error = (e as Error).message.slice(0, 300);
    await save();
    return { changed: false, error: st.error };
  }
  if (before === null || !st.hash) {
    st.hash = hash;
    await save();
    return { changed: false, first: true, lines: lines.length };
  }
  if (hash === st.hash) {
    await save();
    return { changed: false, lines: lines.length };
  }
  st.hash = hash;
  st.lastChange = now;
  const { added, removed } = diffLines(stableLines(before), lines);
  if (!added.length && !removed.length) {
    await save();
    return { changed: false, lines: lines.length };
  }
  const change: WatchChange = { id: `c-${now.toString(36)}${Math.random().toString(36).slice(2, 5)}`, watch: w.id, at: now, added, removed, summary: plainSummary(added, removed), matters: !w.notifyWhen };
  // the judge (Claude, every tool off, the page fenced as data): not while the fleet is paused (rule 32)
  const paused = await import("./fleetPause").then((m) => m.isPaused()).catch(() => false);
  if (opts.judge !== false && !paused && (w.notifyWhen || w.action)) {
    const { claudeNoTools, extractJson } = await import("./githubReport");
    const r = await claudeNoTools(judgePrompt(w, added, removed, undefined, w.action ? (await import("./draftRewrite")).wishesFor(`watch:${w.id}`) : ""), modelFor("watch")).catch((e: Error) => ({ text: "", error: e.message }));
    const j = r.text ? parseJudge(extractJson(r.text)) : null;
    if (j) {
      change.matters = j.matters;
      change.summary = j.summary;
      change.why = j.why;
      if (j.matters && w.action && j.draft) change.draft = { kind: w.action.kind, to: w.action.to, subject: j.draft.subject, text: j.draft.text, status: "waiting" };
    } else change.why = "the judge didn't answer, so the change is shown as it is";
  }
  await save();
  const all = await listChanges();
  await writeJson(CHANGES, [change, ...all].slice(0, 300));
  if (change.matters) {
    // sent by itself (the watch says so) before the owner is told, so the alert says what happened to it (rule 247)
    if (change.draft?.kind === "email" && w.action?.policy === "auto") {
      await decideDraft(change.id, "send", "auto").catch(() => {});
      change.draft = (await listChanges()).find((x) => x.id === change.id)?.draft ?? change.draft;
    }
    const waits = change.draft?.status === "waiting";
    await notify(`${w.name} changed`, `${change.summary}${draftNote(change.draft)}`, `webwatch-${w.id}`, waits ? draftHref(`watch:${change.id}`) : undefined).catch(() => {});
  }
  return { changed: true, change, lines: lines.length };
}

async function notify(title: string, body: string, tag: string, url = "/watch"): Promise<void> {
  await import("./push").then((m) => m.sendPush({ title, body, tag, url })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram(`🔎 ${title}\n${body}`, { pushed: true })).catch(() => {});
}

/** Every minute on the watch home: the due watches, one at a time (a page read can take a minute). */
export async function webWatchTick(): Promise<void> {
  if (running) return;
  const home = await watchHome();
  if (!home?.isThis) return;
  const { moduleOn } = await import("./modules");
  if (!(await Promise.resolve(moduleOn("webwatch")).catch(() => true))) return;
  running = true;
  try {
    const watches = await listWatches();
    const states = await readState();
    const now = Date.now();
    const due = watches.filter((x) => isDue(x, states[x.id], now));
    // rule 261: a change that Claude has to judge would be taken as seen and not told: those wait while nothing can write
    const out = due.some((x) => x.notifyWhen || x.action) ? await import("./standIn").then((m) => m.claudeOut()) : null;
    for (const w of due.filter((x) => !out || !(x.notifyWhen || x.action)).slice(0, 4)) await checkWatch(w).catch(() => {});
  } finally {
    running = false;
  }
}

// ─── changes the owner makes ───

export async function saveWatch(input: unknown, by?: string): Promise<WebWatch> {
  const r = cleanWatch({ ...(input as object), by });
  if ("error" in r) throw Object.assign(new Error(r.error), { status: 400 });
  const list = await listWatches();
  const i = list.findIndex((x) => x.id === r.watch.id);
  if (i < 0 && list.length >= MAX_WATCHES) throw Object.assign(new Error(`At most ${MAX_WATCHES} watches.`), { status: 400 });
  const prev = i >= 0 ? list[i] : null;
  if (prev) r.watch.createdAt = prev.createdAt;
  if (i >= 0) list[i] = r.watch;
  else list.unshift(r.watch);
  await writeJson(WATCHES, list);
  // a new address or reading starts again from a fresh baseline; a resumed watch drops its "blocked" mark
  if (prev && (prev.url !== r.watch.url || prev.render !== r.watch.render || prev.focus !== r.watch.focus)) {
    const all = await readState();
    delete all[r.watch.id];
    await writeJson(STATE, all);
    await fsp.rm(textFile(r.watch.id), { force: true });
  } else if (prev && !prev.enabled && r.watch.enabled) {
    const all = await readState();
    if (all[r.watch.id]) delete all[r.watch.id].blocked;
    await writeJson(STATE, all);
  }
  return r.watch;
}

export async function removeWatch(id: string): Promise<void> {
  await writeJson(WATCHES, (await listWatches()).filter((x) => x.id !== id));
  const all = await readState();
  delete all[id];
  await writeJson(STATE, all);
  await fsp.rm(textFile(id), { force: true });
}

/**
 * A drafted message or email: send it (the owner's tap, or policy "auto") or dismiss it. Email goes out through the
 * owner's own mail account once the email agent has one connected; a "message" (through a site) is the owner's to send,
 * so it is only ever copied, never sent by Daedalus. An email that didn't go out stays waiting with the reason and the
 * call fails (rule 247): it used to be marked failed while the answer said it was sent. `hash` = the words the owner saw.
 */
export async function decideDraft(changeId: string, decision: "send" | "dismiss", how: "owner" | "auto" = "owner", hash?: unknown, from?: unknown): Promise<WatchChange> {
  const { sameWords, sendOnce } = await import("./drafts");
  return sendOnce(`watch:${changeId}`, async () => {
    const d = await waitingDraft(changeId);
    if (decision === "dismiss") return patchDraft(changeId, { status: "dismissed", decidedAt: Date.now() });
    sameWords(hash, d.subject, d.text);
    if (d.kind === "message") throw Object.assign(new Error("A message through a website is yours to send: copy the draft and send it there."), { status: 400 });
    try {
      await (await import("./mailSend")).sendMail({ to: d.to, subject: d.subject || "(no subject)", text: d.text, why: `website watch ${how === "auto" ? "(sent automatically)" : "(you pressed Send)"}`, account: typeof from === "string" && from ? from : undefined });
    } catch (e) {
      const why = (e as Error).message.slice(0, 300);
      await patchDraft(changeId, { error: why });
      throw Object.assign(new Error(`It didn't go out: ${why}`), { status: 502 });
    }
    return patchDraft(changeId, { status: "sent", decidedAt: Date.now(), error: undefined });
  });
}

type Draft = NonNullable<WatchChange["draft"]>;
async function waitingDraft(changeId: string): Promise<Draft> {
  const d = (await listChanges()).find((x) => x.id === changeId)?.draft;
  if (!d) throw Object.assign(new Error("No such draft."), { status: 404 });
  if (d.status !== "waiting") throw Object.assign(new Error(`That draft was already ${d.status}.`), { status: 409 });
  return d;
}
/** Read again right before writing: sending takes seconds, and a watch may have added a change meanwhile. */
async function patchDraft(changeId: string, p: Partial<Draft>): Promise<WatchChange> {
  const all = await listChanges();
  const c = all.find((x) => x.id === changeId);
  if (!c?.draft) throw Object.assign(new Error("No such draft."), { status: 404 });
  Object.assign(c.draft, p);
  await writeJson(CHANGES, all);
  return c;
}
/** The words of a waiting draft, changed by the owner (rule 247). */
export async function editDraft(changeId: string, b: { subject?: unknown; text?: unknown }): Promise<WatchChange> {
  const d = await waitingDraft(changeId);
  const text = typeof b.text === "string" ? wholeText(b.text, 8000, "a draft") : d.text;
  if (!text) throw Object.assign(new Error("A draft needs some text."), { status: 400 });
  return patchDraft(changeId, { text, ...(typeof b.subject === "string" ? { subject: b.subject.trim().slice(0, 200) } : {}) });
}

export async function watchView(): Promise<{ watches: (WebWatch & { state?: WatchState })[]; changes: WatchChange[]; browser: boolean; senders?: import("./senderRules").Senders }> {
  const [watches, states, changes, from] = await Promise.all([listWatches(), readState(), listChanges(), senders()]);
  return { watches: watches.map((w) => ({ ...w, state: states[w.id] })), changes: changes.slice(0, 100), browser: !!browserPath(), senders: from };
}

export async function lastText(id: string): Promise<string | null> {
  return fsp.readFile(textFile(id), "utf8").then((t) => t.slice(0, 20_000)).catch(() => null);
}

// ─── from another machine: the home answers (rule 91's way, through the Talos doors) ───

export async function homeGet(home: { host: string }, query = ""): Promise<unknown> {
  const { peerFetch } = await import("./peer");
  return peerFetch(home.host, `/peer/talos-get?path=${encodeURIComponent(`/api/web-watch?local=1${query}`)}`, { timeoutMs: 20_000, force: true });
}

export async function homeCall(home: { host: string; label: string }, body: Record<string, unknown>, what: string): Promise<unknown> {
  const [{ peerFetch, PeerUnavailable, explainUnreachable }, { logRemote }, { readConfig }] = await Promise.all([import("./peer"), import("./remoteLog"), import("./cluster")]);
  const id = crypto.randomBytes(6).toString("hex");
  const label = (await readConfig().catch(() => null))?.label || os.hostname();
  await logRemote({ id: `talos-${id}`, dir: "out", host: home.host, hostLabel: home.label, from: os.hostname(), fromLabel: label, kind: "talos", via: "lan", what: `Website watcher: ${what}`.slice(0, 300), outcome: "sent" }).catch(() => {});
  try {
    return await peerFetch(home.host, "/peer/talos-call", { body: { id, method: "POST", path: "/api/web-watch?local=1", body, summary: `Website watcher: ${what}` }, timeoutMs: 90_000, force: true });
  } catch (e) {
    if (e instanceof PeerUnavailable) throw Object.assign(new Error(`Nothing was changed: ${await explainUnreachable(home.host, (e as Error).message).catch(() => (e as Error).message)}`), { status: 502 });
    throw e;
  }
}
