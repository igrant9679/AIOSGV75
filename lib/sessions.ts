import fs from "fs";
import { productName } from "./netSettings";
import fsp from "fs/promises";
import path from "path";
import os from "os";
import crypto from "crypto";
import { newestExtra, parseClaudeLimit, type ClaudeLimitHit } from "./accountUsage";
import {
  UNSORTED,
  desktopAppTitles,
  folderProject,
  inferWorkDir,
  tallyDirs,
  jobTitle,
  pathsIn,
  prettyProject,
  readJobDefs,
  type ProjectSource,
  type TitleSource,
} from "./projectNames";
import { codexHead, codexOpen, isStepResult, overCodex } from "./codexFile";
import { asksOn, CODEX_ASKS, CODEX_ASKS_ON, codexHelper, codexSaid, codexWrote, directStatus, type DirectSession, type DirectTurn } from "./directRules";
import { isProjectDirOf, livesIn } from "./folderRules";
import { geminiFiles, readGemini } from "./geminiChats";
import { launchSurface } from "./launchSurface";
import { askFromTool } from "./needsYouRules";
import { switchOf } from "./planUseRules";
import { readNames } from "./sessionNaming";
import { splitAcpId, type SessionTool } from "./sessionTools";
import { hermesHasModel, hermesInstalled, hermesSessions } from "./hermesSessions";
import { abacusAccount, abacusBin, abacusCredits, abacusReady, abacusSessions } from "./abacusSessions";
import { listAcpSessions } from "./acpStore";
import { renameOver } from "./safeWrite";
import { readZcode, zcodeSessions } from "./zcodeSessions";
import { readOn, rests } from "./growingFile";
import { freshClock, isVaultErrand, markLine, workDays, type WorkClock, type WorkDays } from "./workHoursRules";
import { vaultInfo } from "./vault";

/**
 * Native session reader — the "capture" layer of the second brain. Reads the
 * sessions that Claude Code, Codex and Hermes keep on THIS machine, including
 * sessions that never went through Mission Control (terminal, desktop app,
 * IDE). Read-only: nothing here writes to ~/.claude, ~/.codex or Hermes's home.
 *
 *   Claude Code  ~/.claude/projects/<encoded-cwd>/<session-id>.jsonl
 *                ~/.claude/sessions/<pid>.json   (one per open process: status)
 *   Codex        ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl(.zst)
 *                ~/.codex/session_index.jsonl  (thread titles)
 *   Hermes       <hermes home>/state.db — a database, not files, so it is
 *                queried fresh each time instead of going through the file
 *                cache below (lib/hermesSessions.ts)
 *   Gemini CLI   ~/.gemini/tmp/<project>/chats/session-*.jsonl (lib/geminiChats.ts, rule 361)
 *   ZCode        ~/.zcode/cli/db/db.sqlite, a database (lib/zcodeSessions.ts, rule 361)
 *
 * The list of tools, their labels and commands is lib/sessionTools.ts.
 *
 * Claude history can run to gigabytes, so summaries are cached by
 * path + mtime + size in data/sessions-cache.json (derived, per-machine,
 * rebuildable — unlike the data/*.json sources of truth, a stale read is
 * impossible because the key changes whenever the file does). Each request
 * parses newest-first within a time budget; anything left over appears as a
 * lightweight "indexing" stub and is picked up by the next request.
 *
 * Credentials are never read: only ~/.claude.json's account label, never
 * ~/.claude/.credentials.json; from ~/.codex/auth.json only the account's id is taken (codexAccount below).
 */

export type { SessionTool } from "./sessionTools";
export type SessionStatus = "running" | "waiting" | "idle" | "ended";

export interface SessionSummary {
  key: string; // `${tool}:${id}`
  id: string;
  tool: SessionTool;
  title: string;
  cwd: string;
  project: string; // basename of cwd
  host: string;
  startedAt: number;
  updatedAt: number;
  userTurns: number;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  model?: string;
  /** Hermes: the Bot (profile) it belongs to; unset = the default profile (lib/hermesBots.ts) */
  bot?: string;
  origin?: string; // claude-desktop, sdk-cli, Codex Desktop, …
  /** cleaned first human prompt (also used to recognize Mission Control jobs) */
  firstPrompt?: string;
  /** Hermes: a front-door conversation, asked in the Hub (rule 208) */
  hub?: boolean;
  /** names recorded in the session file itself */
  aiTitle?: string;
  customTitle?: string;
  /** folders this session read or edited, with counts (cache only — see projectNames.tallyDirs) */
  touchedDirs?: [string, number][];
  /** where `project` / `title` came from — see lib/projectNames.ts */
  projectSource?: ProjectSource;
  titleSource?: TitleSource;
  /** the folder behind `project`, when there is one */
  folder?: string;
  /** desktop app only: when you last had this session open */
  lastOpenedAt?: number;
  /** hidden from the Projects page by you (data/session-names.json) */
  hidden?: boolean;
  status: SessionStatus;
  indexing?: boolean; // true = stub, full parse still pending
}

export interface SubscriptionMeter {
  id: string;
  tool: SessionTool | "kimi" | "gemini";
  label: string;
  plan?: string;
  /** 0-100 when the tool reports it; undefined = no limit data available */
  usedPercent?: number;
  windowLabel?: string;
  resetsAt?: number;
  /** every limit the tool tells about, each with when it was seen (rule 277); usedPercent is the fullest one */
  windows?: import("./planUseRules").PlanWindow[];
  /** rule 378: what happens past the plan's limit, and whether that is charged now */
  extra?: import("./planUseRules").ExtraUse;
  /** tokens used in the trailing 5 hours / 7 days (from local sessions) */
  tokens5h: number;
  tokens7d: number;
  status: "ok" | "near" | "limited" | "unknown" | "not_set_up";
  note: string;
  observedAt?: number;
  /**
   * Which login this is, as a short fingerprint (a hash of the account id, never the email), so
   * meters from different machines on the same account can be added up (lib/accountUsage.ts).
   */
  account?: string;
  /** the account's display name, for Fleet → Accounts */
  accountLabel?: string;
  /** Claude (rule 256) and Codex (rule 267): its sign-in can't be used on this machine, so none of its work is sent here meanwhile */
  signIn?: "out" | "failing";
}

const HOME = os.homedir();
const CLAUDE_PROJECTS = path.join(HOME, ".claude", "projects");
// GLM runs (Claude Code on Z.ai's Coding Plan, lib/glm.ts) keep their transcripts in their own config folder
const GLM_PROJECTS = path.join(process.cwd(), "data", "glm-claude", "projects");
const CLAUDE_LIVE = path.join(HOME, ".claude", "sessions");
const CLAUDE_JSON = path.join(HOME, ".claude.json");
const CODEX_SESSIONS = path.join(HOME, ".codex", "sessions");
const CODEX_INDEX = path.join(HOME, ".codex", "session_index.jsonl");
const CACHE_FILE = path.join(process.cwd(), "data", "sessions-cache.json");
const CACHE_VERSION = 9; // bump when parsing changes, so cached summaries are re-read
const PARSE_BUDGET_MS = 6_000;
const RUNNING_WINDOW_MS = 3 * 60_000;

interface CachedEntry {
  sig: string; // mtimeMs:size
  summary: Omit<SessionSummary, "status" | "host">;
  /** codex only: the newest rate-limit snapshot seen in this file */
  rateLimits?: CodexRateLimits;
  /** codex, gemini: a turn started and never completed/aborted */
  openTurn?: boolean;
  /** rule 361: …and one of its steps has no result yet */
  pending?: true;
  /** …that step is a question of its own, standing in its window */
  asking?: { at: number; text: string; options: string[] };
  /** how its last turn ended, until the next one begins */
  last?: DirectTurn;
  /** that it ended is a guess from a pause (Gemini CLI) */
  unsure?: true;
  /** a conversation of one of Codex's own helpers: kept so it isn't read again, and never listed */
  helper?: true;
  /** usage samples for trailing-window meters: [ts, tokens] */
  samples?: [number, number][];
  /** claude / glm: read since rule 248, so `summary.cwd` is where the session lives now, not where it began */
  lives?: true;
  /** claude / glm: read since a slash command counts as a prompt (rule 351) */
  cmds?: true;
  /** claude only: the newest "you've hit your limit" line in this file */
  limitHit?: ClaudeLimitHit;
  /** in which hours it was at work (rule 331); none: read before that rule, and it waits for measureOlder */
  days?: WorkDays;
}

interface CodexRateLimits {
  ts: number;
  plan?: string;
  primary?: { used_percent: number; window_minutes: number; resets_at: number } | null;
  secondary?: { used_percent: number; window_minutes: number; resets_at: number } | null;
  reached?: string | null;
}

interface CacheFile {
  v: number;
  entries: Record<string, CachedEntry>;
}

let parsing: Promise<void> | null = null;

async function readCache(): Promise<CacheFile> {
  try {
    const c = JSON.parse(await fsp.readFile(CACHE_FILE, "utf8")) as CacheFile;
    if (c.v === CACHE_VERSION && c.entries) return c;
  } catch {
    /* first run or corrupt — rebuild */
  }
  return { v: CACHE_VERSION, entries: {} };
}

/**
 * Merge this pass's results into whatever is on disk NOW, then swap the file
 * in atomically. Route handlers can run as separate module instances (see
 * AGENTS.md rule 1), so two parse passes may overlap; merging keeps one from
 * erasing the other's work.
 */
async function mergeCache(updates: Record<string, CachedEntry>, removed: string[]): Promise<void> {
  const disk = await readCache();
  Object.assign(disk.entries, updates);
  for (const k of removed) delete disk.entries[k];
  await fsp.mkdir(path.dirname(CACHE_FILE), { recursive: true });
  const tmp = `${CACHE_FILE}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(disk), "utf8");
  try {
    await renameOver(tmp, CACHE_FILE);
  } catch {
    await fsp.unlink(tmp).catch(() => {}); // another pass won the race; its data is a superset next time
  }
}

// ─── file discovery ───

interface Found {
  file: string;
  tool: SessionTool;
  sig: string;
  mtimeMs: number;
}

async function statSig(file: string): Promise<{ sig: string; mtimeMs: number } | null> {
  try {
    const s = await fsp.stat(file);
    return { sig: `${Math.round(s.mtimeMs)}:${s.size}`, mtimeMs: s.mtimeMs };
  } catch {
    return null;
  }
}

async function findClaudeFiles(root = CLAUDE_PROJECTS, tool: SessionTool = "claude"): Promise<Found[]> {
  const out: Found[] = [];
  let dirs: string[] = [];
  try {
    dirs = await fsp.readdir(root);
  } catch {
    return out;
  }
  for (const d of dirs) {
    let names: string[] = [];
    try {
      names = await fsp.readdir(path.join(root, d));
    } catch {
      continue;
    }
    for (const n of names) {
      if (!n.endsWith(".jsonl")) continue;
      const file = path.join(root, d, n);
      const st = await statSig(file);
      if (st) out.push({ file, tool, ...st });
    }
  }
  return out;
}

async function walk(dir: string): Promise<string[]> {
  let entries: fs.Dirent[] = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else if (/^rollout-.*\.jsonl(\.zst)?$/.test(e.name)) out.push(p);
  }
  return out;
}

async function findCodexFiles(): Promise<Found[]> {
  const out: Found[] = [];
  for (const file of await walk(CODEX_SESSIONS)) {
    const st = await statSig(file);
    if (st) out.push({ file, tool: "codex", ...st });
  }
  return out;
}

async function findGeminiFiles(): Promise<Found[]> {
  const files = await geminiFiles();
  if (!files.length) return [];
  // the ones Daedalus itself began over ACP are listed as its own (lib/acpStore.ts)
  const ours = new Set(listAcpSessions().map((a) => splitAcpId(a.key.slice("acp:".length))?.sessionId.slice(0, 8)));
  const out: Found[] = [];
  for (const file of files) {
    const st = ours.has(/([0-9a-f]{8})\.jsonl?$/i.exec(file)?.[1]) ? null : await statSig(file);
    if (st) out.push({ file, tool: "gemini", ...st });
  }
  return out;
}

// ─── helpers ───

function projectOf(cwd: string): string {
  if (!cwd) return "(no folder)";
  const trimmed = cwd.replace(/[\\/]+$/, "");
  // Sessions started in a user's home folder aren't a project — say so.
  const home = trimmed.match(/[\\/](?:Users|home)[\\/]([^\\/]+)$/i);
  if (home) return `Home folder (${home[1]})`;
  const base = path.basename(trimmed);
  return base || cwd;
}

function codexPlanName(plan?: string): string | undefined {
  if (!plan) return undefined;
  const known: Record<string, string> = { prolite: "Pro Lite", pro: "Pro", plus: "Plus", team: "Team", business: "Business", enterprise: "Enterprise", free: "Free", edu: "Edu" };
  return known[plan.toLowerCase()] ?? plan;
}

/** Last line of Mission Control's own context preamble (lib/retrieval.ts memoryBlock). */
const MC_PREAMBLE_END = "[OS verbs — include these tags";

/** First line of a human prompt, with injected reminder/context blocks removed. */
function cleanPrompt(text: string): string {
  const stripped = cleanPromptText(text);
  const first =
    stripped
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !/^(#|---|\[.*\]$)/.test(l)) ?? "";
  return first.replace(/^\*\*|\*\*$/g, "").slice(0, 140);
}

/**
 * What a slash command (/watch …, a skill, /loop) and the Claude app's own scheduled task look like in a transcript: their words stand inside tags, as
 * injected context does, so a session begun by one had "no prompt" and was called Untitled, or not listed at all (rule 351). A command that only
 * sets something in the window (/model, /clear) has its NAME first, starts no turn, and is no prompt.
 */
const COMMAND_RE = /^\s*<command-message>[^<]*<\/command-message>\s*<command-name>\s*(\/[^<\s]+)\s*<\/command-name>(?:\s*<command-args>([\s\S]*?)<\/command-args>)?/;
const SCHEDULED_RE = /^\s*<scheduled-task\b([^>]*)>/;
function unwrapped(text: string): string {
  const c = COMMAND_RE.exec(text);
  if (c) return `${c[1]} ${(c[2] ?? "").trim()}`.trim() + text.slice(c[0].length);
  const t = SCHEDULED_RE.exec(text);
  if (!t) return text;
  const name = /\bname="([^"]*)"/.exec(t[1])?.[1].replace(/[-_]+/g, " ").trim();
  return `Scheduled task${name ? `: ${name}` : ""}\n\n${text.slice(t[0].length).replace(/<\/scheduled-task>/, "")}`;
}

/** The whole human prompt with Mission Control's preamble and injected context blocks removed. */
export function cleanPromptText(text: string): string {
  let body = codexSaid(unwrapped(text));
  // Runs launched by Mission Control carry profile/memory/vault context first;
  // the real request starts after the OS-verbs hint line.
  const pre = body.indexOf(MC_PREAMBLE_END);
  if (pre >= 0) {
    const nl = body.indexOf("\n", pre);
    body = nl >= 0 ? body.slice(nl + 1) : "";
  }
  // Injected context blocks (<system-reminder>, Codex's <environment_context>,
  // <recommended_plugins>…): match open/close by tag name so nested tags
  // can't leak, then drop any leftover tag-only lines.
  let stripped = body;
  for (let i = 0; i < 4; i++) {
    const next = stripped.replace(/<([a-z][\w-]*)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi, "");
    if (next === stripped) break;
    stripped = next;
  }
  stripped = stripped
    .split(/\r?\n/)
    .filter((l) => !/^\s*<\/?[a-z][\w-]*[^>]*>\s*$/i.test(l))
    .join("\n")
    .trim();
  return stripped;
}

export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === "object" && "text" in c && typeof (c as { text: unknown }).text === "string" ? (c as { text: string }).text : ""))
      .join("\n");
  }
  return "";
}

function idFromFile(file: string): string {
  const base = path.basename(file).replace(/\.jsonl(\.zst)?$/, "");
  const m = base.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  return m ? m[1] : base;
}

// ─── Claude parser ───

const CLAUDE_WANTED = ['"type":"user"', '"type":"assistant"', '"type":"ai-title"', '"type":"custom-title"'];

/** What a transcript's lines add up to; kept between two readings of the same file (rule 287). */
interface ClaudeSums {
  cwds: Set<string>;
  firstPrompt: string;
  /** the slash command that was the last prompt: /loop writes the same one down at every round */
  command?: string;
  aiTitle: string;
  customTitle: string;
  startedAt: number;
  updatedAt: number;
  userTurns: number;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  model?: string;
  origin?: string;
  seen: Set<string>;
  samples: [number, number][];
  touched: string[];
  limitHit?: ClaudeLimitHit;
  work: WorkClock;
}
const freshSums = (): ClaudeSums => ({ cwds: new Set(), firstPrompt: "", aiTitle: "", customTitle: "", startedAt: 0, updatedAt: 0, userTurns: 0, tokensIn: 0, tokensOut: 0, tokensCached: 0, seen: new Set(), samples: [], touched: [], work: freshClock() });

function addLine(s: ClaudeSums, line: string): void {
  // Tool results are user-typed lines carrying file dumps — skip the parse.
  const isUserLine = line.includes('"type":"user"') && !line.includes('"type":"assistant"');
  if (isUserLine && (line.includes('"toolUseResult"') || line.includes('"sourceToolAssistantUUID"'))) return;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return;
  }
  const type = o.type;
  if (type === "ai-title" && typeof o.aiTitle === "string") {
    s.aiTitle = o.aiTitle;
    return;
  }
  if (type === "custom-title" && typeof o.customTitle === "string") {
    s.customTitle = o.customTitle;
    return;
  }
  if (o.isSidechain) return;
  const ts = typeof o.timestamp === "string" ? Date.parse(o.timestamp) : 0;
  if (ts) {
    if (!s.startedAt || ts < s.startedAt) s.startedAt = ts;
    if (ts > s.updatedAt) s.updatedAt = ts;
    markLine(s.work, ts, type === "assistant" && !o.isApiErrorMessage ? "work" : "other");
  }
  if (typeof o.cwd === "string" && o.cwd) s.cwds.add(o.cwd);
  if (!s.origin && typeof o.entrypoint === "string") s.origin = o.entrypoint;
  const msg = o.message as { role?: string; content?: unknown; usage?: Record<string, number>; model?: string; id?: string } | undefined;
  // "You've hit your session limit · resets 6:10pm (America/New_York)": the only limit Claude Code records
  if (o.error === "rate_limit" && o.isApiErrorMessage && ts && (!s.limitHit || ts > s.limitHit.ts)) {
    const txt = textOf(msg?.content);
    if (/limit/i.test(txt)) s.limitHit = parseClaudeLimit(txt, ts);
    return;
  }
  if (type === "user" && !o.isMeta && msg) {
    const content = msg.content;
    const isToolResult = Array.isArray(content) && content.some((c) => c && typeof c === "object" && (c as { type?: string }).type === "tool_result");
    if (isToolResult) return;
    const prompt = cleanPrompt(textOf(content));
    if (!prompt) return;
    const command = prompt.startsWith("/") ? prompt : undefined;
    if (command && command === s.command) return; // the next round of a /loop: nobody asked again
    s.command = command;
    s.userTurns++;
    markLine(s.work, ts, "prompt");
    if (!s.firstPrompt) s.firstPrompt = prompt;
    return;
  }
  if (type === "assistant" && Array.isArray(msg?.content) && s.touched.length < 600) {
    // Which folders did this session actually work in? (file tools + shell paths)
    for (const c of msg.content as { type?: string; input?: Record<string, unknown> }[]) {
      if (c?.type !== "tool_use" || !c.input) continue;
      for (const k of ["file_path", "notebook_path", "path"]) {
        const v = c.input[k];
        if (typeof v === "string" && v) s.touched.push(v);
      }
      if (typeof c.input.command === "string") s.touched.push(...pathsIn(c.input.command).slice(0, 6));
    }
  }
  if (type === "assistant" && msg?.usage) {
    const mid = msg.id ?? String(o.requestId ?? "");
    if (mid && s.seen.has(mid)) return; // one API message is written once per content block
    if (mid) s.seen.add(mid);
    const u = msg.usage;
    const inT = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    s.tokensIn += inT;
    s.tokensCached += u.cache_read_input_tokens ?? 0;
    s.tokensOut += u.output_tokens ?? 0;
    if (msg.model && msg.model !== "<synthetic>") s.model = msg.model;
    if (ts) s.samples.push([ts, inT + (u.output_tokens ?? 0)]);
  }
}

async function parseClaude(file: string, tool: SessionTool = "claude"): Promise<CachedEntry["summary"] & { samples: [number, number][]; limitHit?: ClaudeLimitHit; days: WorkDays }> {
  const id = idFromFile(file);
  const sums = await readOn({
    name: "sums",
    file,
    want: CLAUDE_WANTED,
    fresh: freshSums,
    take: addLine,
    done: ({ seen: _seen, command: _command, work, ...s }) => ({ ...s, days: workDays(work), cwds: [...s.cwds], touched: [...s.touched], samples: compactSamples(s.samples) }),
  });
  const { cwds, firstPrompt, aiTitle, customTitle, userTurns, tokensIn, tokensOut, tokensCached, model, origin, samples, touched, limitHit, days } = sums;
  let { startedAt, updatedAt } = sums;

  const st = await statSig(file);
  if (!updatedAt && st) updatedAt = st.mtimeMs;
  if (!startedAt) startedAt = updatedAt;
  const cwd = livesIn(path.basename(path.dirname(file)), cwds, HOME);
  return {
    key: `${tool}:${id}`,
    id,
    tool,
    title: customTitle || aiTitle || firstPrompt || "Untitled session",
    cwd,
    project: projectOf(cwd),
    firstPrompt: firstPrompt || undefined,
    aiTitle: aiTitle || undefined,
    customTitle: customTitle || undefined,
    touchedDirs: tallyDirs(touched),
    startedAt,
    updatedAt,
    userTurns,
    tokensIn,
    tokensOut,
    tokensCached,
    model,
    origin,
    samples,
    limitHit,
    days,
  };
}

/** Bucket usage samples per hour and drop anything older than 8 days. */
function compactSamples(samples: [number, number][]): [number, number][] {
  const cutoff = Date.now() - 8 * 86_400_000;
  const buckets = new Map<number, number>();
  for (const [ts, n] of samples) {
    if (ts < cutoff) continue;
    const h = Math.floor(ts / 3_600_000) * 3_600_000;
    buckets.set(h, (buckets.get(h) ?? 0) + n);
  }
  return [...buckets.entries()].sort((a, b) => a[0] - b[0]);
}

// ─── Codex parser ───

/** What a Codex session's lines add up to; kept between two readings of the same file (rules 287, 361). */
interface CodexSums {
  /** its own first line was read: a session that began as a copy of another has that one's after it */
  met?: true;
  helper?: true;
  id: string;
  cwd: string;
  startedAt: number;
  updatedAt: number;
  firstPrompt: string;
  userTurns: number;
  model?: string;
  origin?: string;
  total?: Record<string, number>;
  rateLimits?: CodexRateLimits;
  openTurn: boolean;
  samples: [number, number][];
  touched: string[];
  work: WorkClock;
  /** the turn under way: since when, its steps without a result, how many it took, the last words said */
  began: number;
  steps: Map<string, { name: string; input: unknown; at: number }>;
  calls: number;
  said: string;
  /** what it asked while it worked on, until somebody says something */
  asks: string;
  /** an error of this turn, in its words */
  wrong: string;
  last?: DirectTurn;
}
type CodexSummary = Pick<CachedEntry, "summary" | "rateLimits" | "samples" | "days" | "pending" | "asking" | "last" | "helper"> & { openTurn: boolean };
const MOST_SAID = 12_000;

function codexSum(s: CodexSums, line: string): void {
  const head = codexHead(line);
  const at = (ts: number) => {
    if (!ts) return;
    if (!s.startedAt || ts < s.startedAt) s.startedAt = ts;
    if (ts > s.updatedAt) s.updatedAt = ts;
    markLine(s.work, ts, s.openTurn ? "work" : "other");
  };
  if (head?.type === "response_item" && isStepResult(head.of)) {
    // what came back can be megabytes of pictures: here only that it came, and when
    at(head.ts);
    const call = /"call_id":"([^"]{1,120})"/.exec(line.slice(0, 600))?.[1];
    if (call && s.steps.has(call)) s.steps.delete(call);
    else if (!call) s.steps.clear();
    return;
  }
  let o: { type?: string; timestamp?: string; payload?: Record<string, unknown> };
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  const ts = o.timestamp ? Date.parse(o.timestamp) : 0;
  at(ts);
  const p = o.payload ?? {};
  if (o.type === "session_meta") {
    if (s.met) return;
    s.met = true;
    if (codexHelper(p)) s.helper = true;
    if (typeof p.id === "string") s.id = p.id;
    if (typeof p.cwd === "string") s.cwd = p.cwd;
    if (typeof p.originator === "string") s.origin = p.originator;
  } else if (o.type === "turn_context") {
    if (typeof p.model === "string") s.model = p.model;
    if (!s.cwd && typeof p.cwd === "string") s.cwd = p.cwd;
  } else if (o.type === "response_item" && p.type === "message" && p.role === "user") {
    const prompt = cleanPrompt(textOf(p.content));
    if (prompt) {
      s.userTurns++;
      markLine(s.work, ts, "prompt");
      if (!s.firstPrompt) s.firstPrompt = prompt;
      if (!s.openTurn) s.began = ts;
      s.asks = "";
    }
  } else if (o.type === "response_item" && p.type === "message" && p.role === "assistant") {
    const t = codexWrote(textOf(p.content).trim());
    if (t) s.said = t.slice(-MOST_SAID);
  } else if (o.type === "response_item" && /call$/.test(String(p.type))) {
    // shell / patch tool calls: arguments (function_call) or input (custom_tool_call)
    const raw = typeof p.arguments === "string" ? p.arguments : typeof p.input === "string" ? p.input : "";
    if (raw && s.touched.length < 600) s.touched.push(...pathsIn(raw).slice(0, 8));
    s.calls++;
    if (p.name === CODEX_ASKS_ON) s.asks = asksOn(raw);
    if (typeof p.call_id === "string") s.steps.set(p.call_id, { name: String(p.name ?? p.type), input: p.name === CODEX_ASKS ? raw : undefined, at: ts });
  } else if (o.type === "event_msg") {
    if (p.type === "task_started") {
      s.openTurn = true;
      s.began = ts;
      s.calls = 0;
      s.said = s.wrong = "";
      s.steps.clear();
      s.last = undefined;
    }
    if (p.type === "error" && typeof p.message === "string") s.wrong = p.message;
    if (p.type === "task_complete" || p.type === "turn_aborted") {
      const own = (p.error as { message?: unknown } | undefined)?.message;
      // an error on the way counts only when nothing was said after all: it tries again by itself
      const wrong = typeof own === "string" ? own : p.type === "task_complete" && s.wrong && !p.last_agent_message ? s.wrong : undefined;
      const text = typeof p.last_agent_message === "string" && p.last_agent_message.trim() ? codexWrote(p.last_agent_message.trim()).slice(-MOST_SAID) || s.said : s.said;
      const stopped = p.type === "turn_aborted" || typeof wrong === "string";
      s.last = { at: ts, ...(s.began ? { began: s.began } : {}), text: typeof wrong === "string" ? wrong.slice(0, 2_000) : stopped ? "" : text, calls: s.calls, ...(stopped ? { stopped: true as const } : {}), ...(s.asks && !stopped ? { asks: s.asks } : {}) };
      s.openTurn = false;
      s.steps.clear();
    }
    if (p.type === "token_count") {
      const info = p.info as { total_token_usage?: Record<string, number>; last_token_usage?: Record<string, number> } | undefined;
      if (info?.total_token_usage) s.total = info.total_token_usage;
      const last = info?.last_token_usage;
      if (last && ts) s.samples.push([ts, (last.input_tokens ?? 0) - (last.cached_input_tokens ?? 0) + (last.output_tokens ?? 0)]);
      const rl = p.rate_limits as Record<string, unknown> | undefined;
      if (rl && ts) {
        s.rateLimits = {
          ts,
          plan: typeof rl.plan_type === "string" ? rl.plan_type : undefined,
          primary: (rl.primary as CodexRateLimits["primary"]) ?? null,
          secondary: (rl.secondary as CodexRateLimits["secondary"]) ?? null,
          reached: (rl.rate_limit_reached_type as string | null) ?? null,
        };
      }
    }
  }
}

function codexSummary(s: CodexSums): CodexSummary {
  const cached = s.total?.cached_input_tokens ?? 0;
  const ask = [...s.steps.values()].reverse().find((x) => x.name === CODEX_ASKS);
  const asked = s.openTurn && ask ? askFromTool("AskUserQuestion", ask.input) : null;
  return {
    summary: {
      key: `codex:${s.id}`,
      id: s.id,
      tool: "codex",
      title: s.firstPrompt || "Untitled session",
      cwd: s.cwd,
      project: projectOf(s.cwd),
      firstPrompt: s.firstPrompt || undefined,
      touchedDirs: tallyDirs(s.touched),
      startedAt: s.startedAt || s.updatedAt,
      updatedAt: s.updatedAt,
      userTurns: s.userTurns,
      tokensIn: Math.max(0, (s.total?.input_tokens ?? 0) - cached),
      tokensOut: s.total?.output_tokens ?? 0,
      tokensCached: cached,
      model: s.model,
      origin: s.origin,
    },
    rateLimits: s.rateLimits,
    ...(s.helper ? { helper: true as const } : {}),
    openTurn: s.openTurn,
    ...(s.openTurn && s.steps.size ? { pending: true as const } : {}),
    ...(asked && ask ? { asking: { at: ask.at, text: asked.text, options: asked.options } } : {}),
    ...(s.last ? { last: { ...s.last } } : {}),
    samples: compactSamples(s.samples),
    days: workDays(s.work),
  };
}

async function parseCodex(file: string): Promise<CodexSummary> {
  const r = await overCodex({
    name: "codex-sums",
    file,
    fresh: (): CodexSums => ({ id: idFromFile(file), cwd: "", startedAt: 0, updatedAt: 0, firstPrompt: "", userTurns: 0, openTurn: false, samples: [], touched: [], work: freshClock(), began: 0, steps: new Map(), calls: 0, said: "", asks: "", wrong: "" }),
    take: (s, line) => (line ? codexSum(s, line) : undefined),
    lastAt: (s) => s.updatedAt,
    done: codexSummary,
  });
  const st = r.summary.updatedAt ? null : await statSig(file);
  if (st) r.summary.updatedAt = r.summary.startedAt = st.mtimeMs;
  return r;
}

/** A conversation of Gemini CLI, as the cache keeps it (rule 361); null when it isn't one of the owner's. */
async function parseGemini(file: string): Promise<(CodexSummary & { unsure?: true }) | null> {
  const s = await readGemini(file, cleanPromptText);
  if (!s) return null;
  const work = freshClock();
  for (const e of s.entries) markLine(work, e.ts, e.kind === "user" ? "prompt" : "work");
  return { summary: directSummary("gemini", s), openTurn: s.open, pending: s.pending || undefined, last: s.last, unsure: s.unsure, samples: compactSamples(s.samples), days: workDays(work) };
}

/** What a session of another program says about itself, in the form every session has here. */
function directSummary(tool: SessionTool, s: DirectSession): CachedEntry["summary"] {
  const firstPrompt = cleanPrompt(s.firstPrompt) || undefined;
  return {
    key: `${tool}:${s.id}`,
    id: s.id,
    tool,
    title: firstPrompt ?? "Untitled session",
    cwd: s.cwd,
    project: projectOf(s.cwd),
    firstPrompt,
    startedAt: s.startedAt,
    updatedAt: s.updatedAt,
    userTurns: s.userTurns,
    tokensIn: s.tokensIn,
    tokensOut: s.tokensOut,
    tokensCached: s.tokensCached,
    model: s.model,
    origin: DIRECT_ORIGIN[tool],
    aiTitle: s.title,
  };
}
/** where those programs are used: read by launchSurface() */
const DIRECT_ORIGIN: Partial<Record<SessionTool, string>> = { gemini: "gemini_cli", zcode: "ZCode desktop" };

async function codexTitles(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const txt = await fsp.readFile(CODEX_INDEX, "utf8");
    for (const line of txt.split("\n")) {
      if (!line) continue;
      try {
        const o = JSON.parse(line) as { id?: string; thread_name?: string };
        if (o.id && o.thread_name) out.set(o.id, o.thread_name);
      } catch {
        /* skip */
      }
    }
  } catch {
    /* no index */
  }
  return out;
}

// ─── live Claude processes ───

interface LiveClaude {
  status: string;
  updatedAt: number;
  name?: string;
  pid: number;
  /** "interactive" (desktop app / terminal) or a headless run */
  kind?: string;
  entrypoint?: string;
  startedAt?: number;
  cwd?: string;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function liveClaude(): Promise<Map<string, LiveClaude>> {
  const out = new Map<string, LiveClaude>();
  let names: string[] = [];
  try {
    names = await fsp.readdir(CLAUDE_LIVE);
  } catch {
    return out;
  }
  for (const n of names) {
    if (!n.endsWith(".json")) continue; // the .key files are never opened
    try {
      const o = JSON.parse(await fsp.readFile(path.join(CLAUDE_LIVE, n), "utf8")) as {
        pid?: number;
        sessionId?: string;
        status?: string;
        updatedAt?: number;
        name?: string;
        kind?: string;
        entrypoint?: string;
        startedAt?: number;
        cwd?: string;
        pidDomain?: string;
      };
      // a record copied from another computer: its pid means nothing here (and must never be killed)
      if (o.pidDomain && o.pidDomain.toLowerCase() !== `${process.platform}:${os.hostname().toLowerCase()}`) continue;
      if (!o.sessionId || !o.pid || !pidAlive(o.pid)) continue;
      out.set(o.sessionId, { status: o.status ?? "idle", updatedAt: o.updatedAt ?? 0, name: o.name, pid: o.pid, kind: o.kind, entrypoint: o.entrypoint, startedAt: o.startedAt, cwd: o.cwd });
    } catch {
      /* partial write — skip */
    }
  }
  return out;
}

/** Running Claude Code processes on this machine, by session id (for Stop and the live view). */
export async function liveClaudeProcesses(): Promise<Map<string, LiveClaude>> {
  return liveClaude();
}

function claudeStatus(live: LiveClaude | undefined): SessionStatus {
  if (!live) return "ended";
  const s = live.status.toLowerCase();
  if (s === "busy" || s === "running" || s === "working") return "running";
  if (/wait|permission|input|approval|blocked/.test(s)) return "waiting";
  return "idle";
}

// ─── public API ───

/** Path of the session file on THIS machine for a session key (from the parse cache). */
export async function localSessionFiles(): Promise<{ file: string; key: string; tool: SessionTool; updatedAt: number }[]> {
  const cache = await readCache();
  return Object.entries(cache.entries)
    .map(([file, e]) => ({ file, key: e.summary.key, tool: e.summary.tool, updatedAt: e.summary.updatedAt }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function findSessionFile(key: string): Promise<string | undefined> {
  const cache = await readCache();
  for (const [file, e] of Object.entries(cache.entries)) if (e.summary.key === key) return file;
  return undefined;
}

/** A whole conversation of Gemini CLI or ZCode on this machine, by its key (rule 361). */
export async function readDirect(key: string): Promise<DirectSession | null> {
  if (key.startsWith("zcode:")) return readZcode(key.slice("zcode:".length), cleanPromptText);
  const file = key.startsWith("gemini:") ? await findSessionFile(key) : undefined;
  return file ? readGemini(file, cleanPromptText) : null;
}

/** A file read whole, as the cache keeps it. */
async function entryOf(f: Pick<Found, "file" | "tool" | "sig">): Promise<CachedEntry> {
  if (f.tool === "claude" || f.tool === "glm") {
    const { samples, limitHit, days, ...summary } = await parseClaude(f.file, f.tool);
    return { sig: f.sig, summary, samples, limitHit, lives: true, cmds: true, days };
  }
  if (f.tool === "gemini") {
    const g = await parseGemini(f.file);
    // a sub-agent's, or nobody asked anything: kept, so it isn't read at every look, and listed nowhere
    return g ? { sig: f.sig, ...g } : { sig: f.sig, summary: { ...directSummary("gemini", { id: idFromFile(f.file), cwd: "", startedAt: 0, updatedAt: 0, userTurns: 0, firstPrompt: "", tokensIn: 0, tokensOut: 0, tokensCached: 0, open: false, pending: false, samples: [], entries: [] }) } };
  }
  return { sig: f.sig, ...(await parseCodex(f.file)) };
}

/** So far back the hours of sessions read before rule 331 are still counted. */
const MEASURE_BACK_MS = 100 * 86_400_000;

/**
 * The hours of the sessions that were read before hours were counted (rule 331), the newest first and for at most
 * `budgetMs`: their files are read once more, in the background, a few at a time. Returns how many are left.
 */
export async function measureOlder(budgetMs: number): Promise<number> {
  const started = Date.now();
  const left = Object.entries((await readCache()).entries)
    .filter(([, e]) => !e.days && e.summary.userTurns > 0 && Date.now() - e.summary.updatedAt < MEASURE_BACK_MS)
    .sort((a, b) => b[1].summary.updatedAt - a[1].summary.updatedAt);
  const updates: Record<string, CachedEntry> = {};
  let done = 0;
  for (const [file, e] of left) {
    if (Date.now() - started >= budgetMs) break;
    done++;
    const st = await statSig(file);
    if (!st) continue; // gone since: the next look at the list takes it out
    try {
      updates[file] = await entryOf({ file, tool: e.summary.tool, sig: st.sig });
    } catch {
      updates[file] = { ...e, days: {} }; // it can't be read: not tried at every pass
    }
    await new Promise((r) => setTimeout(r, 50)); // whoever waits for this program comes first
  }
  if (Object.keys(updates).length) await mergeCache(updates, []);
  return left.length - done;
}

/** In which hours each session of this machine was at work, by its key. */
export async function workDaysByKey(): Promise<Map<string, WorkDays>> {
  const out = new Map<string, WorkDays>();
  for (const e of Object.values((await readCache()).entries)) if (e.days && Object.keys(e.days).length) out.set(e.summary.key, e.days);
  return out;
}

export interface SessionsSnapshot {
  host: string;
  sessions: SessionSummary[];
  subscriptions: SubscriptionMeter[];
  indexing: { done: number; total: number };
  generatedAt: number;
}

/**
 * Parse whatever changed since last time (newest first, time-boxed), then
 * assemble the snapshot from cache. Concurrent callers share one parse pass.
 */
export async function sessionsSnapshot(): Promise<SessionsSnapshot> {
  const host = os.hostname();
  const found = [...(await findClaudeFiles()), ...(await findClaudeFiles(GLM_PROJECTS, "glm")), ...(await findCodexFiles()), ...(await findGeminiFiles())].sort((a, b) => b.mtimeMs - a.mtimeMs);
  const cache = await readCache();

  // read before rule 248 and filed under another folder than its first: read once more (the others are right as they are)
  const movedSince = (f: { file: string; tool: SessionTool }) => {
    const e = cache.entries[f.file];
    return !e.lives && (f.tool === "claude" || f.tool === "glm") && !isProjectDirOf(path.basename(path.dirname(f.file)), e.summary.cwd);
  };
  // something was answered in it and nobody asked: most likely it was begun by a slash command, read before those counted
  const unasked = (f: { file: string; tool: SessionTool }) => {
    const e = cache.entries[f.file];
    return !e.cmds && (f.tool === "claude" || f.tool === "glm") && e.summary.userTurns === 0 && e.summary.tokensOut > 0;
  };
  // one that is slow to open and was read a moment ago (rule 287): its last summary will do until the next look
  const pending = found.filter((f) => (cache.entries[f.file]?.sig !== f.sig || movedSince(f) || unasked(f)) && !(cache.entries[f.file] && rests(f.file)));
  if (pending.length > 0) {
    if (!parsing) {
      parsing = (async () => {
        const started = Date.now();
        const updates: Record<string, CachedEntry> = {};
        let lastFlush = started;
        for (const f of pending) {
          if (Date.now() - started > PARSE_BUDGET_MS) break;
          try {
            updates[f.file] = await entryOf(f);
          } catch {
            /* unreadable file — retried next time */
          }
          // flush progress every couple of seconds so a slow giant file can't lose earlier work
          if (Date.now() - lastFlush > 2_000 && Object.keys(updates).length > 0) {
            await mergeCache(updates, []);
            lastFlush = Date.now();
          }
        }
        const live = new Set(found.map((f) => f.file));
        const removed = Object.keys(cache.entries).filter((k) => !live.has(k));
        if (Object.keys(updates).length > 0 || removed.length > 0) await mergeCache(updates, removed);
      })().finally(() => {
        parsing = null;
      });
    }
    await parsing;
  }

  const fresh = await readCache();
  const titles = await codexTitles();
  const [liveMap, codex] = await Promise.all([liveClaude(), codexOpen()]);
  const [appTitles, jobs, names] = await Promise.all([desktopAppTitles(), readJobDefs(), readNames()]);
  const now = Date.now();
  const sessions: SessionSummary[] = [];
  let done = 0;

  for (const f of found) {
    const e = fresh.entries[f.file];
    if (!e) {
      const id = idFromFile(f.file);
      sessions.push({
        key: `${f.tool}:${id}`,
        id,
        tool: f.tool,
        title: "Indexing…",
        cwd: "",
        project: f.tool === "claude" || f.tool === "glm" ? projectOf(path.basename(path.dirname(f.file))) : "(indexing)",
        host,
        startedAt: f.mtimeMs,
        updatedAt: f.mtimeMs,
        userTurns: 0,
        tokensIn: 0,
        tokensOut: 0,
        tokensCached: 0,
        status: "ended",
        indexing: true,
      });
      continue;
    }
    done++;
    const s = e.summary;
    if (e.helper || (s.tool === "gemini" && !s.userTurns)) continue;
    let status: SessionStatus;
    let liveName: string | undefined;
    if (s.tool === "claude") {
      const live = liveMap.get(s.id);
      status = claudeStatus(live);
      liveName = live?.name;
    } else {
      // rule 361: while its program has a file open, Windows leaves the file's time as it was: the last line's counts too
      const lastAt = Math.max(f.mtimeMs, s.updatedAt);
      const held = s.tool === "codex" ? codex.state(s.id) : undefined;
      // a run that Daedalus or a script started is over when it is quiet; one somebody sits at may be building for a long time
      if (held === undefined && launchSurface(s.origin) === "background") status = e.openTurn && now - lastAt < RUNNING_WINDOW_MS ? "running" : "ended";
      else {
        // that Gemini CLI's turn is over shows in the quiet since its last words; the file is also touched for other things
        const guess = e.unsure && e.last && !e.last.stopped ? e.last : undefined;
        status = directStatus({ open: Boolean(e.openTurn) && held !== false, pending: Boolean(e.pending), asking: Boolean(e.asking), held, unsure: guess?.text, lastAt: guess?.at ?? lastAt, now });
      }
    }
    const named = resolveNames(s, {
      override: names.sessions[s.key],
      app: s.tool === "claude" ? appTitles.get(s.id) : undefined,
      liveName,
      codexName: s.tool === "codex" ? titles.get(s.id) : undefined,
      job: jobTitle(s.firstPrompt, s.startedAt, jobs),
    });
    const { touchedDirs: _dirs, ...rest } = s;
    void _dirs;
    const lastOpenedAt = s.tool === "claude" ? appTitles.get(s.id)?.lastOpenedAt : undefined;
    const hidden = names.sessions[s.key]?.hidden || undefined;
    sessions.push({ ...rest, ...named, lastOpenedAt, hidden, host, status });
  }

  // Abacus AI: one row per conversation file (lib/abacusSessions.ts). Its messages aren't on disk.
  for (const a of abacusSessions()) {
    const key = `abacus:${a.id}`;
    const firstPrompt = cleanPrompt(a.firstPrompt) || undefined;
    const base: CachedEntry["summary"] = {
      key,
      id: a.id,
      tool: "abacus",
      title: "",
      cwd: a.cwd,
      project: "",
      startedAt: a.startedAt,
      updatedAt: a.updatedAt,
      userTurns: a.userTurns,
      tokensIn: 0,
      tokensOut: 0,
      tokensCached: 0,
      origin: "abacus_cli",
      firstPrompt,
      aiTitle: a.title,
    };
    const named = resolveNames(base, { override: names.sessions[key], job: jobTitle(firstPrompt, a.startedAt, jobs) });
    sessions.push({ ...base, ...named, hidden: names.sessions[key]?.hidden || undefined, host, status: "ended" });
  }

  // Pi: one row per session in Daedalus's own Pi folder (lib/piAgent.ts). Its messages are in the file.
  for (const a of (await import("./piAgent")).piSessions()) {
    const key = `pi:${a.id}`;
    const firstPrompt = cleanPrompt(a.firstPrompt) || undefined;
    const base: CachedEntry["summary"] = {
      key,
      id: a.id,
      tool: "pi",
      title: "",
      cwd: a.cwd,
      project: "",
      startedAt: a.startedAt,
      updatedAt: a.updatedAt,
      userTurns: a.userTurns,
      tokensIn: 0,
      tokensOut: 0,
      tokensCached: 0,
      origin: "pi_cli",
      firstPrompt,
      aiTitle: a.title || undefined,
    };
    const named = resolveNames(base, { override: names.sessions[key], job: jobTitle(firstPrompt, a.startedAt, jobs) });
    sessions.push({ ...base, ...named, hidden: names.sessions[key]?.hidden || undefined, host, status: "ended" });
  }

  // ZCode (Z.ai's app for GLM): one row per conversation from its own database (rule 361)
  for (const z of zcodeSessions(cleanPromptText)) {
    const base = directSummary("zcode", z);
    const named = resolveNames(base, { override: names.sessions[base.key], job: jobTitle(base.firstPrompt, z.startedAt, jobs) });
    sessions.push({ ...base, ...named, hidden: names.sessions[base.key]?.hidden || undefined, host, status: directStatus({ open: z.open, pending: z.pending, asking: Boolean(z.asking), lastAt: z.updatedAt, now }) });
  }

  // Hermes: one row per session from its own store. No indexing stubs — the query is the index.
  for (const h of hermesSessions()) {
    const key = `hermes:${h.id}`;
    const firstPrompt = cleanPrompt(h.firstPrompt) || undefined;
    // This app's own Hermes runs (agent chats, missions) start with its context preamble.
    const fromApp = h.firstPrompt.includes(MC_PREAMBLE_END);
    const base: CachedEntry["summary"] = {
      key,
      id: h.id,
      tool: "hermes",
      title: "",
      cwd: h.cwd,
      project: "",
      startedAt: h.startedAt,
      updatedAt: h.updatedAt,
      userTurns: h.userTurns,
      tokensIn: h.tokensIn,
      tokensOut: h.tokensOut,
      tokensCached: h.tokensCached,
      model: h.model,
      ...(h.profile ? { bot: h.profile } : {}),
      // read by launchSurface(): *_exec = background, *_cli = terminal, anything else (telegram, cron…) = other
      origin: fromApp ? "hermes_exec" : h.source === "cli" ? "hermes_cli" : `hermes ${h.source}`,
      firstPrompt,
      ...(h.hub ? { hub: true } : {}),
      aiTitle: h.title,
    };
    const named = resolveNames(base, { override: names.sessions[key], job: jobTitle(firstPrompt, h.startedAt, jobs) });
    // mid-turn = not closed, touched in the last few minutes, and the last word isn't Hermes's
    const open = !h.ended && now - h.updatedAt < RUNNING_WINDOW_MS && h.lastRole !== "assistant";
    sessions.push({ ...base, ...named, hidden: names.sessions[key]?.hidden || undefined, host, status: open ? "running" : "ended" });
  }

  // ACP agents (Gemini CLI, Kimi CLI, …): the sessions Mission Control ran, from its own record (lib/acpStore.ts)
  for (const a of listAcpSessions()) {
    const base: CachedEntry["summary"] = {
      key: a.key,
      id: a.key.slice("acp:".length),
      tool: "acp",
      title: "",
      cwd: a.cwd === "~" ? HOME : a.cwd,
      project: "",
      startedAt: a.startedAt,
      updatedAt: a.updatedAt,
      userTurns: a.userTurns,
      tokensIn: 0,
      tokensOut: 0,
      tokensCached: 0,
      // shown where a model name would be: which agent this is
      model: a.agentLabel,
      origin: "acp_exec",
      firstPrompt: cleanPrompt(a.firstPrompt) || undefined,
      aiTitle: a.title,
    };
    const named = resolveNames(base, { override: names.sessions[a.key], job: jobTitle(base.firstPrompt, a.startedAt, jobs) });
    // a turn left open by a server that died is not running: 25 minutes is past any run's limit
    const open = a.turnOpen && now - a.updatedAt < 25 * 60_000;
    sessions.push({ ...base, ...named, hidden: names.sessions[a.key]?.hidden || undefined, host, status: open ? "running" : "ended" });
  }

  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    host,
    sessions,
    subscriptions: await buildMeters(fresh, new Set(found.map((f) => f.tool))),
    indexing: { done, total: found.length },
    generatedAt: now,
  };
}

/** A session of a program without a hook of ours, as far as the watcher needs it (lib/directTurns.ts, rule 361). */
export interface DirectState {
  key: string;
  id: string;
  tool: SessionTool;
  cwd: string;
  origin?: string;
  updatedAt: number;
  open: boolean;
  unsure?: boolean;
  last?: DirectTurn;
  asking?: { at: number; text: string; options: string[] };
}
/** What the last look at the list found about them; read nothing again. */
export async function directStates(): Promise<DirectState[]> {
  const out: DirectState[] = [];
  for (const e of Object.values((await readCache()).entries)) {
    const s = e.summary;
    if ((s.tool === "codex" || s.tool === "gemini") && s.userTurns && !e.helper) out.push({ key: s.key, id: s.id, tool: s.tool, cwd: s.cwd, origin: s.origin, updatedAt: s.updatedAt, open: Boolean(e.openTurn), unsure: e.unsure, last: e.last, asking: e.asking });
  }
  for (const z of zcodeSessions(cleanPromptText)) out.push({ key: `zcode:${z.id}`, id: z.id, tool: "zcode", cwd: z.cwd, origin: DIRECT_ORIGIN.zcode, updatedAt: z.updatedAt, open: z.open, last: z.last, asking: z.asking });
  return out;
}

/** Pick the best title and project for a session — order documented in lib/projectNames.ts. */
function resolveNames(
  s: CachedEntry["summary"],
  ev: {
    override?: { title?: string; project?: string; by: "user" | "ai" };
    app?: { title?: string; byUser: boolean };
    liveName?: string;
    codexName?: string;
    job?: string;
  },
): Pick<SessionSummary, "title" | "titleSource" | "project" | "projectSource" | "folder"> {
  const o = ev.override;
  const userO = o?.by === "user" ? o : undefined;
  const aiO = o?.by === "ai" ? o : undefined;

  const titles: [string | undefined, TitleSource][] = [
    [userO?.title, "user"],
    [ev.app?.byUser ? ev.app.title : undefined, "user"],
    [s.customTitle, "user"],
    [ev.job, "job"],
    [ev.codexName, "codex"],
    [aiO?.title, "ai"],
    [s.aiTitle ?? ev.app?.title, "auto"],
    [ev.liveName, "app"],
    [s.firstPrompt, "prompt"],
  ];
  const [title, titleSource] = titles.find(([t]) => t && t.trim()) ?? ["Untitled session", "prompt"];

  // a run started in this app's own data folder (drafting an update, a report) is its own work, not a project (rule 232)
  const ownWork = !!s.cwd && s.cwd.toLowerCase().startsWith((path.join(process.cwd(), "data") + path.sep).toLowerCase());
  const started = ownWork ? undefined : folderProject(s.cwd);
  const folderDir = isVaultErrand(s, started, vaultInfo().root) ? undefined : started;
  const workDir = inferWorkDir(s.touchedDirs);
  let project: string;
  let projectSource: ProjectSource;
  let folder: string | undefined;
  if (userO?.project) [project, projectSource] = [userO.project, "user"];
  else if (folderDir) [project, projectSource, folder] = [prettyProject(folderDir), "folder", folderDir];
  else if (ev.job || ownWork) [project, projectSource] = [`${productName()} jobs`, "job"];
  else if (workDir) [project, projectSource, folder] = [prettyProject(workDir), "files", workDir];
  else if (aiO?.project) [project, projectSource] = [aiO.project, "ai"];
  else [project, projectSource] = [UNSORTED, "unsorted"];

  return { title: title!.trim(), titleSource, project, projectSource, folder };
}

function sumWindow(cache: CacheFile, tool: SessionTool, ms: number): number {
  const cutoff = Date.now() - ms;
  let n = 0;
  for (const e of Object.values(cache.entries)) {
    if (e.summary.tool !== tool || !e.samples) continue;
    for (const [ts, t] of e.samples) if (ts >= cutoff) n += t;
  }
  return n;
}

/** "claude_max" + "default_claude_max_20x" → "Max 20x"; "claude_pro" → "Pro". */
function claudePlanName(orgType?: string, tier?: string | null): string | undefined {
  const base = orgType?.replace(/^claude_/, "");
  if (!base) return undefined;
  const name = base.charAt(0).toUpperCase() + base.slice(1);
  const mult = tier?.match(/_(\d+x)$/)?.[1];
  return mult ? `${name} ${mult}` : name;
}

/** Is the Gemini CLI signed in here, and to which Google account (as a fingerprint)? */
function geminiAccount(): { signedIn: boolean; account?: string } {
  try {
    const dir = path.join(HOME, ".gemini");
    const signedIn = fs.existsSync(path.join(dir, "oauth_creds.json"));
    let account: string | undefined;
    try {
      const a = JSON.parse(fs.readFileSync(path.join(dir, "google_accounts.json"), "utf8")) as { active?: unknown };
      if (typeof a.active === "string" && a.active) account = accountFingerprint("gemini", a.active.trim().toLowerCase());
    } catch {
      /* no accounts file */
    }
    return { signedIn: signedIn || Boolean(account), account };
  } catch {
    return { signedIn: false };
  }
}

/** A login's fingerprint: enough to tell two machines share an account, useless for anything else. */
export const accountFingerprint = (tool: string, id: string) => crypto.createHash("sha256").update(`mission-control:${tool}:${id}`).digest("hex").slice(0, 12);

/** Account label only — reads ~/.claude.json's oauthAccount block, never credentials. */
export async function claudeAccountLabel(): Promise<{ label: string; plan?: string; account?: string; extra?: import("./planUseRules").ExtraUse }> {
  try {
    const o = JSON.parse(await fsp.readFile(CLAUDE_JSON, "utf8")) as {
      oauthAccount?: {
        accountUuid?: string;
        emailAddress?: string;
        displayName?: string;
        organizationName?: string;
        organizationType?: string;
        organizationRateLimitTier?: string | null;
        userRateLimitTier?: string | null;
        hasExtraUsageEnabled?: boolean | null;
        profileFetchedAt?: number;
      };
    };
    const a = o.oauthAccount;
    if (!a) return { label: "Claude" };
    const who = a.displayName || a.emailAddress || "";
    return {
      label: who ? `Claude · ${who}` : "Claude",
      plan: claudePlanName(a.organizationType, a.userRateLimitTier ?? a.organizationRateLimitTier),
      account: a.accountUuid ? accountFingerprint("claude", a.accountUuid) : undefined,
      extra: switchOf(a), // rule 378
    };
  } catch {
    return { label: "Claude" };
  }
}

/** Which ChatGPT account Codex is signed in to: reads ONLY tokens.account_id from ~/.codex/auth.json (cached 10 min). */
let codexAcct: { at: number; v?: string } | null = null;
async function codexAccount(): Promise<string | undefined> {
  if (codexAcct && Date.now() - codexAcct.at < 10 * 60_000) return codexAcct.v;
  let v: string | undefined;
  try {
    const o = JSON.parse(await fsp.readFile(path.join(HOME, ".codex", "auth.json"), "utf8")) as { tokens?: { account_id?: unknown } };
    if (typeof o.tokens?.account_id === "string" && o.tokens.account_id) v = accountFingerprint("codex", o.tokens.account_id);
  } catch {
    /* not signed in, or an API-key login */
  }
  codexAcct = { at: Date.now(), v };
  return v;
}

const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function windowLabel(minutes: number): string {
  if (minutes >= 10_000) return "weekly";
  if (minutes >= 1_400) return "daily";
  if (minutes >= 60) return `${Math.round(minutes / 60)}h window`;
  return `${minutes}m window`;
}

async function buildMeters(cache: CacheFile, foundTools: Set<SessionTool>): Promise<SubscriptionMeter[]> {
  const meters: SubscriptionMeter[] = [];
  const H5 = 5 * 3_600_000;
  const D7 = 7 * 86_400_000;

  const hasClaude = foundTools.has("claude");
  const acct = await claudeAccountLabel();
  // Claude Code records no limit figure, only the moment a limit is hit (and when it resets)
  let hit: ClaudeLimitHit | undefined;
  // Claude's own sessions only: a GLM session's limit is the Coding Plan's, never the Claude account's (rule 34)
  for (const e of Object.values(cache.entries)) if (e.summary.tool === "claude" && e.limitHit && (!hit || e.limitHit.ts > hit.ts)) hit = e.limitHit;
  const now = Date.now();
  const limitedNow = !!hit && (hit.resetsAt ? hit.resetsAt > now : now - hit.ts < H5);
  const signIn = (await import("./claudeSignIn")).claudeSignedOut();
  // rule 277: what Claude said about its plan the last time it ran here for Daedalus
  const windows = hasClaude ? await import("./planUse").then((m) => m.planWindows(acct.account)).catch(() => []) : [];
  const extra = hasClaude ? newestExtra([acct.extra, await import("./planUse").then((m) => m.planExtra(acct.account)).catch(() => undefined)], now) : undefined;
  const fullest = windows[0];
  meters.push({
    id: "claude",
    tool: "claude",
    label: acct.label,
    plan: acct.plan,
    account: acct.account,
    accountLabel: acct.label,
    tokens5h: sumWindow(cache, "claude", H5),
    tokens7d: sumWindow(cache, "claude", D7),
    status: !hasClaude ? "not_set_up" : limitedNow ? "limited" : !fullest ? "unknown" : fullest.used >= 80 ? "near" : "ok",
    usedPercent: fullest?.used,
    ...(windows.length ? { windows } : {}),
    ...(extra ? { extra } : {}),
    windowLabel: limitedNow ? (hit!.kind === "weekly" ? "weekly" : hit!.kind === "session" ? "5h window" : undefined) : fullest?.label,
    resetsAt: limitedNow ? hit!.resetsAt : fullest?.resetsAt,
    observedAt: limitedNow ? hit!.ts : (fullest?.at ?? hit?.ts),
    ...(signIn ? { signIn } : {}),
    note: signIn
      ? "Claude Code's sign-in ran out on this machine: sign in again under Settings → Models & settings → Claude & Codex. No Claude work is sent here until then."
      : !hasClaude
      ? "No Claude Code sessions found on this machine."
      : limitedNow
        ? `Hit the ${hit!.kind === "other" ? "usage" : hit!.kind} limit at ${clock(hit!.ts)}${hit!.resetsAt ? `; resets at ${clock(hit!.resetsAt)}` : ""}.`
        : fullest
          ? "What Claude said about its plan when Daedalus last used it here."
          : "Claude tells how much of its plan is used when Daedalus uses it here, and it hasn't yet. Showing tokens used from local sessions.",
  });

  // GLM Coding Plan (session tool "glm", lib/glm.ts): set up = this machine has the plan's key in Settings. Shared
  // with the other machines as this meter (status + a fingerprint of the key, never the key), which is how they
  // know a GLM job can go here; an older version sends no "glm" meter and is refused (rule 25).
  {
    const { glmKey, glmFingerprint } = await import("./glm");
    const key = await glmKey();
    let ghit: ClaudeLimitHit | undefined;
    for (const e of Object.values(cache.entries)) if (e.summary.tool === "glm" && e.limitHit && (!ghit || e.limitHit.ts > ghit.ts)) ghit = e.limitHit;
    const glimited = !!ghit && (ghit.resetsAt ? ghit.resetsAt > now : now - ghit.ts < H5);
    meters.push({
      id: "glm",
      tool: "glm",
      label: "GLM Coding Plan",
      plan: key ? "Z.ai" : undefined,
      account: key ? glmFingerprint(key) : undefined,
      tokens5h: sumWindow(cache, "glm", H5),
      tokens7d: sumWindow(cache, "glm", D7),
      status: !key ? "not_set_up" : glimited ? "limited" : "unknown",
      resetsAt: glimited ? ghit!.resetsAt : undefined,
      observedAt: ghit?.ts,
      note: !key
        ? "Add the GLM Coding Plan model with its key in Settings on this machine to run GLM sessions here."
        : glimited
          ? `Hit the plan's limit at ${clock(ghit!.ts)}${ghit!.resetsAt ? `; resets at ${clock(ghit!.resetsAt)}` : ""}.`
          : "Claude Code on GLM, with this machine's Coding Plan key. Z.ai doesn't report how much of the plan is used; showing tokens from local GLM sessions.",
    });
  }

  let rl: CodexRateLimits | undefined;
  for (const e of Object.values(cache.entries)) if (e.rateLimits && (!rl || e.rateLimits.ts > rl.ts)) rl = e.rateLimits;
  // rule 267: what OpenAI answered when this machine's sign-in was last tried, when that is newer than any session here
  const { codexLimits, codexSignedOut } = await import("./codexSignIn");
  const told = codexLimits();
  const asked = !!told && (!rl || told.at > rl.ts);
  if (told && asked) rl = { ts: told.at, plan: told.plan ?? rl?.plan, primary: told.primary, secondary: told.secondary, reached: told.reached };
  const codexOut = codexSignedOut();
  const hasCodex = foundTools.has("codex");
  const codexIndexed = Object.values(cache.entries).some((e) => e.summary.tool === "codex");
  const window = rl?.secondary && (rl.secondary.used_percent ?? 0) > (rl.primary?.used_percent ?? 0) ? rl.secondary : rl?.primary;
  const pct = window ? Math.round(window.used_percent) : undefined;
  const resetsAt = window?.resets_at ? window.resets_at * 1000 : undefined;
  const stale = resetsAt !== undefined && resetsAt < Date.now();
  meters.push({
    id: "codex",
    tool: "codex",
    label: "ChatGPT · Codex",
    plan: codexPlanName(rl?.plan),
    account: hasCodex ? await codexAccount() : undefined,
    ...(hasCodex && codexOut ? { signIn: codexOut } : {}),
    usedPercent: stale ? 0 : pct,
    windowLabel: window ? windowLabel(window.window_minutes) : undefined,
    resetsAt: stale ? undefined : resetsAt,
    ...(rl ? { windows: [rl.primary, rl.secondary].flatMap((w) => (w ? [{ label: windowLabel(w.window_minutes), used: Math.round(w.used_percent), ...(w.resets_at ? { resetsAt: w.resets_at * 1000 } : {}), at: rl!.ts }] : [])) } : {}),
    tokens5h: sumWindow(cache, "codex", H5),
    tokens7d: sumWindow(cache, "codex", D7),
    status: !hasCodex ? "not_set_up" : rl?.reached ? "limited" : pct === undefined ? "unknown" : stale ? "ok" : pct >= 80 ? "near" : "ok",
    note: !hasCodex
      ? "No Codex sessions found on this machine."
      : codexOut
      ? "Codex's sign-in doesn't work on this machine: sign in again under Settings → Models & settings → Claude & Codex. No Codex work is sent here until then."
      : !codexIndexed
        ? "Codex sessions found — still indexing."
        : stale
        ? "That window has reset since Codex last reported — usage restarts from 0%."
        : asked
        ? "What OpenAI said when Daedalus last asked Codex here."
        : "From the usage limits Codex records in its session files.",
    observedAt: rl?.ts,
  });

  if (hermesInstalled()) {
    const rows = hermesSessions();
    const t = Date.now();
    const used = (windowMs: number) => rows.filter((h) => t - h.updatedAt < windowMs).reduce((n, h) => n + h.tokensIn + h.tokensOut, 0);
    const provider = rows.find((h) => h.billingProvider)?.billingProvider;
    meters.push({
      id: "hermes",
      tool: "hermes",
      label: "Hermes",
      plan: provider,
      tokens5h: used(H5),
      tokens7d: used(D7),
      status: rows.length > 0 || hermesHasModel() ? "unknown" : "not_set_up",
      note: rows.length > 0 ? "Tokens from Hermes's own session store. Hermes doesn't record its plan's limits." : hermesHasModel() ? "Hermes is ready here; nothing has run in it yet." : "Hermes is installed, but no model is chosen in it yet: run `hermes model` on this machine.",
    });
  }

  // Abacus AI's CLI: signed in or not, which account, and the credits its conversations here used.
  if (abacusBin()) {
    const ready = abacusReady();
    meters.push({
      id: "abacus",
      tool: "abacus",
      label: "Abacus AI",
      account: ready ? abacusAccount() : undefined,
      tokens5h: 0,
      tokens7d: 0,
      status: ready ? "unknown" : "not_set_up",
      note: ready ? `Paid from your Abacus plan's monthly credits: ${abacusCredits(24 * 3600e3)} used by sessions on this machine today, ${abacusCredits(7 * 24 * 3600e3)} in 7 days.` : "Installed, but not signed in: run `abacusai auth login`.",
    });
  }

  // Pi (session tool "pi", lib/piAgent.ts, rule 180): set up = Pi is installed for this user AND llama.cpp serves
  // Qwen 4 here. Always sent, so its absence means an older version that doesn't know Pi (rule 25).
  {
    const { piCli, piSessions } = await import("./piAgent");
    const { servedQwen } = await import("./localModel");
    const installed = !!piCli();
    const qwen = installed ? await servedQwen().catch(() => null) : null;
    const t = Date.now();
    const rows = installed ? piSessions() : [];
    meters.push({
      id: "pi",
      tool: "pi",
      label: "Pi (Qwen 4)",
      plan: qwen ? "free, on this machine" : undefined,
      tokens5h: 0,
      tokens7d: 0,
      status: installed && qwen ? "unknown" : "not_set_up",
      note: !installed
        ? "Pi isn't installed on this machine (Fleet → Setup → + Install Pi)."
        : !qwen
          ? "Pi is installed, but llama.cpp doesn't serve Qwen 4 on this machine (Fleet → Setup → llama.cpp)."
          : `Pi on this machine's Qwen 4, free. ${rows.filter((r) => t - r.updatedAt < 7 * 24 * 3600e3).length} Pi sessions in 7 days.`,
    });
  }

  // Gemini (the Gemini CLI's own Google sign-in; it runs as an ACP agent). Only whether it is signed in and
  // WHICH account, as a fingerprint of the active address: the address itself, and the tokens, are never read out.
  const gem = geminiAccount();
  meters.push({
    id: "gemini",
    tool: "gemini",
    label: "Gemini",
    account: gem.account,
    tokens5h: sumWindow(cache, "gemini", H5),
    tokens7d: sumWindow(cache, "gemini", D7),
    status: gem.signedIn ? "unknown" : "not_set_up",
    note: gem.signedIn ? "Signed in to the Gemini CLI. It doesn't record how much of its limit is used." : "The Gemini CLI isn't signed in on this machine.",
  });

  meters.push({
    id: "kimi",
    tool: "kimi",
    label: "Kimi",
    tokens5h: 0,
    tokens7d: 0,
    status: "not_set_up",
    note: "Kimi's CLI isn't installed on this machine yet.",
  });
  return meters;
}
