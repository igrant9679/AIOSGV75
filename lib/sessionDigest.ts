import { counted } from "./countWords";
import { productName } from "./netSettings";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { shortGoing } from "./keepGoingRules";
import { cleanPromptText, findSessionFile, readDirect, textOf, type SessionSummary } from "./sessions";
import { overCodex } from "./codexFile";
import { codexWrote, type DirectSession } from "./directRules";
import { hermesMessages } from "./hermesSessions";
import { toolShort, claudeTranscript } from "./sessionTools";
import { launchSurface } from "./launchSurface";
import { vaultInfo } from "./vault";
import { HUB_DIGEST } from "./passageRules";
import { aroundWords, pickMessages } from "./answerFitRules";
import { replaceFile } from "./safeWrite";
import { readOn } from "./growingFile";
import { asMessage, QUEUED_MARK, type QueuedLine } from "./midTurnRules";

/**
 * Conversation digests: the readable part of a Claude Code / Codex session —
 * your messages and the assistant's replies, WITHOUT tool calls or tool
 * output — written as Markdown notes in the vault:
 *
 *   Agentic OS/Sessions/<machine>/<YYYY-MM-DD> <title> <id8>.md
 *
 * Because they're ordinary vault notes, every machine sees them (OneDrive),
 * Obsidian shows them, the vault search on Projects finds them, and agents'
 * retrieval can pull them in as context. Likely secrets (API keys, tokens,
 * private keys, passwords in URLs) are redacted before anything is written.
 */

export interface Turn {
  role: "user" | "assistant";
  ts: number;
  text: string;
}

const MAX_TURN_CHARS = 6_000;
const MAX_DIGEST_CHARS = 60_000;

// ─── redaction ───

const SECRET_PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[redacted private key]"],
  [/\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}/g, "[redacted key]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g, "[redacted GitHub token]"],
  [/\bgithub_pat_[A-Za-z0-9_]{40,}\b/g, "[redacted GitHub token]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[redacted AWS key]"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, "[redacted Google key]"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, "[redacted Slack token]"],
  [/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g, "[redacted bot token]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[redacted JWT]"],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{20,}/gi, "$1 [redacted]"],
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]+@/gi, "$1:[redacted]@"],
  [/\b((?:api[_-]?key|secret|token|password|passwd|pwd)["']?\s*[:=]\s*["']?)[^\s"',;]{8,}/gi, "$1[redacted]"],
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const [re, rep] of SECRET_PATTERNS) out = out.replace(re, rep);
  return out;
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.4);
  return `${text.slice(0, head)}\n\n… (${text.length - max} characters omitted) …\n\n${text.slice(text.length - (max - head))}`;
}

// ─── transcript readers ───

/** A conversation as far as its file was read: the reply that may still grow stands apart. */
interface TurnsSoFar {
  turns: Turn[];
  reply: string[];
  replyTs: number;
}
const replyOf = (s: TurnsSoFar): Turn[] => {
  const text = s.reply.join("\n\n").trim();
  return text ? [{ role: "assistant", ts: s.replyTs, text }] : [];
};

/** Read on from the last look (rules 287, 295): every changed session's shared copy is made anew every five minutes, and one
 *  whole reading of a gigabyte each time was most of what this machine read from its disk. */
function claudeTurns(file: string): Promise<Turn[]> {
  const take = (s: TurnsSoFar, line: string) => {
    if (line.includes('"toolUseResult"') || line.includes('"sourceToolAssistantUUID"')) return;
    let o: { type?: string; isMeta?: boolean; isSidechain?: boolean; isCompactSummary?: boolean; timestamp?: string; message?: { content?: unknown } };
    try {
      o = JSON.parse(line);
    } catch {
      return;
    }
    if (o.type === "attachment") o = asMessage(o as QueuedLine) ?? o; // said to it while it worked (rule 293)
    if (o.isSidechain || o.isMeta || o.isCompactSummary || !o.message) return;
    const ts = o.timestamp ? Date.parse(o.timestamp) : 0;
    const content = o.message.content;
    if (o.type === "user") {
      if (Array.isArray(content) && content.some((c) => (c as { type?: string })?.type === "tool_result")) return;
      const text = shortGoing(cleanPromptText(textOf(content))); // the same standing words under every message aren't news (rules 250, 276)
      if (!text) return;
      s.turns.push(...replyOf(s), { role: "user", ts, text });
      s.reply = [];
    } else if (o.type === "assistant" && Array.isArray(content)) {
      for (const c of content as { type?: string; text?: string }[]) {
        if (c?.type === "text" && c.text?.trim()) {
          s.reply.push(c.text.trim());
          s.replyTs = ts || s.replyTs;
        }
      }
    }
  };
  return readOn({
    name: "turns",
    file,
    want: ['"type":"user"', '"type":"assistant"', QUEUED_MARK],
    fresh: (): TurnsSoFar => ({ turns: [], reply: [], replyTs: 0 }),
    take,
    done: (s) => [...s.turns, ...replyOf(s)].map((t) => ({ ...t })),
  });
}

interface CodexTurns {
  turns: Turn[];
  at: number;
}
/** Read on while it grows (rule 361), like Claude's. */
function codexTurns(file: string): Promise<Turn[]> {
  return overCodex({
    name: "codex-turns",
    file,
    want: ['"type":"message"'],
    fresh: (): CodexTurns => ({ turns: [], at: 0 }),
    take: (s, line) => {
      let o: { type?: string; timestamp?: string; payload?: { type?: string; role?: string; content?: unknown } };
      try {
        o = JSON.parse(line);
      } catch {
        return;
      }
      const p = o.payload;
      if (o.type !== "response_item" || p?.type !== "message") return;
      const ts = o.timestamp ? Date.parse(o.timestamp) : 0;
      s.at = ts || s.at;
      if (p.role === "user") {
        const text = shortGoing(cleanPromptText(textOf(p.content)));
        if (text) s.turns.push({ role: "user", ts, text });
      } else if (p.role === "assistant") addReply(s.turns, ts, codexWrote(textOf(p.content).trim()));
    },
    lastAt: (s) => s.at,
    done: (s) => s.turns.map((t) => ({ ...t })),
  });
}
/** What was said in several pieces is one reply. */
function addReply(turns: Turn[], ts: number, text: string): void {
  if (!text) return;
  const last = turns[turns.length - 1];
  if (last?.role === "assistant") last.text += `\n\n${text}`;
  else turns.push({ role: "assistant", ts, text });
}

/** A conversation another program keeps (Gemini CLI, ZCode): the messages and the replies (rule 361). */
function directTurns(s: DirectSession): Turn[] {
  const turns: Turn[] = [];
  for (const e of s.entries) {
    if (e.kind === "user" && e.text) turns.push({ role: "user", ts: e.ts, text: shortGoing(e.text) });
    else if (e.kind === "assistant") addReply(turns, e.ts, (e.text ?? "").trim());
  }
  return turns;
}

export async function readTurns(file: string, tool: SessionSummary["tool"]): Promise<Turn[]> {
  return claudeTranscript(tool) ? claudeTurns(file) : codexTurns(file);
}

/** Hermes keeps messages in its database: user messages and the assistant's words, tool traffic left out. */
function hermesTurns(id: string): Turn[] {
  const turns: Turn[] = [];
  for (const m of hermesMessages(id)) {
    if (m.role === "user") {
      const text = cleanPromptText(m.text);
      if (text) turns.push({ role: "user", ts: m.ts, text });
    } else if (m.role === "assistant" && m.text.trim()) {
      const last = turns[turns.length - 1];
      if (last?.role === "assistant") last.text += `\n\n${m.text.trim()}`;
      else turns.push({ role: "assistant", ts: m.ts, text: m.text.trim() });
    }
  }
  return turns;
}

/** A session's conversation turns, wherever its tool keeps them. Null when the session isn't on this machine. */
export async function turnsOf(s: Pick<SessionSummary, "key" | "id" | "tool">): Promise<Turn[] | null> {
  if (s.tool === "hermes") {
    const turns = hermesTurns(s.id);
    return turns.length > 0 ? turns : null;
  }
  if (s.tool === "gemini" || s.tool === "zcode") {
    const d = await readDirect(s.key);
    return d ? directTurns(d) : null;
  }
  const file = await findSessionFile(s.key);
  return file ? readTurns(file, s.tool) : null;
}

// ─── markdown ───

const when = (ts: number) => (ts ? new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

export function digestMarkdown(s: SessionSummary, turns: Turn[], machine: string): string {
  const toolName = toolShort(s.tool);
  const fm = [
    "---",
    `session: ${s.key}`,
    `tool: ${s.tool}`,
    `machine: ${JSON.stringify(machine)}`,
    `project: ${JSON.stringify(s.project)}`,
    s.folder || s.cwd ? `folder: ${JSON.stringify(s.folder || s.cwd)}` : "",
    `started: ${new Date(s.startedAt).toISOString()}`,
    `updated: ${new Date(s.updatedAt).toISOString()}`,
    `prompts: ${s.userTurns}`,
    s.hub ? HUB_DIGEST : "",
    "tags: [session-digest]",
    "---",
  ].filter(Boolean);
  const body: string[] = [
    `# ${s.title}`,
    "",
    `${toolName} session on **${machine}** · project **${s.project}** · ${when(s.startedAt)} → ${when(s.updatedAt)} · ${counted(s.userTurns, "prompt")}`,
    "",
    `> Your messages and the replies only — tool calls and their output are left out, and likely secrets are redacted. Written by ${productName()}; edits here are overwritten.`,
    "",
  ];
  const blocks = turns.map((t) => `### ${t.role === "user" ? "You" : toolName}${t.ts ? ` · ${when(t.ts)}` : ""}\n\n${clip(redactSecrets(t.text), MAX_TURN_CHARS)}`);
  // keep the opening and as much of the end as fits
  let total = 0;
  const head: string[] = [];
  const tail: string[] = [];
  for (const b of blocks.slice(0, 4)) {
    head.push(b);
    total += b.length;
  }
  for (let i = blocks.length - 1; i >= 4; i--) {
    if (total + blocks[i].length > MAX_DIGEST_CHARS) {
      tail.unshift(`*… ${i - 3} earlier messages omitted …*`);
      break;
    }
    tail.unshift(blocks[i]);
    total += blocks[i].length;
  }
  return `${fm.join("\n")}\n\n${[...body, ...head, ...tail].join("\n\n").replace(/\n{4,}/g, "\n\n\n")}\n`;
}

/**
 * Rule 233: the messages of a WHOLE conversation that have these words, each with the one after it. The digest above
 * keeps the opening and the newest 60,000 characters, so a search in it would miss the middle and say "nothing".
 */
export function foundMarkdown(s: SessionSummary, turns: Turn[], machine: string, find: string): { markdown: string; found: { messages: number; of: number; some?: boolean } } {
  const toolName = toolShort(s.tool);
  const heads = turns.map((t) => `### ${t.role === "user" ? "You" : toolName}${t.ts ? ` · ${when(t.ts)}` : ""}`);
  const texts = turns.map((t) => redactSecrets(t.text));
  const hit = pickMessages(texts.map((t, i) => `${heads[i]}\n${t}`), find);
  const out = [`# ${s.title}`, `${toolName} session on **${machine}** · project **${s.project}** · ${when(s.startedAt)} → ${when(s.updatedAt)} · ${counted(turns.length, "message")}`];
  let last = -1;
  for (const i of hit.keep) {
    if (i > last + 1) out.push(`*… ${i - last - 1} message${i - last - 1 === 1 ? "" : "s"} without these words …*`);
    out.push(`${heads[i]}\n\n${aroundWords(texts[i], find, MAX_TURN_CHARS)}`);
    last = i;
  }
  return { markdown: hit.hits ? out.join("\n\n") : "", found: { messages: hit.hits, of: turns.length, ...(hit.some ? { some: true } : {}) } };
}

// ─── vault files ───

export function digestRoot(): string {
  return path.join(vaultInfo().base, "Sessions");
}

function safeName(s: string): string {
  return s.replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 70) || "Untitled";
}

const id8 = (s: SessionSummary) => s.id.replace(/-/g, "").slice(0, 8);

/** Existing digest for a session in a machine's folder (found by its id suffix, so renames don't duplicate). */
async function findDigest(dir: string, s: SessionSummary): Promise<string | undefined> {
  const names = await fsp.readdir(dir).catch(() => [] as string[]);
  const hit = names.find((n) => n.endsWith(` ${id8(s)}.md`));
  return hit ? path.join(dir, hit) : undefined;
}

/** Hub digests this process has seen with their mark: each is looked into once. */
const markedHub = new Set<string>();

/** A Hub conversation's digest written before digests said so (rule 208): it is written once more, with the mark. */
async function unmarkedHub(file: string): Promise<boolean> {
  if (markedHub.has(file)) return false;
  markedHub.add(file);
  const text = await fsp.readFile(file, "utf8").catch(() => null);
  return text !== null && !text.slice(0, 1500).split(/\r?\n/).includes(HUB_DIGEST);
}

/**
 * Write digests for this machine's sessions that changed since their last
 * digest. Newest first, time-boxed; Mission Control's own background runs
 * are skipped (their results are already saved to the vault as missions).
 */
export async function publishDigests(sessions: SessionSummary[], machine: string, budgetMs = 20_000): Promise<number> {
  const started = Date.now();
  const dir = path.join(digestRoot(), safeName(machine));
  await fsp.mkdir(dir, { recursive: true });
  let written = 0;
  const me = os.hostname();
  for (const s of sessions) {
    if (Date.now() - started > budgetMs || written >= 40) break;
    if (s.indexing || s.host !== me || s.userTurns < 1 || launchSurface(s.origin) === "background") continue;
    const existing = await findDigest(dir, s);
    if (existing) {
      const st = await fsp.stat(existing).catch(() => null);
      if (st && st.mtimeMs >= s.updatedAt && !(s.hub && (await unmarkedHub(existing)))) continue;
    }
    try {
      const turns = await turnsOf(s);
      if (!turns) continue;
      if (!turns.some((t) => t.role === "user")) continue;
      const md = digestMarkdown(s, turns, machine);
      const target = existing ?? path.join(dir, `${new Date(s.startedAt).toISOString().slice(0, 10)} ${safeName(s.title)} ${id8(s)}.md`);
      await replaceFile(target, md);
      written++;
    } catch {
      /* unreadable now — next pass */
    }
  }
  return written;
}

/**
 * A session's conversation as Markdown: built live from the session file when
 * it's on this machine, otherwise read from the digest its machine published.
 */
export async function conversationFor(
  s: SessionSummary,
  machineLabel: string,
  find?: string,
): Promise<{ markdown: string; source: "local" | "vault" | "backup"; found?: { messages: number; of: number; some?: boolean } } | null> {
  if (s.host === os.hostname()) {
    const turns = await turnsOf(s);
    if (turns) return find ? { ...foundMarkdown(s, turns, machineLabel, find), source: "local" } : { markdown: digestMarkdown(s, turns, machineLabel), source: "local" };
  }
  const machines = await fsp.readdir(digestRoot()).catch(() => [] as string[]);
  for (const m of machines) {
    const hit = await findDigest(path.join(digestRoot(), m), s);
    if (hit) return { markdown: await fsp.readFile(hit, "utf8"), source: "vault" };
  }
  // no digest (conversations not shared there, or not written yet): its machine's nightly backup (rule 66)
  if (s.tool === "claude") {
    const file = await import("./machineBackup").then((m) => m.backupTranscriptFile(machineLabel, s.id)).catch(() => null);
    const turns = file ? await readTurns(file, "claude").catch(() => null) : null;
    if (turns?.length) return find ? { ...foundMarkdown(s, turns, machineLabel, find), source: "backup" } : { markdown: digestMarkdown(s, turns, machineLabel), source: "backup" };
  }
  return null;
}
