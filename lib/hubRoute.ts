/**
 * The Hub's "Auto" (rule 49): which of the three ways a request in the one box should go. Pure, so it is
 * tested (scripts/test-hub.mjs) and the Hub can show its choice before sending, with a one-click change.
 *   fleet → Mission Control answers or proposes a change (lib/talos.ts commandFleet, confirm cards)
 *   agent → a real session on a machine (it can read and, if allowed, change files)
 *   chat  → an answer from the best available model (lib/router.ts)
 */
export type HubRoute = "fleet" | "agent" | "chat";

const FLEET = /\b(fleet|machines?|computers?|sessions?|jobs?|runs?|schedules?|approv\w*|pause|resume|updat\w* (all|the|every)? ?(machines?|fleet)|level ?up|hand-?offs?|waiting on (me|you)|limits?|work tasks?|open tasks?|tasks? (on|across|assigned)|tasks?'?s? (outputs?|results?|status)|(outputs?|results?) of (the|that|my|this|a) (task|hand-?off|job)|(the|that|this|my|last|latest) (task|hand-?off|job) (titled|called|named)|tasks? (titled|called|named)|github|talos|jarvis|mission control|online|offline|legion7|raider18|area51|winai5|sabine|what('?s| is) running|status)\b/i;
/** questions about past work and picking it up again: answered from the session notes, or a card that continues a session (rule 66) */
const PAST = /\b(what (did|have) (we|i|you) (do|done|work(ed)? on|fix(ed)?|change(d)?|decide(d)?|say|said|find|found|recommend(ed)?|agree(d)?)|(did|have) (we|i) (ever )?(talk|discuss|mention|decide|say)|(talked|discussed|mentioned|said|decided|asked) (about|on|that)|where (did|have) (we|i) (talk|discuss|mention)|in (my|our|the) (chats?|sessions?|conversations?)|worked on|left open|still open|unfinished|loose ends|where (did|do) (we|i) leave off|pick (it |this |that )?up (again|where)|carry on (with )?(the|my|that)|continue (the|my|that|our) (session|work|chat|conversation)|(last|this) week'?s? work)\b/i;
const DO =/^(please\s+)?(fix|build|implement|refactor|create|write|add|update|debug|test|review|rename|migrate|install|run|deploy|clean up|investigate|find out why|look into|audit|scaffold|generate)\b/i;
const CODE = /\b(repo(sitory)?|code(base)?|files?|folders?|bugs?|functions?|components?|pages?|scripts?|projects?|branch(es)?|commits?|tests?|builds?|api|endpoint|database|css|typescript|python|package|dependenc\w+|readme|pull request|pr)\b/i;

export function hubRoute(text: string): { route: HubRoute; why: string } {
  const t = text.trim();
  if (!t) return { route: "chat", why: "" };
  if (PAST.test(t)) return { route: "fleet", why: "it is about past sessions (their notes)" };
  if (DO.test(t) && CODE.test(t)) return { route: "agent", why: "it asks for work on code or files" };
  if (FLEET.test(t)) return { route: "fleet", why: "it is about your fleet or its work" };
  if (DO.test(t) && t.length > 160) return { route: "agent", why: "it is a longer job" };
  return { route: "chat", why: "it is a question" };
}
