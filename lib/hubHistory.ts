/**
 * The Hub's history (rule 158), kept on this machine: data/hub-history.json. lib/hubHistoryRules.ts is the pure part.
 * The page adds an entry when a question is sent and patches it as the answer arrives; an Agent answer that comes in
 * after the page was closed is filled in from the job list when the history is next read.
 */
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import { applyPatch, fillFromJobs, mergeHistories, newEntry, searchHistory, trim, withCardState, type HistoryCoverage, type HubChannel, type HubEntry, type JobLike } from "./hubHistoryRules";
import { readStored, replaceFile } from "./safeWrite";

const FILE = path.join(process.cwd(), "data", "hub-history.json");

async function readAll(): Promise<HubEntry[]> {
  try {
    const j = await readStored(FILE);
    return Array.isArray(j) ? (j as HubEntry[]) : [];
  } catch {
    return [];
  }
}

async function writeAll(entries: HubEntry[]): Promise<void> {
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  await replaceFile(FILE, JSON.stringify(entries));
}

// one change at a time within this server
let chain: Promise<unknown> = Promise.resolve();
function change<T>(fn: (all: HubEntry[]) => { all: HubEntry[]; out: T }): Promise<T> {
  const run = chain.then(async () => {
    const { all, out } = fn(await readAll());
    await writeAll(trim(all, Date.now()));
    return out;
  });
  chain = run.catch(() => {});
  return run;
}

export type Who = { by?: string; web?: boolean; channel?: HubChannel };

export function addEntry(raw: unknown, who: Who): Promise<HubEntry | null> {
  const id = `h${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;
  return change((all) => {
    const e = newEntry(raw, id, Date.now(), who);
    return { all: e ? [e, ...all] : all, out: e };
  });
}

/** Only the person who asked may change or forget an entry (the owner may forget any). */
const mine = (e: HubEntry, who: Who, owner: boolean) => owner || (e.by ?? "owner") === (who.by ?? "owner");

export function patchEntry(id: string, raw: unknown, who: Who): Promise<HubEntry | null> {
  return change((all) => {
    const i = all.findIndex((e) => e.id === id);
    if (i < 0 || !mine(all[i], who, false)) return { all, out: null };
    const next = applyPatch(all[i], raw, Date.now());
    const copy = [...all];
    copy[i] = next;
    return { all: copy, out: next };
  });
}

/** rule 385: questions this machine is answering right now, in every part of the server, by way and id */
const answering = ((globalThis as { __mcHubAsks?: Map<string, Promise<unknown>> }).__mcHubAsks ??= new Map<string, Promise<unknown>>());

/**
 * Rule 385: the Hub's page asks, and may be gone before the answer is there (a phone that put it to sleep). What was worked out goes into
 * the question's entry here, before it goes over the line, so the page finds it when it is opened again. A job the entry still waits for is
 * let go of: Hermes had failed, this answer came, and the next look at the list put "It didn't finish" over it.
 * Asked twice for the same question (two windows), the second gets what the first is working out: never two cards for one change.
 */
export function keepAnswer<T>(way: string, id: unknown, who: () => Promise<Who>, run: () => Promise<T>, say: (r: T) => Record<string, unknown>): Promise<T> {
  if (typeof id !== "string" || !id) return run();
  const hid = id.slice(0, 40);
  const key = `${way}|${hid}`;
  const there = answering.get(key) as Promise<T> | undefined;
  if (there) return there;
  const put = async (p: Record<string, unknown>) => void (await patchEntry(hid, { job: null, ...p }, await who()).catch(() => null));
  const mine = (async () => {
    try {
      const r = await run();
      await put(say(r));
      return r;
    } catch (e) {
      await put({ answer: `I couldn't do that: ${(e as Error)?.message ?? e}`, via: "Daedalus" });
      throw e;
    } finally {
      answering.delete(key);
    }
  })();
  answering.set(key, mine);
  return mine;
}

/** One question of one's own, and whether its answer is still being worked out here. */
export async function oneEntry(id: string, who: Who): Promise<{ entry: HubEntry | null; working: boolean }> {
  // asked first: an answer that lands between the two is in the entry already
  const working = [...answering.keys()].some((k) => k.endsWith(`|${id}`));
  await fillIn().catch(() => {});
  const e = (await readAll()).find((x) => x.id === id);
  return e && mine(e, who, false) ? { entry: e, working } : { entry: null, working: false };
}

export function forgetEntry(id: string, who: Who, owner: boolean): Promise<boolean> {
  return change((all) => {
    const i = all.findIndex((e) => e.id === id);
    if (i < 0 || !mine(all[i], who, owner)) return { all, out: false };
    return { all: all.filter((e) => e.id !== id), out: true };
  });
}

/** Agent answers that arrived while nobody was looking: filled in from this machine's job list. */
async function fillIn(): Promise<void> {
  const all = await readAll();
  if (!all.some((e) => (e.job && !["done", "error", "expired"].includes(e.job.status)) || e.group?.items.some((i) => !["done", "error", "expired"].includes(i.status)))) return;
  let jobs: JobLike[] = [];
  try {
    jobs = (await (await import("./sessionActions")).listJobs()) as unknown as JobLike[];
  } catch {
    return;
  }
  const now = Date.now();
  if (!all.some((e) => fillFromJobs(e, jobs, now))) return;
  // from what stands there by now: an answer that was kept while the jobs were read isn't written over
  await change((cur) => ({ all: cur.map((e) => fillFromJobs(e, jobs, now) ?? e), out: null }));
}

/** A confirm card was answered (anywhere): its entry shows that. */
export function noteCardState(cardId: string, state: string): Promise<void> {
  return change((all) => ({ all: withCardState(all, cardId, state, Date.now()) ?? all, out: undefined }));
}

/**
 * A question asked outside the Hub (rule 159: Telegram, JARVIS, the Claude connector), kept once it is answered.
 * Never throws: keeping it must not break the answer.
 */
export async function keepAsked(q: string, answer: { say?: string; card?: { id: string; text: string } } | { error: string }, who: Who): Promise<void> {
  const a = "error" in answer ? `I couldn't do that: ${answer.error}` : (answer.say ?? "");
  await addEntry({ q, route: "fleet", answer: a, via: "Daedalus", ...("card" in answer && answer.card ? { card: answer.card } : {}) }, who).catch(() => {});
}

export async function historyView(o: Query): Promise<{ entries: HubEntry[]; total: number; claude: number }> {
  await fillIn().catch(() => {});
  const all = await readAll();
  const visible = o.who === undefined ? all : all.filter((e) => (e.by ?? "owner") === o.who);
  return { entries: searchHistory(all, o), total: visible.length, claude: visible.filter((e) => e.channel === "connector").length };
}

type Query = { q?: string; route?: string; channel?: string; mine?: boolean; since?: number | null; who?: string; limit?: number };

/** The machine's own clock and time zone, so whoever reads it (Fleet's model too) needn't work it out. */
export const whenOf = (t: number) => new Date(t).toLocaleString("en-US", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Rule 160: the history of every machine in one list. This machine's, plus each other machine that is on, asked over
 * the LAN only (peer link, its own "replies from my other machines" setting applies). A machine that can't be asked,
 * or is on a version without the history, is named in `machines` with why. Nothing is copied or kept elsewhere.
 */
export async function fleetHistoryView(o: Query, params: URLSearchParams): Promise<{ entries: HubEntry[]; total: number; claude: number; machines: HistoryCoverage[] }> {
  const me = os.hostname();
  const [{ clusterStatus }, { peerFetch }] = await Promise.all([import("./cluster"), import("./peer")]);
  const st = await clusterStatus().catch(() => null);
  const nodes = (st?.nodes ?? []) as { host: string; label?: string; online?: boolean; self?: boolean }[];
  const myLabel = nodes.find((n) => n.self)?.label || me;
  const limit = Math.max(1, Math.min(200, o.limit ?? 50));
  const local = await historyView({ ...o, limit });
  const parts: { host: string; machine: string; entries: HubEntry[] }[] = [{ host: me, machine: myLabel, entries: local.entries.map((e) => ({ ...e, when: whenOf(e.at) })) }];
  const machines: HistoryCoverage[] = [{ machine: myLabel, host: me, ok: true, total: local.total }];
  let claude = local.claude;
  const q = new URLSearchParams(params);
  q.set("local", "1");
  q.set("limit", String(limit));
  q.delete("host");
  const path = `/api/hub/history?${q}`;
  const others = nodes.filter((n) => !n.self && n.host.toLowerCase() !== me.toLowerCase());
  await Promise.all(
    others.map(async (n) => {
      const machine = n.label || n.host;
      if (n.online === false) return void machines.push({ machine, host: n.host, ok: false, why: "off" });
      try {
        const r = (await peerFetch(n.host, `/peer/talos-get?path=${encodeURIComponent(path)}`, { timeoutMs: 12_000, lanOnly: true })) as { entries?: HubEntry[]; total?: number; claude?: number };
        if (!Array.isArray(r?.entries)) return void machines.push({ machine, host: n.host, ok: false, why: "on a version without the Hub history" });
        parts.push({ host: n.host, machine, entries: r.entries });
        claude += Number(r.claude) || 0;
        machines.push({ machine, host: n.host, ok: true, total: Number(r.total) || r.entries.length });
      } catch (e) {
        const m = (e as Error).message || "";
        machines.push({ machine, host: n.host, ok: false, why: /doesn't answer your other machines|403/i.test(m) ? "set not to answer your other machines (Projects → Replies from my other machines)" : /404|not found|unknown/i.test(m) ? "on a version without the Hub history" : "couldn't be reached on the local network" });
      }
    }),
  );
  const entries = mergeHistories(parts, { ...o, limit });
  return { entries, total: machines.reduce((s, m) => s + (m.total ?? 0), 0), claude, machines };
}
