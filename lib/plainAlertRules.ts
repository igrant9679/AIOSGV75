/**
 * Rule 363: an alert is read on a locked phone, in two lines. Nothing draws Markdown there: a meeting's brief began with
 * "## Brief:" and "**Who**", and a text cut in the middle of a word said nothing about being cut. Pure, no imports:
 * scripts/test-plain-alert.mjs.
 *
 * Only the signs a person would have to read around go, and only where they are signs: `2 * 3`, `__init__`, `src/**` and
 * a path with underscores stay as they are.
 */

const FENCE = /^\s{0,3}(```|~~~)/;
const RULE_LINE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const HEADING = /^\s{0,3}#{1,6}\s+(\S.*)$/;
const LIST = /^\s{0,8}(?:[-*+]|\d{1,2}[.)])\s+(?=\S)/;

/** the signs inside one line */
function inline(s: string, links: boolean): string {
  return s
    .replace(/(^|[^\w/*\\])\*\*(?=[^\s*])([^*\n]{1,400}?)\*\*(?![\w/*])/g, (m, before: string, words: string) => (/\s$/.test(words) ? m : before + words))
    .replace(/`([^`\n]{1,400})`/g, "$1")
    .replace(/!?\[([^[\]\n]{1,300})\]\(((?:https?:\/\/|mailto:|\/)[^()\s]{1,500})\)/g, (_m, words: string, to: string) => (links && words !== to ? `${words} (${to})` : words));
}

/** One line without its signs; null = nothing but a sign (a fence, a line across). */
function plainLine(l: string, links: boolean): string | null {
  if (FENCE.test(l) || RULE_LINE.test(l)) return null;
  const h = HEADING.exec(l);
  return inline(h ? h[1].replace(/\s+#{1,6}\s*$/, "") : l, links).trimEnd();
}

/** A longer text (a Telegram message): its lines and lists stay, the signs go, a link keeps its address. */
export function plainText(text: string): string {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((l) => plainLine(l, true))
    .filter((l): l is string => l !== null)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Cut where a word ends, and say so with "…". Never longer than `max`. */
export function cutWords(text: string, max: number): string {
  const t = String(text ?? "").trim();
  if (t.length <= max) return t;
  const head = t.slice(0, Math.max(1, max - 1));
  const gap = /\s\S*$/.exec(head);
  // one very long word (an address, a path) is cut inside: half a line of nothing would say less
  const end = /\s/.test(t[head.length] ?? "") ? head : gap && gap.index > max * 0.6 ? head.slice(0, gap.index) : head;
  return `${end.replace(/[\s,;:·(“"–—-]+$/u, "").replace(/[\uD800-\uDBFF]$/, "")}…`;
}

const SMALL = new Set(["the", "and", "for", "with", "your", "this", "that", "from"]);
const wordsOf = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? ([] as string[])).filter((w) => !SMALL.has(w));
/** The line says again what the title says: every word of it stands there. */
function repeats(line: string, title: string): boolean {
  const w = wordsOf(line);
  if (!w.length) return false;
  const t = new Set(wordsOf(title));
  return w.every((x) => t.has(x));
}

/** what a phone shows of a title and a body; the door's own limits, for a caller that set none */
export const TITLE_MAX = 120, BODY_MAX = 320;

/**
 * A phone notification's words: no signs, no list dashes, no first line that only repeats the title, cut at a word. A text
 * that is nothing but its title stays as it came: an alert is never made empty.
 */
export function plainAlert(n: { title: string; body: string }): { title: string; body: string } {
  const raw = String(n.title ?? "");
  // a title of nothing but signs stays as it came: an alert without one says only the browser's name
  const title = cutWords((plainText(raw).trim() || raw).replace(/\s+/g, " "), TITLE_MAX);
  const lines = String(n.body ?? "")
    .split(/\r?\n/)
    .map((l) => plainLine(l, false)?.replace(LIST, "").trim())
    .filter((l): l is string => !!l);
  const rest = lines.length > 1 && repeats(lines[0], title) ? lines.slice(1) : lines;
  return { title, body: cutWords(rest.join("\n") || String(n.body ?? ""), BODY_MAX) };
}

const JOBS: Record<string, string> = { new: "A new session", reply: "A reply to a session", check: "A project's check", update: "The update", setup: "A change in the setup", local: "A task for the local model", stop: "Stopping a session", import: "Bringing a session over", export: "Handing a session over" };
/** A job that failed, as a sentence: what it was, where, and why. `signedOut`: the program there has lost its sign-in. */
export function didntFinish(j: { mode?: string; machine?: string; title?: string; error?: string; signedOut?: string }): string {
  const title = plainText(String(j.title ?? "")).replace(/\s+/g, " ").trim();
  const what = JOBS[j.mode ?? ""] ?? "A job";
  // a check's and an update's own titles say the same again ("check: test", "Update this machine")
  const named = title && j.mode !== "update" ? `: “${cutWords(title.replace(/^check:\s*/i, ""), 70)}”` : "";
  const why = j.signedOut ? `${j.signedOut} is signed out there.` : cutWords(plainText(String(j.error ?? "")).replace(/\s+/g, " "), 300);
  return `${what}${j.machine ? ` on ${j.machine}` : ""} didn't finish${named}.${why ? ` ${why}` : ""}`;
}
