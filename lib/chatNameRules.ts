/**
 * Rule 212: the name of a Hermes conversation Daedalus started, the pure part (no imports; scripts/test-chat-name.mjs).
 *
 * Hermes names a chat a person starts, but not a one-off run ("nothing shows a one-shot's title"), and its phone plugin
 * calls every alert "Push delivery", a name only one chat can have. The phone app lists them all, so they read "Untitled".
 */
const MAX = 60;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A chat's name from the words that started it: its first line, plain, cut at a word. Never starts with "-" (it is given to a command). `max` up to 84 leaves room for datedName. */
export function chatName(words: unknown, max = MAX): string | null {
  if (typeof words !== "string") return null;
  const line = words
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffc]/g, "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s\-–—#>*•"'`]+/, "").replace(/\s+/g, " ").trim())
    .find((l) => l.length > 0);
  if (!line) return null;
  const chars = [...line]; // by character, so an emoji is never cut in half
  if (chars.length <= max) return line;
  const cut = chars.slice(0, max).join("");
  const space = chars[max] === " " ? cut.length : cut.lastIndexOf(" "); // cut between two words already
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:—–-]+$/, "")}…`;
}

/** The same name with its day and time: Hermes lets only one chat have a name, and the same question comes back. */
export function datedName(name: string, at: number): string {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${name} · ${d.getDate()} ${MONTHS[d.getMonth()]} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** What `session.create` said about the new session's revision: a rename has to name it. Unknown = no rename. */
export function revisionOf(created: unknown): number | null {
  const v = (created as { revision?: unknown } | null | undefined)?.revision;
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
}
