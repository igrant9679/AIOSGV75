import type { DirectEntry, DirectSession } from "./directRules";

/**
 * Rule 361: a conversation of ZCode, Z.ai's own app for GLM, from the rows of its database (~/.zcode/cli/db/db.sqlite): a `session`, its
 * `message` rows (who, when, which model, how it ended) and their `part` rows (words, steps). Pure: scripts/test-direct-sessions.mjs.
 */
export interface ZRow {
  id: string;
  directory?: string | null;
  title?: string | null;
  time_created?: number | null;
  time_updated?: number | null;
}
export interface ZMessage {
  id: string;
  time_created?: number | null;
  time_updated?: number | null;
  /** JSON */
  data: string;
}
export interface ZPart {
  message_id: string;
  data: string;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const json = (s: string): Record<string, unknown> => {
  try {
    return obj(JSON.parse(s));
  } catch {
    return {};
  }
};
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "bigint" ? Number(v) : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** `messages` and `parts` in their order. Null when nobody asked anything in it. */
export function zcodeSession(row: ZRow, messages: ZMessage[], parts: ZPart[], clean: (text: string) => string = (t) => t.trim()): DirectSession | null {
  const of = new Map<string, Record<string, unknown>[]>();
  for (const p of parts) {
    const l = of.get(p.message_id);
    if (l) l.push(json(p.data));
    else of.set(p.message_id, [json(p.data)]);
  }
  const entries: DirectEntry[] = [];
  const s: DirectSession = { id: row.id, cwd: str(row.directory), startedAt: num(row.time_created), updatedAt: num(row.time_created), userTurns: 0, firstPrompt: "", tokensIn: 0, tokensOut: 0, tokensCached: 0, open: false, pending: false, samples: [], entries };
  const title = str(row.title).replace(/\s+/g, " ").trim();
  if (title && !/^(?:new|untitled) (?:session|chat|task)\b/i.test(title)) s.title = title.slice(0, 120);
  let began = 0;
  let calls = 0;
  let said = "";
  for (const m of messages) {
    const d = json(m.data);
    if (str(obj(d.semantics).transcriptVisibility) === "hidden") continue; // the program's own notes to the model
    const t = obj(d.time);
    const ts = num(t.created) || num(m.time_created) || s.updatedAt;
    const ended = num(t.completed);
    s.updatedAt = Math.max(s.updatedAt, ts, ended);
    const ps = of.get(m.id) ?? [];
    const words = ps.filter((p) => p.type === "text" && p.synthetic !== true && p.ignored !== true).map((p) => str(p.text)).join("\n").trim();
    if (d.role === "user") {
      const text = clean(words);
      if (!text) continue;
      entries.push({ kind: "user", ts, text });
      s.userTurns++;
      if (!s.firstPrompt) s.firstPrompt = text;
      [s.open, s.pending, began, calls, said] = [true, false, ts, 0, ""];
      s.last = s.asking = undefined;
      continue;
    }
    if (d.role !== "assistant") continue;
    if (str(d.modelID)) s.model = str(d.modelID);
    const tk = obj(d.tokens);
    const cache = obj(tk.cache);
    s.tokensIn += num(tk.input) + num(cache.write);
    s.tokensCached += num(cache.read);
    s.tokensOut += num(tk.output) + num(tk.reasoning);
    if (d.tokens) s.samples.push([ts, num(tk.input) + num(cache.write) + num(tk.output) + num(tk.reasoning)]);
    let waits = false;
    let steps = 0;
    s.asking = undefined;
    for (const p of ps) {
      if (p.type === "text" && p.synthetic !== true && str(p.text).trim()) {
        said = str(p.text).trim();
        entries.push({ kind: "assistant", ts: num(obj(p.time).start) || ts, text: said });
      } else if (p.type === "tool") {
        const st = obj(p.state);
        const how = str(st.status);
        calls++;
        steps++;
        const at = num(obj(st.time).end) || num(obj(st.time).start) || ts;
        s.updatedAt = Math.max(s.updatedAt, at);
        if (how === "pending" || how === "running") {
          waits = true;
          if (p.tool === "question") {
            const q = obj((obj(st.input).questions as unknown[] | undefined)?.[0]);
            const text = str(q.question).replace(/\s+/g, " ").trim();
            const options = (Array.isArray(q.options) ? q.options : []).map((o) => str(obj(o).label).trim()).filter(Boolean).slice(0, 6);
            if (text) s.asking = { at: num(obj(st.time).start) || ts, text, options };
          }
        }
        entries.push({
          kind: "tool",
          ts: num(obj(st.time).start) || ts,
          id: str(p.callID) || undefined,
          name: str(p.tool) || "tool",
          args: st.input,
          ...(how === "completed" ? { output: str(st.output) } : how === "error" ? { output: str(st.error), failed: true } : {}),
        });
      }
    }
    const wrong = obj(d.error);
    if (d.error) {
      const why = str(obj(wrong.data).message) || str(wrong.message) || str(wrong.name) || "It stopped with an error.";
      if (!/abort/i.test(str(wrong.name))) entries.push({ kind: "note", ts: ended || ts, text: why.slice(0, 2_000) });
      [s.open, s.pending] = [false, false];
      s.asking = undefined;
      s.last = { at: ended || s.updatedAt, began: began || undefined, text: /abort/i.test(str(wrong.name)) ? "" : why, calls, stopped: true };
      continue;
    }
    const goesOn = /tool/i.test(str(d.finish)) || (!str(d.finish) && steps > 0);
    s.open = !ended || goesOn;
    s.pending = s.open && waits;
    if (!s.pending) s.asking = undefined;
    s.last = s.open ? undefined : { at: ended, began: began || undefined, text: said, calls };
  }
  return s.userTurns ? s : null;
}
