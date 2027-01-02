/**
 * Rule 374: the Gemini app's conversations, out of a Google Takeout export. Pure, no imports: scripts/test-gemini-export.mjs.
 *
 * Google gives them as "My Activity → Gemini Apps": one flat list with a row for each question (and its answer as HTML), without
 * the conversation's name and often without which conversation it belongs to. Google doesn't describe the rows, and those who wrote
 * readers describe them differently (2027-01-01), so every shape told of is taken, and a file that gives nothing is said, not skipped.
 */

export interface GeminiTurn {
  at: number;
  /** the conversation's own id, when the row's address names it */
  chat?: string;
  ask: string;
  answer: string;
}
export interface GeminiChat {
  id: string;
  title: string;
  createdAt: number;
  messages: { role: "user" | "assistant"; text: string; ts: number }[];
}

type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const NAMED = /\b(?:gemini|bard)\b/i;

/** A row of Google's activity list that is about Gemini (the same list holds searches, videos and the rest). */
export function isGeminiRow(o: Row): boolean {
  return typeof o.time === "string" && ("title" in o || "details" in o) && [o.header, ...list(o.products)].some((x) => NAMED.test(str(x)));
}

const ENTITY: Record<string, string> = { nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", hellip: "…", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", amp: "&" };
const sign = (n: number): string => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "");
/** An answer's HTML as plain text: paragraphs and list points keep their lines. */
export function plainHtml(html: string): string {
  return html
    .replace(/<li\b[^<>]*>/gi, "\n- ")
    .replace(/<(?:br|\/p|\/div|\/h[1-6]|\/tr|\/pre|\/ul|\/ol)\b[^<>]*>/gi, "\n")
    .replace(/<\/?[a-z!][^<>]*>/gi, "")
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}));/gi, (all, d, x, name) => (d ? sign(Number(d)) : x ? sign(parseInt(x, 16)) : (ENTITY[String(name).toLowerCase()] ?? all)))
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .filter((l, i, all) => l || all[i - 1])
    .join("\n")
    .trim();
}

/** "https://gemini.google.com/app/1f2e3d4c5b6a7980" → that id. The app's own address names none. */
const chatIn = (url: string): string | undefined => /\bgemini\.google\.com\/[^\s?#]{0,80}?app\/(?:c[/_])?([\w-]{10,64})(?![\w-])/i.exec(url)?.[1];
/** what stands before the question in an English export; other languages have words of their own there, and keep them */
const PROMPTED = /^\s*Prompted[\s\u00a0]+/i;
const ANSWER_MAX = 20_000;

/** One question with its answer, or null for a row that holds neither ("Used an app", a setting that was changed). */
export function turnOf(o: Row): GeminiTurn | null {
  const at = Date.parse(str(o.time));
  if (!Number.isFinite(at)) return null;
  const details = list(o.details).filter((x): x is Row => typeof x === "object" && x !== null);
  const named = (re: RegExp) => details.filter((d) => re.test(str(d.name))).map((d) => str(d.value)).join("\n").trim();
  const title = str(o.title);
  const asked = PROMPTED.test(title);
  const html = list(o.safeHtmlItem).map((x) => (typeof x === "string" ? x : str((x as Row | null)?.html))).join("\n");
  const answer = (plainHtml(html) || plainHtml(named(/^response$/i))).slice(0, ANSWER_MAX);
  const ask = named(/^(?:request|prompt)$/i) || (asked ? title.replace(PROMPTED, "") : answer && !/^Used\b/i.test(title) ? title : "");
  if (!ask.trim() && !answer) return null;
  const chat = [str(o.titleUrl), ...details.map((d) => str(d.url))].map(chatIn).find(Boolean);
  return { at, ...(chat ? { chat } : {}), ask: ask.replace(/\u00a0/g, " ").trim(), answer };
}

/** questions with no longer pause between them are taken for one conversation where Google doesn't say */
export const PAUSE_MS = 30 * 60_000;
const firstWords = (s: string): string => {
  const line = s.split("\n").find((l) => l.trim())?.trim() ?? "";
  return line.length <= 80 ? line : `${line.slice(0, 80).replace(/\s+\S*$/, "")}…`;
};

/** The rows put together again: by the conversation they name, else by the pauses between them. */
export function chatsOf(turns: GeminiTurn[]): GeminiChat[] {
  const groups = new Map<string, GeminiTurn[]>();
  const known = new Set<string>();
  let last = -Infinity;
  let open = "";
  for (const t of [...turns].sort((a, b) => a.at - b.at)) {
    const same = `${t.at}|${t.ask}|${t.answer}`; // two overlapping exports in one file
    if (known.has(same)) continue;
    known.add(same);
    let key = t.chat ?? "";
    if (!key) {
      if (t.at - last > PAUSE_MS) open = `gemini-${t.at.toString(36)}`;
      last = t.at;
      key = open;
    }
    const g = groups.get(key);
    if (g) g.push(t);
    else groups.set(key, [t]);
  }
  return [...groups].map(([id, g]) => ({
    id,
    title: firstWords(g.find((t) => t.ask)?.ask ?? g[0].answer) || "(untitled)",
    createdAt: g[0].at,
    messages: g.flatMap((t) => [...(t.ask ? [{ role: "user" as const, text: t.ask, ts: t.at }] : []), ...(t.answer ? [{ role: "assistant" as const, text: t.answer, ts: t.at }] : [])]),
  }));
}

/** Google's own name for such a zip: "takeout-20270101T120000Z-1-001.zip". It can hold mail, photos, anything. */
/** Which export a zip or what came out of it belongs to: a big one comes in several parts ("takeout-<time>-001.zip", "-002.zip"). "" = none of Google's. */
export const exportOf = (name: string): string => /^takeout-\d{8}T\d{6}Z/i.exec(name)?.[0].toLowerCase() ?? "";
export const isTakeout = (name: string): boolean => /^takeout-\d{8}T\d{6}Z[\w()\- ]*\.zip$/i.test(name);
const bare = (s: string): string => s.toLowerCase().replace(/[\s_-]+/g, "");
/**
 * "Takeout/My Activity/Gemini Apps/MyActivity.json": the list of what was done in Gemini ("rows", which may still be something else: `isGeminiList`
 * looks), or the same as a web page, which Google makes unless JSON was chosen. In every language the page is called like the folder above its own
 * ("Meine Aktivitäten/Gemini-Apps/MeineAktivitäten.html"). A folder of the owner's own ("Drive/Gemini project/…") is none of it.
 */
export function geminiFile(name: string): "rows" | "page" | null {
  const p = name.split(/[\\/]/);
  if (p.length !== 4 || p[0].toLowerCase() !== "takeout" || !/gemini|\bbard\b/i.test(p[2])) return null;
  if (/\.json$/i.test(p[3])) return "rows";
  const page = /^(.+)\.html?$/i.exec(p[3])?.[1];
  return page && (bare(page) === bare(p[1]) || /^my ?activity$/i.test(page)) ? "page" : null;
}
/** By how a file begins: a list whose first row was done in Gemini. Anything else with such a name stays in the zip. */
export function isGeminiList(start: string): boolean {
  const first = start.slice(0, 4_000);
  return /^\uFEFF?\s*\[\s*\{/.test(first) && /"(?:header|products)"\s*:\s*(?:\[\s*)?"[^"]{0,60}\b(?:gemini|bard)\b/i.test(first) && !/"(?:mapping|chat_messages|messages)"\s*:/.test(first.slice(0, 400));
}
export const isEmptyList = (start: string): boolean => /^\uFEFF?\s*\[\s*\]\s*$/.test(start);
/** Nothing of Gemini's in it, though the owner chose something of that name: what to choose instead. */
export const NONE_IN = {
  gems: "It holds Google's “Gemini” part (your Gems), not your conversations. Make it again with My Activity chosen, in it only Gemini Apps, and JSON for “Activity records”.",
  empty: "Google's list of what you did in the Gemini app is empty. Perhaps Gemini Apps Activity is switched off there.",
};
export const DAMAGED = "This zip is damaged or didn't arrive whole. Download it again.";
export const AS_A_PAGE = "Google made this export as a web page, which can't be read here. Make it again and choose JSON for “Activity records” (Multiple formats).";

/** What the owner is told once an export from Downloads was looked at: how many conversations are new by source, and what couldn't be read */
export function broughtIn(fresh: Record<string, number>, trouble: string[], wentOn = 0): { title: string; body: string } {
  const name: Record<string, string> = { chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini" };
  const from = Object.keys(fresh).filter((s) => fresh[s] > 0);
  const n = from.reduce((sum, s) => sum + fresh[s], 0);
  const who = from.length === 1 && name[from[0]] ? `${name[from[0]]} chats` : "chats";
  // which file it was stands first in a warning: the owner has just made the one
  const why = [...new Set(trouble.map((w) => w.replace(/^[^:]{1,120}: /, "")))].join(" ");
  const more = wentOn ? `${wentOn === 1 ? "1 conversation" : `${wentOn} conversations`} went on since the last export.` : "";
  const sums = "Claude sums them up for the shared memory, at most 40 a day.";
  if (!n && more) return { title: "Your chats are in", body: `${more} ${sums}${why ? ` ${why}` : ""}` };
  if (!n) return trouble.length ? { title: "Your chat export can't be read", body: why } : { title: "Your chat export holds nothing new", body: "Every conversation in it is here already." };
  return { title: `Your ${who} are in`, body: `${n === 1 ? "1 conversation is" : `${n} conversations are`} new.${more ? ` ${more}` : ""} ${sums}${why ? ` ${why}` : ""}` };
}

export const NOT_READ = (rows: number): string => `${rows === 1 ? "1 row" : `${rows} rows`} about Gemini, and none with a question or an answer that can be read. Google may have changed the form of its export.`;
