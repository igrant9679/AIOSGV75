import { opens } from "./gotDoneRules";
import { cutWords, plainAlert } from "./plainAlertRules";

/**
 * Rule 384: what came of a request, in one or two lines, for its chip on Flow. The last results there were a tick and the session's
 * name: on the morning of 2 January 2027 a machine's lane held one name eight times and said of none of them what it had done; the
 * answer stood in the chip's own data, behind a press. Pure: scripts/test-flow.mjs.
 */

const MOST = 160;

/** What a finished request answered, or why it failed; "" when there is nothing that its name doesn't say already. */
export function cameOf(r: { title: string; stage: string; stopped?: boolean; result?: { text?: string; error?: string } }): string {
  if (r.stage !== "done" && r.stage !== "failed") return "";
  // someone stopped it on purpose: the mark says so, and the error's words are only the program's way of ending
  if (r.stopped) return "";
  const said = (r.stage === "failed" ? r.result?.error : r.result?.text) ?? "";
  if (!said.trim()) return "";
  // without the signs of Markdown, and without a first line that only repeats the name
  const plain = plainAlert({ title: r.title, body: said }).body.replace(/([^\s.!?:;,…])\n/g, "$1. ").replace(/\s+/g, " ");
  if (plain.toLowerCase() === r.title.trim().toLowerCase()) return "";
  return r.stage === "failed" ? cutWords(plain, MOST) : opens(plain, MOST);
}
