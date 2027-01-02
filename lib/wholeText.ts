/**
 * Rule 388: what a person typed is taken whole, or not at all and told why. It used to be cut at a limit without a word: a pasted
 * email reached a session, or a letter its reader, without its end. Pure, no imports (scripts/test-cut-words.mjs).
 *
 * `what` reads in "and … takes 4,000": "an answer", "the text of an email". Throws with status 413: nothing was saved or sent yet.
 */
export function wholeText(typed: unknown, max: number, what: string): string {
  const t = typeof typed === "string" ? typed.replace(/\r\n?/g, "\n").trim() : "";
  const n = (x: number) => x.toLocaleString("en-US");
  if (t.length > max) throw Object.assign(new Error(`That is ${n(t.length)} characters, and ${what} takes ${n(max)}. Nothing was saved or sent: shorten it and try again.`), { status: 413 });
  return t;
}
