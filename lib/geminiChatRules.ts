import type { DirectEntry, DirectSession } from "./directRules";

/**
 * Rule 361: a conversation of Gemini CLI, read from the file it keeps (~/.gemini/tmp/<project>/chats/session-….jsonl; before 2026 a
 * whole .json). Pure: scripts/test-direct-sessions.mjs.
 *
 * The file is a diary of changes, not a list of messages: a message written again under the same id replaces the earlier one,
 * `$set` changes what is known about the session (its `messages` replace them all), and `$rewindTo` takes back everything from
 * that message on. A step (toolCalls) is written down when it is over, so a pause in the middle of a turn looks like its end: `unsure`.
 */
interface Call {
  id?: string;
  name?: string;
  displayName?: string;
  args?: unknown;
  result?: unknown;
  resultDisplay?: unknown;
  status?: string;
}
interface Message {
  id?: string;
  timestamp?: string;
  type?: string;
  content?: unknown;
  displayContent?: unknown;
  model?: string;
  toolCalls?: Call[];
  tokens?: { input?: number; output?: number; cached?: number; thoughts?: number } | null;
}
interface Meta {
  sessionId?: string;
  startTime?: string;
  lastUpdated?: string;
  kind?: string;
  summary?: string;
  directories?: unknown;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const when = (v: unknown): number => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : 0;
};

/** The words of a message: a text, a part, or a list of them. */
function wordsOf(c: unknown): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map(wordsOf).filter(Boolean).join("\n");
  const o = c as { text?: unknown; functionResponse?: { response?: { output?: unknown; error?: unknown } } } | null;
  if (typeof o?.text === "string") return o.text;
  const r = o?.functionResponse?.response;
  if (r) return typeof r.output === "string" ? r.output : typeof r.error === "string" ? r.error : JSON.stringify(r);
  return "";
}

/** The messages and what is known about the session, after every change in the file. Null when it isn't such a file. */
export function geminiDiary(text: string): { meta: Meta; messages: Message[] } | null {
  const meta: Meta = {};
  let messages: Message[] = [];
  const know = (o: Record<string, unknown>) => {
    for (const k of ["sessionId", "startTime", "lastUpdated", "kind", "summary", "directories"] as const) if (o[k] !== undefined) (meta as Record<string, unknown>)[k] = o[k];
    if (Array.isArray(o.messages)) messages = (o.messages as Message[]).filter((m) => m && typeof m === "object");
  };
  const put = (m: Message) => {
    const i = m.id ? messages.findIndex((x) => x.id === m.id) : -1;
    if (i >= 0) messages[i] = m;
    else messages.push(m);
  };
  let whole: unknown;
  try {
    whole = JSON.parse(text);
  } catch {
    /* one record a line */
  }
  const records = whole && typeof whole === "object" && !Array.isArray(whole) ? [whole] : text.split("\n").map((l) => {
    try {
      return l.trim() ? (JSON.parse(l) as unknown) : null;
    } catch {
      return null; // its last line is still being written
    }
  });
  for (const r of records) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (o.$set && typeof o.$set === "object") know(o.$set as Record<string, unknown>);
    else if (typeof o.$rewindTo === "string") {
      const i = messages.findIndex((m) => m.id === o.$rewindTo);
      if (i >= 0) messages = messages.slice(0, i);
    } else if (typeof o.sessionId === "string") know(o);
    else if (typeof o.type === "string") put(o as Message);
  }
  return meta.sessionId ? { meta, messages } : null;
}

const STOPPED = /\b(?:cancel(?:l?ed)?|abort(?:ed)?|interrupt(?:ed)?)\b/i;

/** One conversation, or null: not one of the owner's (a sub-agent's, or nothing was ever asked). `clean` takes the program's own additions off a message. */
export function geminiSession(text: string, cwd: string, clean: (text: string) => string = (t) => t.trim()): DirectSession | null {
  const d = geminiDiary(text);
  if (!d || (d.meta.kind && d.meta.kind !== "main")) return null;
  const entries: DirectEntry[] = [];
  const s: DirectSession = { id: String(d.meta.sessionId), cwd, startedAt: when(d.meta.startTime), updatedAt: 0, userTurns: 0, firstPrompt: "", tokensIn: 0, tokensOut: 0, tokensCached: 0, open: false, pending: false, unsure: true, samples: [], entries };
  if (d.meta.summary) s.title = String(d.meta.summary).replace(/\s+/g, " ").trim().slice(0, 120);
  let began = 0;
  let calls = 0;
  let said = "";
  for (const m of d.messages) {
    const ts = when(m.timestamp) || s.updatedAt;
    s.updatedAt = Math.max(s.updatedAt, ts);
    if (!s.startedAt) s.startedAt = ts;
    if (m.type === "user") {
      const t = clean(wordsOf(m.displayContent ?? m.content));
      if (!t) continue;
      entries.push({ kind: "user", ts, text: t });
      s.userTurns++;
      if (!s.firstPrompt) s.firstPrompt = t;
      [s.open, began, calls, said] = [true, ts, 0, ""];
      s.last = undefined;
    } else if (m.type === "gemini") {
      if (m.model) s.model = m.model;
      const tk = m.tokens;
      if (tk) {
        s.tokensIn += Math.max(0, num(tk.input) - num(tk.cached));
        s.tokensCached += num(tk.cached);
        s.tokensOut += num(tk.output) + num(tk.thoughts);
        s.samples.push([ts, Math.max(0, num(tk.input) - num(tk.cached)) + num(tk.output) + num(tk.thoughts)]);
      }
      const t = wordsOf(m.content).trim();
      if (t) {
        said = t;
        entries.push({ kind: "assistant", ts, text: t });
      }
      const done = Array.isArray(m.toolCalls) ? m.toolCalls : [];
      if (!t && !done.length) continue; // only its thoughts so far: no answer, so no end
      for (const c of done) {
        calls++;
        const out = wordsOf(c.result) || (typeof c.resultDisplay === "string" ? c.resultDisplay : "");
        entries.push({ kind: "tool", ts, id: c.id, name: c.name || c.displayName || "tool", args: c.args, output: out, ...(c.status && c.status !== "success" ? { failed: true } : {}) });
      }
      // an answer without a step is the turn's end; one with steps goes on with their results, unless they were called off
      const off = done.length > 0 && done.every((c) => c.status === "cancelled");
      s.open = done.length > 0 && !off;
      s.last = s.open ? undefined : { at: ts, began: began || undefined, text: off ? "" : said, calls, ...(off ? { stopped: true as const } : {}) };
    } else if (m.type === "error" || m.type === "warning" || m.type === "info") {
      const t = wordsOf(m.content).trim();
      if (!t) continue;
      entries.push({ kind: "note", ts, text: t.slice(0, 2_000) });
      if (s.open && (m.type === "error" || STOPPED.test(t))) {
        s.open = false;
        s.last = { at: ts, began: began || undefined, text: m.type === "error" ? t : "", calls, stopped: true };
      }
    }
  }
  s.updatedAt ||= when(d.meta.lastUpdated) || s.startedAt;
  return s.userTurns ? s : null;
}
