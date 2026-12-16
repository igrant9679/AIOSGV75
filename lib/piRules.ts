/**
 * Pi (rule 180), the pure parts: which of Pi's tools a job gets, its models.json, and reading its session files.
 * No fs or child_process here, so scripts/test-pi.mjs covers it.
 *
 * Pi keeps one JSON-lines file per session (format version 3): a "session" header {id, timestamp, cwd}, then
 * entries; {"type":"message","message":{role,content,...}} carries the conversation. role "user" content is a
 * string or [{type:"text",text}], "assistant" content is [{type:"text"|"thinking"|"toolCall"}], "toolResult" has
 * toolCallId, toolName, content, isError. "system" messages are Pi's own prompt (left out). session_info {name}
 * is a title the person gave it.
 */

/** Daedalus's own provider name in Pi's models.json (never Pi's built-in llama.cpp provider, which didn't resolve here). */
export const PI_PROVIDER = "daedalus-qwen";

/** An id Pi accepts for --session-id and that we use in session keys: a uuid. */
export const PI_SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Pi's tools for a job. Pi has no per-command safety check of its own, so commands (bash, and powershell on
 * Windows) only when the person asked for "run commands" (permit auto, with edit access) AND this machine allows
 * commands at all (Fleet → Coding sessions). Answer only: reading tools only.
 */
export function piTools(o: { access: "answer" | "edit"; permit?: "plan" | "auto"; commandsAllowed: boolean; windows: boolean }): string[] {
  const read = ["read", "grep", "find", "ls"];
  if (o.access !== "edit" || o.permit === "plan") return read;
  const edit = [...read, "edit", "write"];
  if (o.permit === "auto" && o.commandsAllowed) return [...edit, "bash", ...(o.windows ? ["powershell"] : [])];
  return edit;
}

/** models.json for Daedalus's Pi folder: this machine's Qwen 4 through llama.cpp's router (OpenAI-compatible). */
export function piModelsJson(o: { baseUrl: string; modelId: string; contextWindow: number }): string {
  return (
    JSON.stringify(
      {
        providers: {
          [PI_PROVIDER]: {
            baseUrl: o.baseUrl,
            api: "openai-completions",
            // the router asks for no key; Pi wants a value
            apiKey: "local",
            compat: { thinkingFormat: "qwen-chat-template" },
            models: [{ id: o.modelId, name: "Qwen 4 35B-A3B (llama.cpp)", reasoning: true, contextWindow: o.contextWindow, maxTokens: 16384 }],
          },
        },
      },
      null,
      2,
    ) + "\n"
  );
}

export interface PiEntry {
  kind: "user" | "assistant" | "tool" | "note";
  ts: number;
  text?: string;
  id?: string;
  name?: string;
  args?: unknown;
  output?: string;
  isError?: boolean;
}

export interface PiParsed {
  id?: string;
  cwd?: string;
  startedAt?: number;
  updatedAt?: number;
  name?: string;
  model?: string;
  entries: PiEntry[];
  userTurns: number;
  /** the text of the last assistant message that had any */
  lastReply?: string;
  /** the last assistant message ended in an error (Pi's stopReason "error"), with its message when there is one */
  lastError?: string;
}

const time = (v: unknown): number | undefined => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : undefined;
  }
  return undefined;
};

function textOfContent(c: unknown): string {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c
    .map((b) => (b && typeof b === "object" && (b as { type?: string }).type === "text" && typeof (b as { text?: unknown }).text === "string" ? (b as { text: string }).text : ""))
    .filter(Boolean)
    .join("\n");
}

/** Read one Pi session file's text. Lines that won't parse (a file being written) are skipped. */
export function parsePiSession(raw: string): PiParsed {
  const out: PiParsed = { entries: [], userTurns: 0 };
  const calls = new Map<string, PiEntry>();
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = time(j.timestamp) ?? out.updatedAt ?? 0;
    if (j.type === "session") {
      if (typeof j.id === "string") out.id = j.id;
      if (typeof j.cwd === "string") out.cwd = j.cwd;
      out.startedAt = ts || undefined;
      out.updatedAt = ts || undefined;
      continue;
    }
    if (ts) out.updatedAt = Math.max(out.updatedAt ?? 0, ts);
    if (j.type === "session_info" && typeof j.name === "string" && j.name.trim()) out.name = j.name.trim().slice(0, 200);
    if (j.type === "model_change" && typeof j.modelId === "string") out.model = j.modelId;
    if (j.type !== "message" || !j.message || typeof j.message !== "object") continue;
    const m = j.message as Record<string, unknown>;
    if (m.role === "user") {
      const text = textOfContent(m.content).trim();
      if (!text) continue;
      out.userTurns++;
      out.entries.push({ kind: "user", ts, text });
    } else if (m.role === "assistant") {
      const blocks = Array.isArray(m.content) ? (m.content as Record<string, unknown>[]) : [];
      const text = textOfContent(blocks).trim();
      if (text) {
        out.entries.push({ kind: "assistant", ts, text });
        out.lastReply = text;
        out.lastError = undefined;
      }
      for (const b of blocks) {
        if (b?.type !== "toolCall" || typeof b.name !== "string") continue;
        const e: PiEntry = { kind: "tool", ts, id: typeof b.id === "string" ? b.id : `call-${out.entries.length}`, name: b.name, args: b.arguments };
        out.entries.push(e);
        if (e.id) calls.set(e.id, e);
      }
      if (m.stopReason === "error") out.lastError = typeof m.errorMessage === "string" && m.errorMessage.trim() ? m.errorMessage.trim().slice(0, 600) : "the model reported an error";
      else if (blocks.length) out.lastError = undefined;
    } else if (m.role === "toolResult") {
      const output = textOfContent(m.content);
      const call = typeof m.toolCallId === "string" ? calls.get(m.toolCallId) : undefined;
      if (call) {
        call.output = output;
        if (m.isError === true) call.isError = true;
      } else out.entries.push({ kind: "tool", ts, id: String(m.toolCallId ?? `result-${out.entries.length}`), name: String(m.toolName ?? "tool"), output, isError: m.isError === true || undefined });
    }
  }
  return out;
}

