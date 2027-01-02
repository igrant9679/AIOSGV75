/**
 * The Hub's history (rule 158): every question asked in the Hub, which way it went, the answer and any card, kept on
 * the machine that answered (data/hub-history.json, lib/hubHistory.ts). Pure, so scripts/test-hub-history.mjs runs it
 * without a build: cleaning what the page sends, filling in an Agent answer from its job, and searching.
 */

export type HubWay = "fleet" | "agent" | "chat";
/** where a question was asked other than the Hub (rule 159): Talos on Telegram, JARVIS, the Claude connector */
export type HubChannel = "telegram" | "jarvis" | "connector" | "hermes";
export const CHANNEL_NAME: Record<HubChannel, string> = { telegram: "Telegram", jarvis: "JARVIS", connector: "Claude connector", hermes: "Hermes" };
export const cleanChannel = (v: unknown): HubChannel | undefined => (v === "telegram" || v === "jarvis" || v === "connector" || v === "hermes" ? v : undefined);

export interface HubCard {
  id: string;
  text: string;
  state?: string;
}
export interface HubJob {
  id: string;
  machine: string;
  status: string;
  key?: string;
  /** Hermes at the front door answers it (lib/hubTalkRules.ts TalkJob) */
  door?: { who: string; label: string; on: string; from: number };
}
export interface HubGroupItem {
  jobId: string;
  machine: string;
  status: string;
  text?: string;
  key?: string;
}

export interface HubEntry {
  id: string;
  at: number;
  updatedAt: number;
  q: string;
  route: HubWay;
  /** who answered: "answered by Claude", "Claude Code · answer only", "Daedalus" */
  via?: string;
  answer: string;
  card?: HubCard;
  job?: HubJob;
  group?: { id: string; items: HubGroupItem[] };
  /** a team member's id (rule 145); absent = the owner */
  by?: string;
  /** asked through the web front */
  web?: boolean;
  /** asked outside the Hub (rule 159); absent = the Hub */
  channel?: HubChannel;
  /** the machine that keeps it: added when the history is read across machines (rule 160), never stored */
  host?: string;
  machine?: string;
  /** the machine's local time of `at`, added when read */
  when?: string;
}

/** How each machine answered a read across machines (rule 160). */
export interface HistoryCoverage {
  machine: string;
  host: string;
  ok: boolean;
  total?: number;
  why?: string;
}

/**
 * Entries from several machines into one list: tagged with their machine, ranked as one search, and the same entry
 * never twice (a machine answering for itself through another is counted once).
 */
export function mergeHistories(parts: { host: string; machine: string; entries: HubEntry[] }[], o: { q?: string; route?: string; channel?: string; mine?: boolean; since?: number | null; who?: string; limit?: number }): HubEntry[] {
  const seen = new Set<string>();
  const all: HubEntry[] = [];
  for (const p of parts)
    for (const e of p.entries) {
      const k = `${p.host.toLowerCase()}|${e.id}`;
      if (seen.has(k)) continue;
      seen.add(k);
      all.push({ ...e, host: p.host, machine: p.machine });
    }
  return searchHistory(all, o);
}

/** What a job looks like for filling in an answer (lib/sessionActions.ts SessionJob). */
export interface JobLike {
  id: string;
  status: string;
  reply?: string;
  error?: string;
  resultKey?: string;
  movedTo?: string;
  movedToLabel?: string;
}

export const KEEP = 600;
export const KEEP_DAYS = 365;
export const Q_MAX = 4000;
export const ANSWER_MAX = 40_000;
const ENDED = ["done", "error", "expired"];

/** cut at a limit, and it says so (rule 388) */
const s = (v: unknown, max: number) => { const t = String(v ?? ""); return t.length > max ? `${t.slice(0, max - 1).replace(/\s+\S{0,40}$/, "")}…` : t; };
const one = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const isId = (v: unknown, max = 64): v is string => typeof v === "string" && /^[\w:.-]{2,}$/.test(v) && v.length <= max;

function cleanCard(raw: unknown): HubCard | undefined {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (!isId(r.id)) return undefined;
  return { id: r.id, text: s(r.text, 2000), ...(r.state ? { state: one(r.state, 200) } : {}) };
}
function cleanJob(raw: unknown): HubJob | undefined {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (!isId(r.id)) return undefined;
  const d = (r.door ?? {}) as Record<string, unknown>;
  const door = typeof d.on === "string" && d.on && Number.isFinite(d.from) ? { who: one(d.who, 60), label: one(d.label, 60), on: one(d.on, 140), from: Number(d.from) } : undefined;
  return { id: r.id, machine: one(r.machine, 60), status: one(r.status, 20) || "sent", ...(isId(r.key, 300) ? { key: r.key } : {}), ...(door ? { door } : {}) };
}
function cleanGroup(raw: unknown): HubEntry["group"] {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (!isId(r.id) || !Array.isArray(r.items)) return undefined;
  const items = r.items
    .slice(0, 40)
    .map((x) => {
      const i = (x ?? {}) as Record<string, unknown>;
      if (!isId(i.jobId)) return null;
      return { jobId: i.jobId, machine: one(i.machine, 60), status: one(i.status, 20) || "sent", ...(i.text ? { text: s(i.text, 4000) } : {}), ...(isId(i.key, 300) ? { key: i.key } : {}) };
    })
    .filter((x): x is HubGroupItem => !!x);
  return items.length ? { id: r.id, items } : undefined;
}

/** A new entry from what the page sent; null when there is no question. */
export function newEntry(raw: unknown, id: string, now: number, who?: { by?: string; web?: boolean; channel?: HubChannel }): HubEntry | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const q = s(r.q, Q_MAX).trim();
  if (!q) return null;
  const route: HubWay = r.route === "fleet" || r.route === "agent" ? r.route : "chat";
  const e: HubEntry = { id, at: now, updatedAt: now, q, route, answer: s(r.answer, ANSWER_MAX) };
  return applyPatch(e, r, now, who);
}

/** The fields the page may change on its own entry: the answer as it arrives, the card's state, the job's progress. */
export function applyPatch(e: HubEntry, raw: unknown, now: number, who?: { by?: string; web?: boolean; channel?: HubChannel }): HubEntry {
  const r = (raw ?? {}) as Record<string, unknown>;
  const out: HubEntry = { ...e, updatedAt: now };
  if (typeof r.answer === "string") out.answer = s(r.answer, ANSWER_MAX);
  if (typeof r.via === "string") out.via = one(r.via, 160);
  if (r.card !== undefined) out.card = cleanCard(r.card) ?? out.card;
  // null: it was answered another way, so what becomes of that job says nothing about this question any more (rule 385)
  if (r.job === null) delete out.job;
  else if (r.job !== undefined) out.job = cleanJob(r.job) ?? out.job;
  if (r.group !== undefined) out.group = cleanGroup(r.group) ?? out.group;
  if (who?.by && who.by !== "owner") out.by = who.by;
  if (who?.web) out.web = true;
  if (who?.channel) out.channel = who.channel;
  return out;
}

/**
 * What a question's entry says once it was handed to a machine, or to several (rule 385): the server writes it, for the page that asked may
 * be gone by then. `as`: the page's own words for it.
 */
export function startedSays(r: { job?: { id?: string; status?: string; error?: string }; group?: string; started?: { label: string; job: { id: string; status: string } }[] }, as: unknown): Record<string, unknown> {
  const a = (as ?? {}) as Record<string, unknown>;
  const via = typeof a.via === "string" ? { via: a.via } : {};
  if (r.started) return r.started.length ? { answer: `Sent to ${r.started.length} machine${r.started.length === 1 ? "" : "s"}: ${r.started.map((x) => x.label).join(", ")}.`, ...via, group: { id: r.group, items: r.started.map((x) => ({ jobId: x.job.id, machine: x.label, status: x.job.status })) } } : { answer: "No machine could take it." };
  if (!r.job?.id || r.job.status === "error") return { answer: r.job?.error || "It couldn't be started." };
  return { answer: s(a.text, 400), ...via, job: { id: r.job.id, machine: a.machine, status: r.job.status, door: a.door } };
}

/** Follow a job that moved to another machine (rule 115), at most a few hops. */
function follow(id: string, jobs: JobLike[]): { job?: JobLike; machine?: string } {
  let job = jobs.find((j) => j.id === id);
  let machine: string | undefined;
  for (let i = 0; job?.movedTo && i < 4; i++) {
    machine = job.movedToLabel ?? machine;
    job = jobs.find((j) => j.id === job!.movedTo);
  }
  return { job, machine };
}

/**
 * An Agent answer that came in after the page was closed: fill it in from the job. Returns the entry changed, or null
 * when there was nothing new.
 */
export function fillFromJobs(e: HubEntry, jobs: JobLike[], now: number): HubEntry | null {
  let changed = false;
  const out: HubEntry = { ...e };
  if (e.job && !ENDED.includes(e.job.status)) {
    const { job, machine } = follow(e.job.id, jobs);
    if (job && (ENDED.includes(job.status) || job.status !== e.job.status)) {
      out.job = { ...e.job, id: job.id, status: job.status, ...(machine ? { machine } : {}), ...(job.resultKey ? { key: job.resultKey } : {}) };
      if (job.status === "done") out.answer = s(job.reply || "(finished, no text reply)", ANSWER_MAX);
      else if (ENDED.includes(job.status)) out.answer = `It didn't finish: ${one(job.error ?? job.status, 400)}`;
      changed = true;
    }
  }
  if (e.group && e.group.items.some((i) => !ENDED.includes(i.status))) {
    const items = e.group.items.map((it) => {
      if (ENDED.includes(it.status)) return it;
      const job = jobs.find((j) => j.id === it.jobId);
      if (!job || job.status === it.status) return it;
      changed = true;
      return { ...it, status: job.status, ...(job.resultKey ? { key: job.resultKey } : {}), text: job.status === "done" ? s(job.reply || "finished", 4000) : ENDED.includes(job.status) ? one(job.error ?? job.status, 400) : it.text };
    });
    out.group = { ...e.group, items };
  }
  if (!changed) return null;
  out.updatedAt = now;
  return out;
}

/** Newest first, cut to KEEP entries and KEEP_DAYS. */
export function trim(entries: HubEntry[], now: number): HubEntry[] {
  return [...entries]
    .filter((e) => now - e.at <= KEEP_DAYS * 86_400_000)
    .sort((a, b) => b.at - a.at)
    .slice(0, KEEP);
}

/** Everything an entry says, for searching. */
export function entryText(e: HubEntry): string {
  return [e.q, e.channel ? CHANNEL_NAME[e.channel] : "", e.answer, e.via ?? "", e.card?.text ?? "", e.job?.machine ?? "", ...(e.group?.items ?? []).map((i) => `${i.machine} ${i.text ?? ""}`)].join("\n").toLowerCase();
}

/** Days ("7d"), hours ("24h") or a bare number of days; null = no limit. */
export function cleanSince(raw: unknown, now: number): number | null {
  const m = /^(\d{1,3})\s*([dh]?)$/i.exec(String(raw ?? "").trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!n) return null;
  return now - n * (m[2].toLowerCase() === "h" ? 3_600_000 : 86_400_000);
}

/**
 * Search: every word must appear (in the question, the answer or who answered); words in the question rank first.
 * `who` limits it to one person's entries (a team member sees only their own). `mine` leaves out what Claude sessions asked through
 * the connector (rule 317), but never from a search: whoever looks for words wants them wherever they are.
 */
export function searchHistory(entries: HubEntry[], o: { q?: string; route?: string; channel?: string; mine?: boolean; since?: number | null; who?: string; limit?: number } = {}): HubEntry[] {
  const words = String(o.q ?? "")
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((w) => w.length > 1 || /^\d$/.test(w));
  // a number is meant whole: "machine 3" isn't machine 13
  const has = (t: string, w: string) => (/^\d+$/.test(w) ? ((t.match(/\d+/g) ?? []) as string[]).includes(w) : t.includes(w));
  const route = o.route === "fleet" || o.route === "agent" || o.route === "chat" ? o.route : null;
  const limit = Math.max(1, Math.min(200, o.limit ?? 50));
  const hits = entries.filter((e) => {
    if (route && e.route !== route) return false;
    if (o.channel && (o.channel === "hub" ? !!e.channel : e.channel !== o.channel)) return false;
    if (o.mine && !words.length && e.channel === "connector") return false;
    if (o.since && e.at < o.since) return false;
    if (o.who !== undefined && (e.by ?? "owner") !== o.who) return false;
    if (!words.length) return true;
    const t = entryText(e);
    return words.every((w) => has(t, w));
  });
  if (!words.length) return hits.sort((a, b) => b.at - a.at).slice(0, limit);
  const score = (e: HubEntry) => words.filter((w) => has(e.q.toLowerCase(), w)).length;
  return hits.sort((a, b) => score(b) - score(a) || b.at - a.at).slice(0, limit);
}

/** A card's state after the owner answered it (lib/talos.ts confirmCard), for every entry that showed it. */
export function withCardState(entries: HubEntry[], cardId: string, state: string, now: number): HubEntry[] | null {
  if (!entries.some((e) => e.card?.id === cardId && e.card.state !== state)) return null;
  return entries.map((e) => (e.card?.id === cardId ? { ...e, card: { ...e.card, state: one(state, 200) }, updatedAt: now } : e));
}

/** One line for a list: the answer's first words, or where it stands. */
export function entryLine(e: HubEntry): string {
  if (e.group) {
    const done = e.group.items.filter((i) => i.status === "done").length;
    return `${done} of ${e.group.items.length} machines answered`;
  }
  if (e.job && !ENDED.includes(e.job.status)) return `Still ${e.job.status} on ${e.job.machine}`;
  const a = e.answer.replace(/[#*_`>|]/g, "").replace(/\s+/g, " ").trim();
  if (a) return a.slice(0, 200);
  if (e.card) return e.card.state ? `Card: ${e.card.state}` : "A card waited for your yes";
  return "No answer was kept";
}
