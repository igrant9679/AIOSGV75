import { asksByTool } from "./needsYouRules";
import { cleanPromptText, findSessionFile, readDirect, textOf, type SessionSummary } from "./sessions";
import { codexLines, isStepResult, overCodex } from "./codexFile";
import { codexWrote, type DirectSession } from "./directRules";
import { redactSecrets } from "./sessionDigest";
import { hermesMessages } from "./hermesSessions";
import { readAcpSession } from "./acpStore";
import { claudeTranscript } from "./sessionTools";
import { eachLine, readOn, type Place } from "./growingFile";
import { rowWords } from "./stepWords";
import { asMessage, QUEUED_MARK, type QueuedLine } from "./midTurnRules";

/**
 * The COMPLETE thread of a Claude Code / Codex session, for the Projects page:
 * every message and reply, every tool call with its input, and every tool
 * result. Unlike the conversation digest (lib/sessionDigest.ts), nothing is
 * left out — long inputs/outputs are clipped, and likely secrets redacted.
 * Read live from the session file on the machine that owns it.
 */

export type ThreadEntry =
  | { kind: "user"; ts: number; text: string; images?: string[] }
  | { kind: "assistant"; ts: number; text: string }
  | { kind: "tool"; ts: number; id: string; name: string; summary: string; input: string; output?: string; isError?: boolean; images?: string[] }
  | { kind: "note"; ts: number; text: string };

export interface Thread {
  key: string;
  entries: ThreadEntry[];
  /** entries in the whole session; `entries` is the newest `limit` of them unless `all` */
  total: number;
  truncated: boolean;
}

const MAX_TEXT = 20_000;
const MAX_TOOL_IN = 4_000;
const MAX_TOOL_OUT = 6_000;
/** a question asked through a tool, or a plan to approve: cut in the middle it couldn't be read as one (askFromTool, rule 343) */
const MAX_ASK_IN = 200_000;

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.6);
  return `${text.slice(0, head)}\n… (${text.length - max} characters omitted) …\n${text.slice(text.length - (max - head))}`;
}

const tidy = (s: string, max: number) => clip(redactSecrets(s), max);
const inputOf = (name: string, input: unknown) => tidy(stringify(input), asksByTool(name) ? MAX_ASK_IN : MAX_TOOL_IN);

/** One-line description of a tool call, e.g. `Bash: npm run build` or `Edit: lib/foo.ts`. */
export function summarize(name: string, input: unknown): string {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const pick = (...ks: string[]) => {
    for (const k of ks) if (typeof i[k] === "string" && (i[k] as string).trim()) return (i[k] as string).trim();
    return "";
  };
  let detail = pick("command", "cmd", "file_path", "path", "pattern", "url", "query", "description", "prompt", "skill");
  if (!detail && Array.isArray(i.command)) detail = (i.command as unknown[]).join(" ");
  if (!detail && typeof input === "string") detail = input;
  detail = detail.replace(/\s+/g, " ");
  return detail ? `${name}: ${detail.slice(0, 160)}` : name;
}

function stringify(v: unknown): string {
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => {
        const o = c as { type?: string; text?: string };
        // Claude: {type:"text"}; Codex: {type:"input_text"} / {type:"output_text"}
        if (typeof o?.text === "string") return o.text;
        if (o?.type === "image" || o?.type === "input_image") return "[image]";
        return stringify(c);
      })
      .join("\n");
  }
  return stringify(content);
}

/**
 * Pictures in a Claude transcript (rule 77): screenshots a tool returned, images Claude read, pictures the owner
 * pasted. The thread carries only a REFERENCE to each ("<line>.<block>" or "<line>.<block>.<part>": where it sits
 * in the session file); `readThreadImage` reads one when the page shows it. Nothing is copied or cached.
 */
const IMAGE_REF_RE = /^\d{1,9}\.\d{1,4}(\.\d{1,4})?$/;
const MAX_IMAGE_B64 = 12 * 1024 * 1024;
const isImage = (c: unknown) => (c as { type?: string })?.type === "image";

/** One picture of a session on THIS machine, by its reference; null when it isn't there (or isn't a picture). */
export async function readThreadImage(key: string, ref: string): Promise<{ mediaType: string; data: string } | null> {
  if (!IMAGE_REF_RE.test(ref)) return null;
  const file = await findSessionFile(key);
  if (!file) return null;
  const [ln, bi, pi] = ref.split(".").map(Number);
  let found: { mediaType: string; data: string } | null = null;
  if (key.startsWith("codex:")) {
    await codexLines(file, (line, n) => {
      if (n < ln) return;
      try {
        const p = (JSON.parse(line) as { payload?: { content?: unknown; output?: unknown } }).payload;
        const list = Array.isArray(p?.content) ? p.content : Array.isArray(p?.output) ? p.output : [];
        const url = (list[bi] as { type?: string; image_url?: unknown } | undefined)?.image_url;
        const at = isCodexImage(list[bi]) && typeof url === "string" ? url.indexOf(";base64,") : -1;
        // only a picture that stands in the file itself: an address is never followed
        const type = at > 0 ? /^data:(image\/(?:png|jpeg|webp|gif))$/.exec((url as string).slice(0, at))?.[1] : undefined;
        if (type && (url as string).length <= MAX_IMAGE_B64) found = { mediaType: type, data: (url as string).slice(at + 8) };
      } catch {
        /* not a line with a picture */
      }
      return false;
    }).catch(() => {});
    return found;
  }
  if (!key.startsWith("claude:") && !key.startsWith("glm:")) return null;
  try {
    await eachLine(
      file,
      (line) => {
        const o = JSON.parse(line) as { message?: { content?: unknown } } & QueuedLine;
        const blocks = (o.message ?? asMessage(o)?.message)?.content;
        let b: unknown = Array.isArray(blocks) ? blocks[bi] : undefined;
        if (pi !== undefined) {
          const inner = (b as { content?: unknown })?.content;
          b = Array.isArray(inner) ? inner[pi] : undefined;
        }
        const src = (b as { type?: string; source?: { type?: string; media_type?: string; data?: string } })?.source;
        if (isImage(b) && src?.type === "base64" && typeof src.data === "string" && src.data.length <= MAX_IMAGE_B64) {
          found = { mediaType: /^image\/(png|jpeg|webp|gif)$/.test(src.media_type ?? "") ? src.media_type! : "image/png", data: src.data };
        }
        return false;
      },
      { fromLine: ln, near: "thread" }, // rule 341: a picture of the last steps, without reading the way there
    );
  } catch {
    return null;
  }
  return found;
}

/** A thread as far as its file was read. `dropped`: entries before `out`, let go so a session of months doesn't fill the memory. */
interface ThreadSoFar {
  out: ThreadEntry[];
  tools: Map<string, Extract<ThreadEntry, { kind: "tool" }>>;
  dropped: number;
  /** when its last line was written (rule 361) */
  at?: number;
  /** rule 341: lines a reading could begin at: each starts an entry of its own. The first is the newest with enough entries after it. */
  places: Place[];
}
const freshThread = (before = 0): ThreadSoFar => ({ out: [], tools: new Map(), dropped: before, places: [] });
const THREAD_WANTED = ['"type":"user"', '"type":"assistant"', '"type":"system"', QUEUED_MARK];
/** what is kept of a thread between two looks (rule 287); whoever wants more reads the whole file */
const KEEP_ENTRIES = 2_000;
const PLACE_EVERY = 200;

/** Entries from long ago aren't kept between two looks. */
function letGo(t: ThreadSoFar): void {
  if (t.out.length < KEEP_ENTRIES * 2) return;
  const gone = t.out.splice(0, t.out.length - KEEP_ENTRIES);
  t.dropped += gone.length;
  for (const e of gone) if (e.kind === "tool") t.tools.delete(e.id);
}

/** One more line; now and then it notes where a later reading may begin (rule 341). */
function threadLineAt(t: ThreadSoFar, line: string, ln: number, at: number): void {
  const before = t.dropped + t.out.length;
  const joins = t.out[t.out.length - 1]?.kind === "assistant"; // its words may go on in this line: a reading from here would make two of it
  threadLine(t, line, ln);
  const total = t.dropped + t.out.length;
  if (joins || total === before || before < (t.places[t.places.length - 1]?.before ?? 0) + PLACE_EVERY) return;
  t.places.push({ offset: at, lines: ln, before });
  while (t.places.length > 1 && total - t.places[1].before >= KEEP_ENTRIES) t.places.shift();
}

/** The newest `limit` entries (0 = all) and how many there are. */
async function claudeThread(file: string, limit: number): Promise<{ entries: ThreadEntry[]; total: number }> {
  if (limit <= 0 || limit > KEEP_ENTRIES) {
    const t = freshThread();
    await eachLine(file, (line, ln) => threadLine(t, line, ln), { want: THREAD_WANTED });
    return { entries: limit > 0 ? t.out.slice(-limit) : t.out, total: t.out.length };
  }
  return readOn({
    name: "thread",
    file,
    want: THREAD_WANTED,
    fresh: () => freshThread(),
    take: (t, line, ln, at) => {
      threadLineAt(t, line, ln, at);
      letGo(t);
    },
    // copies: a tool's result is written into its entry when it comes
    done: (t) => ({ entries: t.out.slice(-limit).map((e) => ({ ...e })), total: t.dropped + t.out.length }),
    end: {
      begins: (t) => (t.places.length && t.dropped + t.out.length - t.places[0].before >= KEEP_ENTRIES ? t.places[0] : undefined),
      from: (p) => ({ ...freshThread(p.before), places: [{ offset: p.offset, lines: p.lines, before: p.before }] }),
    },
  });
}

function threadLine(t: ThreadSoFar, line: string, ln: number): void {
  const { out, tools } = t;
  let o: {
    type?: string;
    subtype?: string;
    content?: string;
    isMeta?: boolean;
    isSidechain?: boolean;
    isCompactSummary?: boolean;
    timestamp?: string;
    message?: { content?: unknown };
  };
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  if (o.type === "attachment") {
    // what the owner said while it worked is a message like any other (rule 293)
    const m = asMessage(o as QueuedLine);
    if (!m) return;
    o = m;
  }
  if (o.isSidechain) return; // subagent chatter: its result comes back as the Task tool's output
  const ts = o.timestamp ? Date.parse(o.timestamp) : 0;
  if (o.type === "system") {
    if (o.subtype === "compact_boundary") out.push({ kind: "note", ts, text: "Conversation compacted (earlier context summarized)" });
    return;
  }
  if (o.isCompactSummary) {
    out.push({ kind: "note", ts, text: "Summary of the earlier conversation was loaded" });
    return;
  }
  if (o.isMeta || !o.message) return;
  const content = o.message.content;
  if (o.type === "user") {
    if (Array.isArray(content) && content.some((c) => (c as { type?: string })?.type === "tool_result")) {
      (content as { type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean }[]).forEach((c, ci) => {
        if (c?.type !== "tool_result") return;
        const call = c.tool_use_id ? tools.get(c.tool_use_id) : undefined;
        if (call) {
          call.output = tidy(resultText(c.content), MAX_TOOL_OUT);
          call.isError = Boolean(c.is_error);
          const imgs = Array.isArray(c.content) ? c.content.map((x, j) => (isImage(x) ? `${ln}.${ci}.${j}` : "")).filter(Boolean) : [];
          if (imgs.length) call.images = imgs;
        }
      });
      return;
    }
    const text = cleanPromptText(textOf(content));
    const pasted = Array.isArray(content) ? content.map((x, ci) => (isImage(x) ? `${ln}.${ci}` : "")).filter(Boolean) : [];
    if (text || pasted.length) out.push({ kind: "user", ts, text: tidy(text, MAX_TEXT), ...(pasted.length ? { images: pasted } : {}) });
  } else if (o.type === "assistant" && Array.isArray(content)) {
    for (const c of content as { type?: string; text?: string; id?: string; name?: string; input?: unknown }[]) {
      if (c?.type === "text" && c.text?.trim()) {
        const last = out[out.length - 1];
        // the model streams one reply as several records - keep it one bubble
        if (last?.kind === "assistant") last.text = tidy(`${last.text}\n\n${c.text.trim()}`, MAX_TEXT);
        else out.push({ kind: "assistant", ts, text: tidy(c.text.trim(), MAX_TEXT) });
      } else if (c?.type === "tool_use" && c.name) {
        const call: Extract<ThreadEntry, { kind: "tool" }> = {
          kind: "tool",
          ts,
          id: c.id ?? `${ts}-${t.dropped + out.length}`,
          name: c.name,
          summary: redactSecrets(rowWords(c.name, c.input, summarize(c.name, c.input))),
          input: inputOf(c.name, c.input ?? {}),
        };
        if (c.id) tools.set(c.id, call);
        out.push(call);
      }
    }
  }
}

const CODEX_WANTED = ['"type":"response_item"', '"type":"compacted"', '"type":"turn_aborted"', '"type":"task_complete"'];
const isCodexImage = (c: unknown) => (c as { type?: string })?.type === "input_image";

/** The newest `limit` entries of a Codex session (0 = all) and how many there are; read on while it grows (rule 361). */
async function codexThread(file: string, limit: number): Promise<{ entries: ThreadEntry[]; total: number }> {
  if (limit <= 0 || limit > KEEP_ENTRIES) {
    const t = freshThread();
    await codexLines(file, (line, ln) => codexThreadLine(t, line, ln), CODEX_WANTED);
    return { entries: limit > 0 ? t.out.slice(-limit) : t.out, total: t.out.length };
  }
  return overCodex({
    name: "codex-thread",
    file,
    want: CODEX_WANTED,
    fresh: () => freshThread(),
    take: (t, line, ln) => {
      codexThreadLine(t, line, ln);
      letGo(t);
    },
    lastAt: (t) => t.at ?? 0,
    done: (t) => ({ entries: t.out.slice(-limit).map((e) => ({ ...e })), total: t.dropped + t.out.length }),
  });
}

function codexThreadLine(t: ThreadSoFar, line: string, ln: number): void {
  const { out, tools } = t;
  let o: {
    type?: string;
    timestamp?: string;
    payload?: { type?: string; role?: string; content?: unknown; name?: string; arguments?: string; input?: string; call_id?: string; output?: unknown; action?: unknown; error?: { message?: unknown } | null };
  };
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  const p = o.payload;
  const ts = o.timestamp ? Date.parse(o.timestamp) : 0;
  if (ts) t.at = ts;
  if (o.type === "compacted") {
    out.push({ kind: "note", ts, text: "Conversation compacted (earlier context summarized)" });
    return;
  }
  if (o.type === "event_msg" && p?.type === "turn_aborted") out.push({ kind: "note", ts, text: "Stopped before it was done" });
  if (o.type === "event_msg" && p?.type === "task_complete" && typeof p.error?.message === "string") out.push({ kind: "note", ts, text: tidy(`Codex stopped with an error: ${p.error.message}`, 2_000) });
  if (o.type !== "response_item" || !p) return;
  if (p.type === "message") {
    if (p.role === "user") {
      const text = cleanPromptText(textOf(p.content));
      const pasted = Array.isArray(p.content) ? p.content.map((x, i) => (isCodexImage(x) ? `${ln}.${i}` : "")).filter(Boolean) : [];
      if (text || pasted.length) out.push({ kind: "user", ts, text: tidy(text, MAX_TEXT), ...(pasted.length ? { images: pasted } : {}) });
    } else if (p.role === "assistant") {
      const text = codexWrote(textOf(p.content).trim());
      if (!text) return;
      const last = out[out.length - 1];
      if (last?.kind === "assistant") last.text = tidy(`${last.text}\n\n${text}`, MAX_TEXT);
      else out.push({ kind: "assistant", ts, text: tidy(text, MAX_TEXT) });
    }
  } else if (p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call") {
    const raw = p.arguments ?? p.input ?? p.action ?? {};
    let parsed: unknown = raw;
    if (typeof raw === "string") {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = raw;
      }
    }
    const name = p.name ?? (p.type === "local_shell_call" ? "shell" : "tool");
    const call: Extract<ThreadEntry, { kind: "tool" }> = {
      kind: "tool",
      ts,
      id: p.call_id ?? `${ts}-${t.dropped + out.length}`,
      name,
      summary: redactSecrets(rowWords(name, parsed, summarize(name, parsed))),
      input: inputOf(name, parsed),
    };
    if (p.call_id) tools.set(p.call_id, call);
    out.push(call);
  } else if (isStepResult(p.type ?? "")) {
    const call = p.call_id ? tools.get(p.call_id) : undefined;
    if (!call) return;
    let text = p.output;
    if (typeof text === "string") {
      // function outputs are often {"output": "...", "metadata": {...}}
      try {
        const j = JSON.parse(text) as { output?: string; metadata?: { exit_code?: number } };
        if (typeof j.output === "string") {
          text = j.output;
          if (j.metadata?.exit_code) call.isError = true;
        }
      } catch {
        /* plain text */
      }
    }
    call.output = tidy(resultText(text), MAX_TOOL_OUT);
    const imgs = Array.isArray(text) ? text.map((x, i) => (isCodexImage(x) ? `${ln}.${i}` : "")).filter(Boolean) : [];
    if (imgs.length) call.images = imgs;
  }
}

/** A conversation another program keeps (Gemini CLI, ZCode), as its reader hands it over (rule 361). */
function directThread(s: DirectSession): ThreadEntry[] {
  return s.entries.map((e, i): ThreadEntry => {
    if (e.kind !== "tool") return { kind: e.kind, ts: e.ts, text: tidy(e.text ?? "", MAX_TEXT) };
    const name = e.name ?? "tool";
    return { kind: "tool", ts: e.ts, id: e.id ?? `s${i}`, name, summary: redactSecrets(rowWords(name, e.args, summarize(name, e.args))), input: inputOf(name, e.args ?? {}), ...(e.output === undefined ? {} : { output: tidy(e.output, MAX_TOOL_OUT) }), ...(e.failed ? { isError: true } : {}) };
  });
}

/** Hermes: messages from its database. An assistant message lists its tool calls; a `tool` message answers one by id. */
function hermesThread(id: string): ThreadEntry[] {
  const out: ThreadEntry[] = [];
  const calls = new Map<string, Extract<ThreadEntry, { kind: "tool" }>>();
  for (const m of hermesMessages(id)) {
    if (m.role === "user") {
      const text = cleanPromptText(m.text);
      if (text) out.push({ kind: "user", ts: m.ts, text: tidy(text, MAX_TEXT) });
    } else if (m.role === "assistant") {
      if (m.text.trim()) out.push({ kind: "assistant", ts: m.ts, text: tidy(m.text.trim(), MAX_TEXT) });
      for (const c of m.toolCalls) {
        const t: Extract<ThreadEntry, { kind: "tool" }> = { kind: "tool", ts: m.ts, id: c.id, name: c.name, summary: summarize(c.name, c.args), input: tidy(stringify(c.args ?? ""), MAX_TOOL_IN) };
        calls.set(c.id, t);
        out.push(t);
      }
    } else if (m.role === "tool") {
      const t = m.toolCallId ? calls.get(m.toolCallId) : undefined;
      const output = tidy(m.text, MAX_TOOL_OUT);
      const failed = /^\s*\{\s*"success"\s*:\s*false\b/.test(m.text);
      if (t) {
        t.output = output;
        if (failed) t.isError = true;
      } else {
        // a result whose call was compacted away: show it rather than drop it
        out.push({ kind: "tool", ts: m.ts, id: m.toolCallId ?? `result-${out.length}`, name: m.toolName ?? "tool", summary: m.toolName ?? "tool", input: "", output, isError: failed || undefined });
      }
    }
  }
  return out;
}

/** Full thread of a session on THIS machine; null when it isn't here. `limit` keeps the newest entries. */
export async function readThread(s: Pick<SessionSummary, "key" | "tool">, limit = 600): Promise<Thread | null> {
  let all: ThreadEntry[];
  if (s.tool === "abacus") {
    // Abacus keeps the messages itself: what is on disk is each turn's prompt
    const { abacusSessions } = await import("./abacusSessions");
    const a = abacusSessions().find((x) => x.id === s.key.slice("abacus:".length));
    all = (a?.prompts ?? []).map((p, i) => ({ id: `ab-${i}`, kind: "user" as const, ts: p.at, text: p.text })) as ThreadEntry[];
    if (a) all.push({ id: "ab-note", kind: "assistant", ts: a.updatedAt, text: `_Abacus keeps its replies on its own servers, so only your messages are shown here. Open it in a terminal to read the whole conversation: \`abacusai --resume ${a.id}\` (${a.credits} credits used so far)._` } as ThreadEntry);
  } else if (s.tool === "pi") {
    // Pi (rule 180): Daedalus's own Pi folder; Pi's thinking is left out like Claude's
    const { piSessionFile, readPiSession } = await import("./piAgent");
    const file = piSessionFile(s.key.slice("pi:".length));
    const p = file ? readPiSession(file) : null;
    if (!p) return null;
    all = p.entries.map((e, i): ThreadEntry =>
      e.kind === "tool"
        ? { kind: "tool", ts: e.ts, id: e.id ?? `pi-${i}`, name: e.name ?? "tool", summary: summarize(e.name ?? "tool", e.args), input: tidy(stringify(e.args ?? ""), MAX_TOOL_IN), output: e.output === undefined ? undefined : tidy(e.output, MAX_TOOL_OUT), isError: e.isError || undefined }
        : { kind: e.kind === "user" ? "user" : e.kind === "note" ? "note" : "assistant", ts: e.ts, text: tidy(e.text ?? "", MAX_TEXT) },
    );
    if (p.lastError) all.push({ kind: "note", ts: p.updatedAt ?? Date.now(), text: `Pi stopped with an error: ${p.lastError}` });
  } else if (s.tool === "hermes") {
    all = hermesThread(s.key.slice("hermes:".length));
    if (all.length === 0) return null;
  } else if (s.tool === "acp") {
    // Mission Control's own record of the turns it ran (lib/acpStore.ts)
    const rec = await readAcpSession(s.key);
    if (!rec) return null;
    all = rec.entries.map((e) => (e.kind === "tool" ? { ...e, input: tidy(e.input, MAX_TOOL_IN), output: e.output === undefined ? undefined : tidy(e.output, MAX_TOOL_OUT) } : { ...e, text: tidy(e.text, MAX_TEXT) }));
  } else if (s.tool === "gemini" || s.tool === "zcode") {
    const d = await readDirect(s.key);
    if (!d) return null;
    all = directThread(d);
  } else {
    const file = await findSessionFile(s.key);
    if (!file) return null;
    if (claudeTranscript(s.tool)) {
      const t = await claudeThread(file, limit);
      return { key: s.key, entries: t.entries, total: t.total, truncated: t.entries.length < t.total };
    }
    const t = await codexThread(file, limit);
    return { key: s.key, entries: t.entries, total: t.total, truncated: t.entries.length < t.total };
  }
  const entries = limit > 0 && all.length > limit ? all.slice(all.length - limit) : all;
  return { key: s.key, entries, total: all.length, truncated: entries.length < all.length };
}
