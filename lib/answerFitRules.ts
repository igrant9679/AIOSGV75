/**
 * Rule 233: a long answer is made shorter by its shape, never cut at a character.
 *
 * Whoever reads Daedalus for the owner (the Hub, Hermes, JARVIS, Talos, the Claude connector) can take only so much
 * at a time. Until 26 Dec 2026 a longer answer was cut at 20,000 to 45,000 characters, wherever that fell: 40,000 of
 * Work's 338,000, two of 31 repositories, and never the end of a conversation, which is its newest part. Here:
 *  - every item of a list stays, the first ones with their details and the rest by name, and what isn't shown is counted;
 *  - a conversation keeps its opening and its newest messages, whole;
 *  - `find` searches the whole answer before anything is left out, so "nothing has it" is an answer;
 *  - `part` carries on where the part before stopped.
 * Pure, tested by scripts/test-answer-fit.mjs. The one reader is `talosGet` (lib/talos.ts).
 */

export interface FitAsk {
  /** only the items, messages or paragraphs that have these words ("quotes" keep words together) */
  find?: string;
  /** 1 = the start; 2 carries on where 1 stopped */
  part?: number;
  /** false: the reader can't ask again (the result of a change), so it isn't told how */
  again?: boolean;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
export const sizeOf = (v: unknown): number => (JSON.stringify(v ?? null) ?? "null").length;
const n = (x: number) => x.toLocaleString("en-US");

// ─── find ───

const MONTH_DAY = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/g;

/** The words to look for: "quoted" ones and a day ("Dec 14") stay together. */
export function findTerms(words: string): string[] {
  const out: string[] = [];
  const rest = String(words ?? "")
    .toLowerCase()
    .slice(0, 300)
    .replace(/["“”]([^"“”]+)["“”]/g, (_, p: string) => (out.push(p.replace(/\s+/g, " ").trim()), " "))
    .replace(MONTH_DAY, (_, m: string, d: string) => (out.push(`${m} ${Number(d)}`), " "));
  for (const w of rest.split(/\s+/)) {
    const t = w.replace(/^[^\p{L}\p{N}#@/\\.]+|[^\p{L}\p{N}]+$/gu, "");
    if (t) out.push(t);
  }
  return [...new Set(out.filter(Boolean))].slice(0, 12);
}

/** Is the term in the text? A term that ends in a digit isn't found inside a longer number ("dec 1" is not "dec 14"). */
function has(low: string, term: string): boolean {
  if (!/\d$/.test(term)) return low.includes(term);
  for (let at = low.indexOf(term); at >= 0; at = low.indexOf(term, at + 1)) if (!/\d/.test(low[at + term.length] ?? "")) return true;
  return false;
}
/** How many of the terms the text has. */
export const termsIn = (text: string, terms: string[]): number => {
  const low = text.toLowerCase().replace(/\s+/g, " ");
  return terms.filter((t) => has(low, t)).length;
};

/** Field names that count as words (`namesAsked`), in small letters. */
type Names = Set<string>;
const NO_NAMES: Names = new Set();
const isBlank = (x: unknown): boolean => x === null || x === undefined || x === "" || (Array.isArray(x) && !x.length) || (isObj(x) && !Object.keys(x).length);

/** Everything a value says, as text. Field names are left out, but for the ones in `names`. */
function wordsOf(v: unknown, out: string[] = [], names: Names = NO_NAMES): string[] {
  if (typeof v === "string") out.push(v);
  else if (typeof v === "number") out.push(String(v));
  else if (Array.isArray(v)) for (const x of v) wordsOf(x, out, names);
  else if (isObj(v))
    for (const [k, x] of Object.entries(v)) {
      if (names.size && names.has(k.toLowerCase()) && !isBlank(x)) out.push(k);
      wordsOf(x, out, names);
    }
  return out;
}

/**
 * "resetsAt", "usedPercent": asked for by the name of a field, which no text of the answer says (30 Dec 2026). The names that
 * then count as words: the ones that are the term, else the ones that hold it.
 */
function namesAsked(v: unknown, terms: string[]): Names {
  const said = wordsOf(v).join(" ");
  const missing = terms.filter((t) => t.length >= 2 && !termsIn(said, [t]));
  if (!missing.length) return NO_NAMES;
  const all = new Set<string>();
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) for (const y of x) walk(y);
    else if (isObj(x))
      for (const [k, y] of Object.entries(x)) {
        if (!isBlank(y)) all.add(k.toLowerCase());
        walk(y);
      }
  };
  walk(v);
  const out: Names = new Set();
  for (const t of missing) {
    if (all.has(t)) out.add(t);
    else if (t.length >= 4) for (const k of all) if (k.includes(t)) out.add(k);
  }
  return out;
}
const listOfObjects = (v: unknown): v is Obj[] => Array.isArray(v) && v.some(isObj);
/** What an item says about itself: everything but the lists of things inside it. */
const ownWords = (o: Obj, names: Names = NO_NAMES): string => wordsOf(Object.fromEntries(Object.entries(o).filter(([, x]) => !listOfObjects(x))), [], names).join(" ");

/**
 * The messages of a conversation as Markdown ("### You · Dec 14, 04:41 PM"), or null when the text isn't one. A reply's
 * own "### headings" don't start a message: only "You", or a name with a time after it.
 */
function messagesOf(text: string): { head: string; blocks: string[] } | null {
  const at = [...text.matchAll(/^### (?:You|[^\n·]{1,24}(?= · [^\n]*\d))(?: · [^\n]{1,40})?$/gm)].map((m) => m.index!);
  if (at.length < 3 || !/^### You\b/m.test(text)) return null;
  return { head: text.slice(0, at[0]).trim(), blocks: at.map((a, i) => text.slice(a, at[i + 1] ?? text.length).trim()) };
}

/**
 * Which messages of a whole conversation have the words, each with the one after it (the reply, or the owner's answer).
 * When none has them all, the ones with the most of them (`some`).
 */
export function pickMessages(messages: string[], find: string): { keep: number[]; hits: number; some?: boolean } {
  const terms = findTerms(find);
  if (!terms.length) return { keep: messages.map((_, i) => i), hits: messages.length };
  const got = messages.map((m) => termsIn(m, terms));
  const best = Math.max(0, ...got);
  if (!best) return { keep: [], hits: 0 };
  const keep = new Set<number>();
  let hits = 0;
  got.forEach((c, i) => {
    if (c < best) return;
    hits += 1;
    keep.add(i);
    if (i + 1 < messages.length) keep.add(i + 1);
  });
  return { keep: [...keep].sort((a, b) => a - b), hits, ...(best < terms.length ? { some: true } : {}) };
}

/** A long message, short: its beginning and the piece around the words looked for (which may be in its middle). */
export function aroundWords(text: string, find: string, max: number): string {
  if (text.length <= max) return text;
  const low = text.toLowerCase();
  const at = findTerms(find).map((t) => low.indexOf(t)).filter((x) => x >= 0);
  const head = Math.floor(max * 0.25);
  const from = Math.max(0, Math.min(at.length ? Math.min(...at) - Math.floor(max * 0.25) : 0, text.length - (max - head)));
  if (from <= head) return `${text.slice(0, max)}\n… (${n(text.length - max)} characters left out) …`;
  const to = from + max - head;
  return `${text.slice(0, head)}\n… (${n(from - head)} characters left out) …\n${text.slice(from, to)}${to < text.length ? `\n… (${n(text.length - to)} characters left out) …` : ""}`;
}

function findInText(text: string, terms: string[], need: number): { text: string; hits: number } {
  const conv = messagesOf(text);
  const parts = conv ? conv.blocks : text.split(/\n{2,}/);
  const keep = new Set<number>();
  let hits = 0;
  let heading = -1;
  parts.forEach((p, i) => {
    if (!conv && /^#{1,6} /.test(p)) heading = i;
    if (termsIn(p, terms) < need) return;
    hits += 1;
    if (!conv && heading >= 0) keep.add(heading);
    keep.add(i);
    if (conv && i + 1 < parts.length) keep.add(i + 1); // what came next: the reply, or the owner's answer
  });
  if (!hits) return { text: "", hits };
  const out: string[] = conv?.head ? [conv.head] : [];
  let last = -1;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (i > last + 1) out.push(`… (${i - last - 1} ${conv ? "message" : "paragraph"}${i - last - 1 === 1 ? "" : "s"} without these words)`);
    out.push(parts[i]);
    last = i;
  }
  return { text: out.join("\n\n"), hits };
}

const LONG_TEXT = 1500;

function filtered(v: unknown, terms: string[], need: number, names: Names = NO_NAMES): { v: unknown; hits: number } {
  if (typeof v === "string") {
    if (v.length > LONG_TEXT) {
      const f = findInText(v, terms, need);
      return { v: f.text, hits: f.hits };
    }
    return { v, hits: termsIn(v, terms) >= need ? 1 : 0 };
  }
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (const x of v) {
      if (isObj(x)) {
        if (termsIn(ownWords(x, names), terms) >= need) out.push(x);
        else if (termsIn(wordsOf(x, [], names).join(" "), terms) >= need) {
          // the words are in a list inside it: keep the item, with only what matches in there
          const inner = filtered(x, terms, need, names);
          out.push(inner.hits ? inner.v : x);
        }
      } else if (termsIn(wordsOf(x, [], names).join(" "), terms) >= need) out.push(x);
    }
    return { v: out, hits: out.length };
  }
  if (isObj(v)) {
    const out: Obj = {};
    let hits = 0;
    for (const [k, x] of Object.entries(v)) {
      if (((typeof x === "object" && x !== null) || (names.has(k.toLowerCase()) && !isBlank(x))) && termsIn(k, terms) >= need) {
        out[k] = x; // a map whose key is the name looked for
        hits += 1;
        continue;
      }
      const f = filtered(x, terms, need, names);
      hits += f.hits;
      if (f.hits) out[k] = f.v;
      else if (!Array.isArray(x) && sizeOf(x) <= 200) out[k] = x; // a count, a name, a date: what the rest is about
    }
    return { v: out, hits };
  }
  return { v, hits: typeof v === "number" && termsIn(String(v), terms) >= need ? 1 : 0 };
}

/** The lists an answer holds, by name, for "nothing in 31 repos and 140 activity". */
function listCounts(v: unknown, path = "", out: string[] = []): string[] {
  if (Array.isArray(v)) out.push(`${path || "list"}: ${n(v.length)}`);
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) if (out.length < 8 && typeof x === "object") listCounts(x, path ? `${path}.${k}` : k, out);
  return out;
}

// ─── shorter ───

const clipText = (s: string, max: number): string => {
  if (s.length <= max + 30) return s;
  let cut = s.slice(0, max);
  const space = cut.lastIndexOf(" ");
  if (space > max * 0.7) cut = cut.slice(0, space);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut}… (+${n(s.length - cut.length)} characters)`;
};

/** Long texts shortened and, inside a list's items, empty fields left out. Every item stays. */
function capTexts(v: unknown, max: number, inItem = false): unknown {
  if (typeof v === "string") return clipText(v, inItem ? max : max * 3);
  if (Array.isArray(v)) return v.map((x) => capTexts(x, max, true));
  if (isObj(v)) {
    const out: Obj = {};
    for (const [k, x] of Object.entries(v)) {
      if (inItem && (x === null || x === "" || (Array.isArray(x) && !x.length) || (isObj(x) && !Object.keys(x).length))) continue;
      out[k] = capTexts(x, max, inItem);
    }
    return out;
  }
  return v;
}

const NAME_FIELDS = [
  ["title", "name", "label", "what", "q", "subject", "headline", "text", "summary", "prompt", "file", "detail"],
  ["id", "key", "path"],
  ["status", "state", "level"],
  ["at", "updatedAt", "ts", "date", "createdAt", "pushedAt", "startedAt"],
  ["machine", "hostLabel", "host"],
  ["repo", "project"],
  ["byWho", "assignee", "who", "owner", "by"],
];
const NAME_OF = ["label", "name", "title", "hostLabel", "host", "kind"];
/** An item by name: what it is, its id, how it stands, when, where. */
export function briefItem(v: unknown): unknown {
  if (typeof v === "string") return clipText(v, 110);
  // a table's row: its cells, short
  if (Array.isArray(v)) return v.length <= 20 && !v.some((x) => typeof x === "object" && x !== null) ? v.map((x) => (typeof x === "string" ? clipText(x, 40) : x)) : `(${v.length} items)`;
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const group of NAME_FIELDS) {
    const k = group.find((g) => (typeof v[g] === "string" && v[g] !== "") || typeof v[g] === "number");
    if (k) out[k] = typeof v[k] === "string" ? clipText(v[k] as string, 110) : v[k];
    else {
      // who has it may be an object of its own: its name will do
      const o = group.find((g) => isObj(v[g]));
      const name = o && NAME_OF.map((g) => (v[o] as Obj)[g]).find((x) => typeof x === "string" && x);
      if (o && name) out[o] = clipText(name as string, 60);
    }
  }
  if (Object.keys(out).length < 2) for (const [k, x] of Object.entries(v)) if (Object.keys(out).length < 4 && typeof x !== "object" && !(k in out)) out[k] = typeof x === "string" ? clipText(x, 80) : x;
  return out;
}

const LEVELS: Record<string, number> = { error: 0, fail: 0, failed: 0, bad: 0, critical: 0, warn: 1, warning: 1 };
const FINISHED = /^(done|dismissed|archived|closed|finished|cancelled|canceled|dropped|expired|merged)$/i;
const timeOf = (o: unknown): number => {
  if (!isObj(o)) return 0;
  const t = o.at ?? o.updatedAt ?? o.ts ?? o.createdAt ?? o.date;
  return typeof t === "number" ? t : typeof t === "string" ? Date.parse(t) || 0 : 0;
};
/** Which items a reader should get first when not all fit: what is wrong, what isn't finished, else the newest. */
export function firstThings(list: unknown[]): { items: unknown[]; how: string } {
  const by = (rank: (o: Obj) => number, how: string) => {
    const r = list.map((x) => (isObj(x) ? rank(x) : 9));
    if (new Set(r).size < 2) return null;
    return { items: list.map((x, i) => ({ x, i })).sort((a, b) => r[a.i] - r[b.i] || a.i - b.i).map((o) => o.x), how };
  };
  const level = by((o) => LEVELS[String(o.level ?? "").toLowerCase()] ?? 2, "what is wrong first");
  if (level) return level;
  const open = by((o) => (FINISHED.test(String(o.status ?? o.state ?? "")) ? 1 : 0), "unfinished first");
  if (open) return open;
  const t = list.map(timeOf);
  if (t.length > 2 && t.every(Boolean) && t[0] < t[t.length - 1]) {
    let up = 0;
    for (let i = 1; i < t.length; i++) if (t[i] >= t[i - 1]) up += 1;
    if (up >= (t.length - 1) * 0.8) return { items: [...list].reverse(), how: "newest first" };
  }
  return { items: list, how: "" };
}

interface Ctx {
  /** how far each list or text was already told in earlier parts */
  from: Map<string, number>;
  /** what this part tells of each, for the next part */
  told: Map<string, number>;
  /** what was left out, and how much of the answer that list or text is (the reader is told of the largest first) */
  notes: { size: number; say: string }[];
  more: boolean;
}

function fitText(text: string, budget: number, ctx: Ctx, path: string): string {
  const from = ctx.from.get(path) ?? 0;
  const where = path ? `${path}: ` : "";
  const conv = messagesOf(text);
  if (conv) {
    // the newest messages, whole; the opening once, in the first part
    const { head, blocks } = conv;
    const opening = from ? "" : clipText(blocks[0], 1200);
    let left = budget - (from ? 0 : head.length) - opening.length - 120;
    const end = blocks.length - from;
    const kept: string[] = [];
    for (let i = end - 1; i >= (from ? 0 : 1); i--) {
      const b = blocks[i];
      if (JSON.stringify(b).length + 4 > left) {
        // one message longer than all there is room for: its beginning and its end
        if (!kept.length && left > 400) {
          const half = Math.floor(left * 0.35);
          kept.unshift(`${b.slice(0, half)}\n… (${n(b.length - half * 2)} characters of this message left out) …\n${b.slice(-half)}`);
        }
        break;
      }
      kept.unshift(b);
      left -= JSON.stringify(b).length + 4;
    }
    const first = end - kept.length;
    ctx.told.set(path, from + kept.length);
    const before = first - (from ? 0 : 1);
    if (before > 0) ctx.more = true;
    if (kept.length) ctx.notes.push({ size: text.length, say: `${where}messages ${n(first + 1)} to ${n(end)} of ${n(blocks.length)}${from ? "" : ", the newest, after the opening"}${before > 0 ? "; the ones before are in the next part" : ""}` });
    return [from ? "" : head, opening, before > 0 ? `… (${n(before)} earlier message${before === 1 ? "" : "s"} left out here) …` : "", ...kept].filter(Boolean).join("\n\n");
  }
  if (from >= text.length) return "";
  let end = from + Math.max(200, budget - 80);
  // what JSON adds (\n, \") counts too
  while (end > from + 200 && JSON.stringify(text.slice(from, end)).length > budget - 40) end = from + Math.floor((end - from) * 0.93);
  if (end < text.length) {
    const piece = text.slice(from, end);
    const stop = [piece.lastIndexOf("\n\n"), piece.lastIndexOf("\n"), piece.lastIndexOf(". ") + 1, piece.lastIndexOf(" ")].find((x) => x > piece.length * 0.6);
    if (stop) end = from + stop;
    if (/[\uD800-\uDBFF]/.test(text[end - 1] ?? "")) end -= 1;
    ctx.more = true;
  } else end = text.length;
  ctx.told.set(path, end);
  if (from || end < text.length) ctx.notes.push({ size: text.length, say: `${where}characters ${n(from + 1)} to ${n(end)} of ${n(text.length)}` });
  return text.slice(from, end).trim();
}

function fitList(list: unknown[], budget: number, ctx: Ctx | null, path: string): unknown[] {
  const { items: all, how } = firstThings(list);
  const from = ctx?.from.get(path) ?? 0;
  const items = all.slice(from);
  if (!items.length) return [];
  const briefs = items.map(briefItem);
  const size = briefs.map((b) => sizeOf(b) + 1);
  const allBrief = size.reduce((a, b) => a + b, 0);
  const room = budget - 90; // the line that counts the rest
  const forDetails = items.length <= 12 ? room : Math.max(room * 0.6, room - allBrief);
  // a few long items share all the room; many get a place each, the first ones with details
  const each = Math.max(500, Math.floor((room * 0.6) / 8), Math.floor(room / items.length) - 2);
  const out: unknown[] = [];
  let used = 2;
  for (const x of items) {
    const d = sizeOf(x) <= each ? x : fitValue(x, each, null, path);
    const s = sizeOf(d) + 1;
    if (used + s > forDetails) break;
    out.push(d);
    used += s;
  }
  const detailed = out.length;
  for (let i = detailed; i < items.length && used + size[i] <= room; i++) {
    out.push(briefs[i]);
    used += size[i];
  }
  const rest = items.length - out.length;
  if (rest) out.push(`… and ${n(rest)} more`);
  if (ctx) {
    // the next part starts after the ones told with their details (or, when none fitted, after the ones named)
    const step = detailed || out.length - (rest ? 1 : 0) || 1;
    ctx.told.set(path, from + step);
    if (from + step < all.length) ctx.more = true;
    const named = items.length - detailed - rest;
    ctx.notes.push({
      size: sizeOf(list),
      say: `${path || "the list"}: ${n(list.length)} in all${how ? `, ${how}` : ""}; ${from ? `from ${n(from + 1)} on, ` : ""}${n(detailed)} with details${named ? `, the next ${n(named)} by name only` : ""}${rest ? `, ${n(rest)} not shown` : ""}`,
    });
  }
  return out;
}

function fitValue(v: unknown, budget: number, ctx: Ctx | null, path: string): unknown {
  const paged = !!ctx && ctx.from.size > 0;
  if (!paged && sizeOf(v) <= budget) return v;
  if (typeof v === "string") return ctx ? fitText(v, budget, ctx, path) : clipText(v, Math.max(60, budget - 40));
  if (Array.isArray(v)) return ctx?.from.has(path) || !paged ? fitList(v, budget, ctx, path) : [];
  if (!isObj(v)) return v;
  const entries = Object.entries(v).map(([k, x]) => ({ k, x, s: sizeOf(x) + k.length + 4 }));
  // a map of many alike ("repo": its places): the entries that fit, whole, and the names of the others
  const alike = entries.length > 8 && (entries.every((e) => Array.isArray(e.x)) || entries.every((e) => isObj(e.x)));
  if (alike) {
    if (paged) return {};
    const kept: Obj = {};
    const names: string[] = [];
    let used = 2;
    for (const e of entries) {
      if (used + e.s <= budget * 0.75) {
        kept[e.k] = e.x;
        used += e.s;
      } else names.push(e.k);
    }
    if (names.length) kept["…"] = clipText(`and ${n(names.length)} more: ${names.join(", ")}`, Math.max(60, budget - used - 60));
    if (names.length) ctx?.notes.push({ size: sizeOf(v), say: `${path}: ${n(entries.length)} in all, ${n(entries.length - names.length)} shown` });
    return kept;
  }
  const small = entries.filter((e) => e.s <= 200);
  const big = entries.filter((e) => e.s > 200).sort((a, b) => a.s - b.s);
  const out: Obj = {};
  let left = budget - 2;
  const keptSmall = new Set<string>();
  let dropped = 0;
  for (const e of small) {
    // a map with hundreds of small entries is a list too
    if (e.s > left - big.length * 200 && keptSmall.size > 3) {
      dropped += 1;
      continue;
    }
    keptSmall.add(e.k);
    left -= e.s;
  }
  const fitted = new Map<string, unknown>();
  // the longer a field, the bigger its share, but not in proportion: a side table may not crowd out the list asked for,
  // nor the list the side table
  const weight = (e: { s: number }) => Math.sqrt(e.s);
  big.forEach((e, i) => {
    const share = Math.floor((left * weight(e)) / big.slice(i).reduce((t, x) => t + weight(x), 0));
    const p = path ? `${path}.${e.k}` : e.k;
    // a later part tells only what the earlier ones left out
    const again = paged && ![...ctx!.from.keys()].some((q) => q === p || q.startsWith(`${p}.`));
    if (again) return;
    const f = share < 60 ? "(left out)" : e.s <= share && !paged ? e.x : fitValue(e.x, share - e.k.length - 4, ctx, p);
    fitted.set(e.k, f);
    left -= sizeOf(f) + e.k.length + 4;
  });
  for (const e of entries) {
    if (keptSmall.has(e.k)) out[e.k] = e.x;
    else if (fitted.has(e.k)) out[e.k] = fitted.get(e.k);
  }
  if (dropped) out["…"] = `and ${n(dropped)} more`;
  return out;
}

/** Shorter by shape. `told` is how far each list went, for the next part. */
function shorten(data: unknown, max: number, from: Map<string, number>): { v: unknown; notes: string[]; more: boolean; told: Map<string, number> } {
  const ctx: Ctx = { from, told: new Map(), notes: [], more: false };
  if (!from.size) {
    // a text that is most of the answer (a conversation, a note) is told by its parts, not clipped
    const bigText = typeof data === "string" || (isObj(data) && Object.values(data).some((x) => typeof x === "string" && x.length > max * 0.5));
    if (!bigText) {
      for (const cap of [2000, 800, 300, 160]) {
        const w = capTexts(data, cap);
        if (sizeOf(w) <= max) return { v: w, notes: [`everything is here, with texts shortened to ${n(cap)} characters`], more: false, told: ctx.told };
      }
    }
  }
  const base = capTexts(data, 100_000_000); // empty fields out
  const v = fitValue(base, max, ctx, "");
  const big = ctx.notes.sort((a, b) => b.size - a.size);
  return { v, notes: [...big.slice(0, 5).map((x) => x.say), ...(big.length > 5 ? [`${n(big.length - 5)} smaller lists shortened too`] : [])], more: ctx.more, told: ctx.told };
}

/** A conversation read from its vault copy: how many messages that copy says it leaves out (lib/sessionDigest.ts). */
function missingMessages(data: unknown): number {
  for (const x of isObj(data) ? Object.values(data) : [data]) {
    const m = typeof x === "string" ? /^\*… (\d+) earlier messages omitted …\*$/m.exec(x) : null;
    if (m) return Number(m[1]);
  }
  return 0;
}

const withNote = (v: unknown, note: string): unknown => (isObj(v) ? { _shortened: note, ...v } : { _shortened: note, [typeof v === "string" ? "text" : "list"]: v });

/** An answer no longer than `max` characters of JSON, with its shape kept and a first line that says what was left out. */
export function fitAnswer(data: unknown, max: number, ask: FitAsk = {}): unknown {
  let v = data;
  const total = sizeOf(data);
  const said: string[] = [];
  const terms = findTerms(ask.find ?? "");
  if (terms.length) {
    const missing = missingMessages(data);
    const but = missing ? ` But the copy it came from leaves out ${n(missing)} earlier messages, so this doesn't settle it: /api/hub/search?q=<words> looks in whole conversations.` : "";
    const names = namesAsked(data, terms);
    const byName = names.size ? ` (${[...names].slice(0, 4).map((k) => `"${k}"`).join(", ")}: a field's name)` : "";
    let f = filtered(data, terms, terms.length, names);
    if (f.hits) said.push(`Only what has ${terms.map((t) => `"${t}"`).join(" and ")}${byName}: ${n(f.hits)} found in the whole answer (${n(total)} characters).${but}`);
    else {
      // the closest there is: what has the most of the words
      let need = terms.length;
      while (!f.hits && --need > 0) f = filtered(data, terms, need, names);
      if (f.hits) said.push(`Nothing in the whole answer has all of ${terms.map((t) => `"${t}"`).join(", ")}; these ${n(f.hits)} have ${need} of the ${terms.length}.${but}`);
    }
    if (!f.hits) {
      const lists = listCounts(data);
      return { _shortened: `Nothing here has ${terms.map((t) => `"${t}"`).join(" or ")}. The whole answer was searched (${n(total)} characters${lists.length ? `; ${lists.join(", ")}` : ""}).${but}`, found: 0 };
    }
    v = f.v;
  }
  const part = Math.max(1, Math.min(50, Math.floor(Number(ask.part) || 1)));
  if (part === 1 && sizeOf(v) + (said.length ? 300 : 0) <= max) return said.length ? withNote(v, said.join(" ")) : v;
  const room = Math.max(600, max - 900); // the note itself
  let from = new Map<string, number>();
  let r = shorten(v, room, from);
  for (let p = 2; p <= part; p++) {
    if (!r.more) return { _shortened: `There is no part ${part}: part ${p - 1} was the last.` };
    from = new Map([...from, ...r.told]);
    r = shorten(v, room, from);
  }
  const how =
    ask.again === false
      ? ""
      : ` To read more: ${r.more ? `part=${part + 1} carries on; ` : ""}find=<words> searches the whole of it and gives what matches in full.`;
  const why = `${said.length ? `${said.join(" ")} ` : ""}${said.length ? "That is" : "The whole answer is"} ${n(sizeOf(v))} characters, so Daedalus shortened it${part > 1 ? ` (this is part ${part})` : ""}: ${r.notes.join("; ") || "long parts left out"}.`;
  const out = withNote(r.v, `${why.slice(0, 860 - how.length)}${how}`);
  return out;
}

/** Several answers in one prompt: each gets its share, and what a short one leaves goes to the longer ones. */
export function fitAll(answers: { key: string; data: unknown; ask?: FitAsk }[], max: number): Record<string, unknown> {
  const sized = answers.map((a) => ({ ...a, s: sizeOf(a.data) + a.key.length + 4 })).sort((a, b) => a.s - b.s);
  let left = max - 2;
  const got = new Map<string, unknown>();
  sized.forEach((a, i) => {
    const share = Math.floor(left / (sized.length - i));
    const f = fitAnswer(a.data, Math.max(700, share - a.key.length - 4), a.ask);
    got.set(a.key, f);
    left -= sizeOf(f) + a.key.length + 4;
  });
  return Object.fromEntries(answers.map((a) => [a.key, got.get(a.key)]));
}

/** `find` and `part` out of an address ("/api/work?find=publisher&part=2"): they are the reader's, not the endpoint's. */
export function splitAsk(path: string): { path: string; ask: FitAsk } {
  const at = path.indexOf("?");
  if (at < 0) return { path, ask: {} };
  const ask: FitAsk = {};
  const rest = path
    .slice(at + 1)
    .split("&")
    .filter((pair) => {
      const [k, v = ""] = [pair.split("=")[0], pair.slice(pair.indexOf("=") + 1)];
      if (k !== "find" && k !== "part") return true;
      let val = v.replace(/\+/g, " ");
      try {
        val = decodeURIComponent(val);
      } catch {
        /* as written */
      }
      if (k === "find" && val.trim()) ask.find = val.trim().slice(0, 300);
      if (k === "part" && Number(val) > 0) ask.part = Math.floor(Number(val));
      return false;
    });
  return { path: rest.length ? `${path.slice(0, at)}?${rest.join("&")}` : path.slice(0, at), ask };
}
