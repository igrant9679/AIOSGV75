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

const FILE = path.join(process.cwd(), "data", "hub-history.json");

async function readAll(): Promise<HubEntry[]> {
  try {
    const j = JSON.parse(await fsp.readFile(FILE, "utf8"));
    return Array.isArray(j) ? (j as HubEntry[]) : [];
  } catch {
    return [];
  }
}

async function writeAll(entries: HubEntry[]): Promise<void> {
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(entries), "utf8");
  for (let i = 0; i < 5; i++) {
    try {
      await fsp.rename(tmp, FILE);
      return;
    } catch (e) {
      if (i === 4) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
      await new Promise((r) => setTimeout(r, 60 * (i + 1)));
    }
  }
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
  const changed = new Map<string, HubEntry>();
  for (const e of all) {
    const f = fillFromJobs(e, jobs, now);
    if (f) changed.set(e.id, f);
  }
  if (!changed.size) return;
  await change((cur) => ({ all: cur.map((e) => changed.get(e.id) ?? e), out: null }));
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

export async function historyView(o: { q?: string; route?: string; channel?: string; since?: number | null; who?: string; limit?: number }): Promise<{ entries: HubEntry[]; total: number }> {
  await fillIn().catch(() => {});
  const all = await readAll();
  const visible = o.who === undefined ? all : all.filter((e) => (e.by ?? "owner") === o.who);
  return { entries: searchHistory(all, o), total: visible.length };
}

type Query = { q?: string; route?: string; channel?: string; since?: number | null; who?: string; limit?: number };

/** The machine's own clock and time zone, so whoever reads it (Fleet's model too) needn't work it out. */
export const whenOf = (t: number) => new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Rule 160: the history of every machine in one list. This machine's, plus each other machine that is on, asked over
 * the LAN only (peer link, its own "replies from my other machines" setting applies). A machine that can't be asked,
 * or is on a version without the history, is named in `machines` with why. Nothing is copied or kept elsewhere.
 */
export async function fleetHistoryView(o: Query, params: URLSearchParams): Promise<{ entries: HubEntry[]; total: number; machines: HistoryCoverage[] }> {
  const me = os.hostname();
  const [{ clusterStatus }, { peerFetch }] = await Promise.all([import("./cluster"), import("./peer")]);
  const st = await clusterStatus().catch(() => null);
  const nodes = (st?.nodes ?? []) as { host: string; label?: string; online?: boolean; self?: boolean }[];
  const myLabel = nodes.find((n) => n.self)?.label || me;
  const limit = Math.max(1, Math.min(200, o.limit ?? 50));
  const local = await historyView({ ...o, limit });
  const parts: { host: string; machine: string; entries: HubEntry[] }[] = [{ host: me, machine: myLabel, entries: local.entries.map((e) => ({ ...e, when: whenOf(e.at) })) }];
  const machines: HistoryCoverage[] = [{ machine: myLabel, host: me, ok: true, total: local.total }];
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
        const r = (await peerFetch(n.host, `/peer/talos-get?path=${encodeURIComponent(path)}`, { timeoutMs: 12_000, lanOnly: true })) as { entries?: HubEntry[]; total?: number };
        if (!Array.isArray(r?.entries)) return void machines.push({ machine, host: n.host, ok: false, why: "on a version without the Hub history" });
        parts.push({ host: n.host, machine, entries: r.entries });
        machines.push({ machine, host: n.host, ok: true, total: Number(r.total) || r.entries.length });
      } catch (e) {
        const m = (e as Error).message || "";
        machines.push({ machine, host: n.host, ok: false, why: /doesn't answer your other machines|403/i.test(m) ? "set not to answer your other machines (Projects → Replies from my other machines)" : /404|not found|unknown/i.test(m) ? "on a version without the Hub history" : "couldn't be reached on the local network" });
      }
    }),
  );
  const entries = mergeHistories(parts, { ...o, limit });
  return { entries, total: machines.reduce((s, m) => s + (m.total ?? 0), 0), machines };
}
