/**
 * How a note becomes search passages (pure: scripts/test-passages.mjs). Used by lib/vaultSearch.ts.
 *
 * Until 24 Dec 2026 a paragraph longer than one passage was CUT to its first 600 characters, so whatever a long
 * paragraph said after that was in no index and could not be found by words or by meaning (rule 14's silent blind
 * spot, inside a note this time): "requests capped at 3 per member" sat in the middle of one and the Hub said nobody
 * had written it down.
 */
import { DOOR_LEAD } from "./frontDoorRules";
import { HUB_NOTE } from "./sessionIndexRules";

export const PASSAGE_CHARS = 600;
const MIN_CHARS = 30;

/** A long paragraph in pieces of at most `max`, cut where a line, a sentence or at least a word ends. */
export function splitLong(text: string, max = PASSAGE_CHARS): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    const from = Math.floor(max / 2); // never a tiny piece because a boundary came early
    let at = window.lastIndexOf("\n");
    if (at < from) at = Math.max(...[". ", "? ", "! ", "; "].map((e) => window.lastIndexOf(e))) + 1;
    if (at < from) at = window.lastIndexOf(" ");
    if (at < from) at = max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** A note as passages: short paragraphs together up to one passage, a long one in as many as it needs. Nothing is dropped. */
export function chunk(content: string, max = PASSAGE_CHARS): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const p of content.split(/\r?\n[ \t]*\r?\n\s*/)) {
    for (const piece of splitLong(p, max)) {
      if (current && current.length + piece.length > max) {
        chunks.push(current);
        current = piece;
      } else current = current ? `${current}\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks.filter((c) => c.length >= MIN_CHARS);
}

/**
 * One passage's key within its folder: the same note kept by three machines says the same thing three times, and three
 * copies took three of the eight places a question gets. The first (newest) copy is kept.
 */
export const passageKey = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

const STOP = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "is", "it", "for", "on", "with",
  "that", "this", "as", "are", "was", "be", "by", "at", "from", "your", "my", "you",
  "what", "which", "who", "how", "when", "why", "can", "will", "would", "should", "not",
  // the words of a question rather than of its answer: they put old questions above the note that answers them
  "did", "does", "have", "has", "had", "were", "been", "many", "much", "where", "there", "may", "any", "our", "about", "tell", "please",
]);

/** The words a text is found by: lower case, 3 letters or more, no filler, and "requests" the same word as "request". */
export function terms(s: string): Set<string> {
  return new Set((s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !STOP.has(w)).map((w) => (w.length > 4 && /[^sui]s$/.test(w) ? w.slice(0, -1) : w)));
}

// a Hub question as digests before rule 207 kept it: our lines, the notes handed over with it, then the owner's words.
// The notes are copies of what is indexed already, and they outranked the notes themselves.
const WITH_NOTES = new RegExp(`^${DOOR_LEAD}(?:(?!\\n\\n)[\\s\\S])*?\\n--- NOTES\\n[\\s\\S]*?(?:\\n--- END NOTES\\n\\n|(?=\\n### )|$(?![\\s\\S]))`, "gm");
const WRAPPED = new RegExp(`^${DOOR_LEAD}(?:(?!\\n\\n)[\\s\\S])*\\n\\n`, "gm");

/** A session's digest without its own bookkeeping (ids, folder, the line saying who wrote it): none of it answers anything. */
export function forIndex(group: string, content: string): string {
  if (group !== "Sessions") return content;
  return content
    .replace(/\r\n/g, "\n")
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/^> Your messages and the replies only[^\n]*$/m, "")
    .replace(WITH_NOTES, "")
    .replace(WRAPPED, "");
}

/** What the Hub was asked before counts this much of what the notes it was answered from count (rule 208). */
export const ECHO_WEIGHT = 0.5;
/** How a digest says its session was a Hub conversation (sessionDigest.ts); a session note says it with HUB_NOTE. */
export const HUB_DIGEST = "asked: the Hub";
const OLD_HUB_NOTE = `job "${DOOR_LEAD}`; // notes written before the mark: the job's title was our wrapper
const OLD_HUB_DIGEST = new RegExp(`^### You[^\\n]*\\n\\s*${DOOR_LEAD}`, "m");

/**
 * A note as the search reads it, in parts: `echo` = a record of what the Hub was asked and answered, or a bare list of
 * titles. Such a record repeats the question word for word, so it beat every note that holds the answer; when the Hub had
 * found nothing, "not found" was what the next asking was handed, and an answer that has since changed would repeat
 * itself. It is searched all the same (the owner may have settled something in the Hub), after the sources.
 */
export function indexParts(group: string, content: string): { text: string; echo: boolean }[] {
  const text = forIndex(group, content);
  if (group === "Sessions") {
    const raw = content.replace(/\r\n/g, "\n");
    const front = /^---\n[\s\S]*?\n---\n/.exec(raw)?.[0] ?? "";
    return [{ text, echo: front.includes(`\n${HUB_DIGEST}\n`) || OLD_HUB_DIGEST.test(raw) }];
  }
  if (group !== "Session Notes") return [{ text, echo: false }];
  const out: { text: string; echo: boolean }[] = [];
  for (const sec of text.split(/^(?=## )/m)) {
    const lines = sec.split(/\r?\n/);
    const echo = lines[0].startsWith("## Not noted yet") || lines.some((l) => /^\d{4}-\d\d-\d\d /.test(l) && l.includes(` · ${HUB_NOTE} · `)) || lines.some((l) => l.includes(OLD_HUB_NOTE));
    const last = out[out.length - 1];
    if (last && last.echo === echo) last.text += sec;
    else out.push({ text: sec, echo });
  }
  return out;
}

/**
 * Where a note named by a search hit may be, under "Agentic OS/": hits name it from the vault's top ("Agentic OS/Tool
 * Memory/…"), and what the front door is handed leaves ".md" out, while the note reader wants neither. Every whole note
 * Hermes asked for on 24 and 25 Dec was a 404 (rule 208).
 */
export function notePaths(asked: string): string[] {
  const rel = asked.replace(/\\/g, "/").replace(/^\/+/, "").replace(/^Agentic OS\//i, "");
  return /\.[a-z0-9]{1,5}$/i.test(rel) ? [rel, `${rel}.md`] : [`${rel}.md`, rel];
}

/** Does this passage only ask what the owner is asking now? An earlier question, however well it matches, is no answer. */
export function onlyAsks(passage: string, question: string): boolean {
  const body = passage.split(/\r?\n/).filter((l) => !/^\s*[#>]/.test(l) && !/ session on \*\*/.test(l)).join("\n");
  const has = [...terms(body)];
  if (!has.length) return true;
  const asked = terms(question);
  return has.filter((t) => asked.has(t)).length / has.length >= 0.7;
}
