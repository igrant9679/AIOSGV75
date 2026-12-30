/**
 * Rule 249: what the owner asked for isn't lost when it runs out or fails. Two things did that to the same request on
 * 2026-12-28: a reply that failed had only "Dismiss" on it, and the confirm card made in its place ran out after ten
 * minutes while the owner was reading. (The cards they did answer that week took 7.6 and 7.8 minutes.)
 *
 * - a card says in plain words what it does, from what will really be sent (never from the summary an AI wrote), with
 *   the whole message to read (`cardView`);
 * - ten minutes is how long a spoken "yes" counts (Telegram, JARVIS). After that the card stays on the page with "Do it
 *   now" (`pressUntil`): a day for a message or a new session, whose words mean the same tomorrow, an hour for the rest;
 * - a request that didn't finish can be sent again as it was (`againBody`), and leaves the list once the same words
 *   were sent later (`askedAgain`).
 *
 * Pure and client-safe: no files, no network. Tests: scripts/test-cards.mjs.
 */
import { SESSION_TOOLS, isSessionTool } from "./sessionTools";

const MIN = 60_000;
export const YES_MS = 10 * MIN;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** What a card is about, looked up once when it is made: a session's name instead of its key, the machine it runs on. */
export interface CardAbout {
  title?: string;
  host?: string;
  hostLabel?: string;
}
export interface AnyCard {
  id: string;
  createdAt: number;
  expiresAt: number;
  method: string;
  path: string;
  body?: unknown;
  host: string;
  hostLabel: string;
  summary: string;
  status: string;
  error?: string;
  decidedAt?: number;
  about?: CardAbout;
}
/** Words to read in full: a message, or exactly what a change sends (`quiet`: folded until asked for). */
export interface FullText {
  label: string;
  text: string;
  quiet?: boolean;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/** The body of a card that sends words to a session, starts one, or gives the local model a task; null for any other. */
function request(c: Pick<AnyCard, "method" | "path" | "body">): Record<string, unknown> | null {
  const b = rec(c.body);
  return c.method === "POST" && c.path.split("?")[0] === "/api/hub/sessions" && ["reply", "new", "local"].includes(str(b.action)) && str(b.prompt) ? b : null;
}

/** Until when the owner may still press it on a page. */
export const pressUntil = (c: AnyCard): number => c.createdAt + (request(c) ? DAY : HOUR);

/** "open": a yes counts anywhere. "late": only a press on the card itself. "over": neither. */
export function cardStands(c: AnyCard, now: number): "open" | "late" | "over" {
  if (c.status !== "waiting") return "over";
  return now <= c.expiresAt ? "open" : now < pressUntil(c) ? "late" : "over";
}

/** A request the owner said yes to that couldn't be handed over: it can be tried again for a day (nothing else can: how far it got isn't known). */
export const cardCanRetry = (c: AnyCard, now: number): boolean => c.status === "failed" && !!request(c) && now - (c.decidedAt ?? c.createdAt) < DAY;

// ─── the same request, asked twice ───

export interface Ask {
  words: string;
  /** the session it goes to, when it goes to one */
  key?: string;
  host?: string;
}
const flat = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const SAME_START = 400; // the fleet's own requests share their first two lines ("A read-only look for the owner on this machine…")

/** The same words, to the same place as far as both say where. A short "yes" is only the same in the same session. */
export function sameAsk(a: Ask, b: Ask): boolean {
  if (a.key && b.key && a.key !== b.key) return false;
  if (a.host && b.host && a.host.toLowerCase() !== b.host.toLowerCase()) return false;
  const x = flat(a.words);
  const y = flat(b.words);
  if (!x || !y) return false;
  if (x === y) return x.length >= 40 || (!!a.key && a.key === b.key);
  return x.length >= SAME_START && y.length >= SAME_START && x.slice(0, SAME_START) === y.slice(0, SAME_START);
}
export function cardAsk(c: AnyCard): Ask | null {
  const b = request(c);
  return b ? { words: str(b.prompt), key: str(b.key) || undefined, host: c.about?.host } : null;
}
/** Two cards that ask for the same thing: a request by its words, any other change by exactly what it sends. */
export function sameCard(a: AnyCard, b: AnyCard): boolean {
  const x = cardAsk(a);
  const y = cardAsk(b);
  if (x && y) return sameAsk(x, y);
  return !x && !y && a.method === b.method && a.path === b.path && a.host === b.host && JSON.stringify(a.body ?? null) === JSON.stringify(b.body ?? null);
}

export interface AskJob {
  id: string;
  mode: string;
  status: string;
  host?: string;
  key?: string;
  prompt?: string;
  createdAt?: number;
}
const isAsk = (j: AskJob) => ["reply", "new", "local"].includes(j.mode) && !!j.prompt?.trim();
const askOfJob = (j: AskJob): Ask => ({ words: j.prompt ?? "", key: j.mode === "reply" ? j.key : undefined, host: j.host });
/** Was this asked for after `since`? The later one stands for it, however it went: if it failed too, it shows itself. */
export const askedSince = (a: Ask, since: number, jobs: AskJob[], except?: string): boolean => jobs.some((j) => j.id !== except && isAsk(j) && typeof j.createdAt === "number" && j.createdAt > since && sameAsk(a, askOfJob(j)));
/** The failed requests whose words were sent again later (2026-12-28: one stayed under "Didn't finish" while its second copy ran). */
export function askedAgain(jobs: AskJob[]): Set<string> {
  return new Set(jobs.filter((j) => isAsk(j) && (j.status === "error" || j.status === "expired") && typeof j.createdAt === "number" && askedSince(askOfJob(j), j.createdAt, jobs, j.id)).map((j) => j.id));
}

// ─── what the owner reads ───

const FULL_MAX = 20_000;
const full = (label: string, text: string, quiet?: boolean): FullText => ({ label, text: text.length > FULL_MAX ? `${text.slice(0, FULL_MAX)}\n… and ${(text.length - FULL_MAX).toLocaleString("en-US")} more characters.` : text, ...(quiet ? { quiet: true } : {}) });
const lastPart = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? p;
const short = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

/** What it may do there, in words. */
function mayDo(b: Record<string, unknown>): string {
  if (b.action === "local") return "It has no tools: it only writes an answer.";
  if (b.permit === "plan") return "It proposes a plan and changes nothing.";
  if (b.access !== "edit") return "It reads and answers; it can't change files.";
  return b.permit === "auto" ? "It may change files and run commands." : "It may change files.";
}

/** A message to a Claude session that is open goes INTO its window (rule 59), and there the window decides, not the card. */
const windowRules = (b: Record<string, unknown>) => b.action === "reply" && b.fork !== true && /^claude:/.test(str(b.key)) && "If the session is open in a window, that window's own permissions count instead.";

const ASKER = /^(Claude|Hermes) asks:\s*/;

/** A card as the owner reads it. What it does comes from what will be sent, so a summary that says something else can't mislead. */
export function cardView(c: AnyCard, now: number): { kindLabel: string; title: string; detail: string; machine: string; words: FullText } {
  const asker = ASKER.exec(c.summary)?.[1];
  const b = request(c);
  const stands = cardStands(c, now);
  const failed = c.status === "failed";
  const late = stands === "late" ? `Nobody answered it within ten minutes, so nothing was done. It stays here for ${b ? "a day" : "an hour"}.` : "";
  const kindLabel = failed ? "Couldn't be started" : asker ? `Confirm (${asker})` : "Confirm (Talos / JARVIS)";
  const machine = c.about?.hostLabel ?? c.hostLabel;
  const join = (...x: (string | false | undefined)[]) => x.filter(Boolean).join(" ");
  if (!b) return { kindLabel, title: c.summary.replace(ASKER, ""), detail: late, machine, words: full("Exactly what it sends", `${c.method} ${c.path}${c.body === undefined ? "" : `\n${JSON.stringify(c.body, null, 2)}`}`, true) };
  const tool = isSessionTool(b.tool) ? SESSION_TOOLS[b.tool].label : str(b.tool) || "Claude Code";
  const bot = str(b.bot) && str(b.bot) !== "default" ? ` · ${str(b.bot)}` : "";
  const place = str(b.home) || (str(b.folder) && str(b.folder) !== "~" ? lastPart(str(b.folder)) : "");
  const title = b.action === "reply" ? (c.about?.title ? `Send this to “${short(c.about.title, 90)}”` : "Send this to a session") : b.action === "local" ? "Give this to the local model" : `Start a ${tool}${bot} session${place ? ` in ${place}` : ""}`;
  const detail = failed ? join(c.error?.replace(/^\d{3}:\s*/, ""), !/time[d-]? ?out|aborted|fetch failed/i.test(c.error ?? "") && "Nothing was started.") : join(late, mayDo(b), windowRules(b), str(b.model) && `Model: ${str(b.model)}.`, b.action === "reply" && b.whenFree === true && (b.nextStep === true ? "If that session is at work, it reads this at its next step." : "It goes in when that session is free."));
  return { kindLabel, title, detail, machine, words: full("The message", str(b.prompt)) };
}

// ─── a request that didn't finish ───

export interface FailedAsk extends AskJob {
  tool?: string;
  cwd?: string;
  project?: string;
  access?: string;
  permit?: string;
  model?: string;
  web?: boolean;
  bot?: string;
  agent?: string;
  forkAsked?: boolean;
  answers?: number;
  collect?: boolean;
  dispatch?: string;
  origin?: string;
  requestedBy?: string;
  movedTo?: string;
  againAs?: string;
  isolated?: boolean;
  door?: boolean;
  group?: string;
  denyTools?: string[];
  attachments?: string[];
  outputsTitle?: string;
  outputsGroup?: string;
  startedAt?: number;
  finishedAt?: number;
  progress?: unknown;
  liveKey?: string;
  reply?: string;
  error?: string;
}

/**
 * What to send to do a failed request again, exactly as it was asked; null when it isn't the owner's plain request: a
 * project run, a Work task, a team or an agent keeps its own count and tries again by itself, a request another
 * machine sent is on that machine's Board, and attached files may be gone.
 */
export function againBody(j: FailedAsk): Record<string, unknown> | null {
  if (!isAsk(j) || (j.status !== "error" && j.status !== "expired")) return null;
  if (j.origin && !["you", "talos", "hermes"].includes(j.origin)) return null;
  if (j.requestedBy || j.movedTo || j.againAs || j.isolated || j.door || j.group || j.denyTools?.length || j.attachments?.length || j.outputsTitle || j.outputsGroup) return null;
  if (j.mode === "reply" ? !j.key : j.mode === "new" && !j.cwd) return null;
  return {
    mode: j.mode,
    prompt: j.prompt,
    access: j.access === "edit" ? "edit" : "answer",
    ...(j.mode === "reply" ? { key: j.key, ...(j.forkAsked ? { fork: true } : { whenFree: true, same: true }), ...(typeof j.answers === "number" ? { answers: j.answers } : {}) } : { host: j.host, folder: j.cwd, tool: j.tool }),
    ...(j.permit ? { permit: j.permit } : {}),
    ...(j.model ? { model: j.model } : {}),
    ...(typeof j.web === "boolean" ? { web: j.web } : {}),
    ...(j.bot ? { bot: j.bot } : {}),
    ...(j.agent ? { agent: j.agent } : {}),
    ...(j.project ? { project: j.project } : {}),
    ...(j.collect ? { collect: true } : {}),
    ...(j.dispatch ? { dispatch: j.dispatch } : {}),
  };
}

/** It ended before the tool did anything: started, over within seconds, and not a word or a step came from it. */
export const nothingDone = (j: FailedAsk): boolean => j.status === "error" && typeof j.startedAt === "number" && typeof j.finishedAt === "number" && j.finishedAt - j.startedAt < 5000 && !j.progress && !j.liveKey && !j.reply;

/** The longest message that travels in a link to the Sessions page, ready to be changed (components/hub/SessionsSection.tsx). */
export const PREFILL_MAX = 4000;
export const changeItHref = (j: FailedAsk): string | null => (j.mode === "reply" && j.key && j.prompt && j.prompt.length <= PREFILL_MAX ? `/sessions?session=${encodeURIComponent(j.key)}&prompt=${encodeURIComponent(j.prompt)}` : null);
