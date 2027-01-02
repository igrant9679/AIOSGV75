/**
 * The Hub's "Auto" (rule 49): which of the three ways a request in the one box should go. Pure, so it is
 * tested (scripts/test-hub.mjs) and the Hub can show its choice before sending, with a one-click change.
 *   fleet → Mission Control answers or proposes a change (lib/talos.ts commandFleet, confirm cards)
 *   agent → a real session on a machine (it can read and, if allowed, change files)
 *   chat  → an answer from the best available model (lib/router.ts)
 */
import type { Targets } from "./machineTargets";

export type HubRoute = "fleet" | "agent" | "chat";

const FLEET = /\b(fleet|machines?|computers?|sessions?|jobs?|runs?|schedules?|approv\w*|pause|resume|updat\w* (all|the|every)? ?(machines?|fleet)|level ?up|hand-?offs?|waiting on (me|you)|limits?|work tasks?|open tasks?|tasks? (on|across|assigned)|tasks?'?s? (outputs?|results?|status)|(outputs?|results?) of (the|that|my|this|a) (task|hand-?off|job)|(the|that|this|my|last|latest) (task|hand-?off|job) (titled|called|named)|tasks? (titled|called|named)|github|talos|jarvis|mission control|online|offline|legion7|raider18|area51|winai5|sabine|what('?s| is) running|status|pop-?ups?|windows? (that )?(keep |keeps )?(pop\w*|flash\w*|appear\w*|open(ing|s)? (up )?by)|(opening|opens|opened) (these |those |the |blank |empty )*windows?|(blank|empty) (white |grey |gray |black )?(box|window)|(box|window)( \w+)? on (my|the|this) (screen|desktop))\b/i;
/** questions about past work and picking it up again: answered from the session notes, or a card that continues a session (rule 66) */
const PAST = /\b(what (did|have) (we|i|you) (do|done|work(ed)? on|fix(ed)?|change(d)?|decide(d)?|say|said|find|found|recommend(ed)?|agree(d)?)|(did|have) (we|i) (ever )?(talk|discuss|mention|decide|say)|(talked|discussed|mentioned|said|decided|asked) (about|on|that)|where (did|have) (we|i) (talk|discuss|mention)|in (my|our|the) (chats?|sessions?|conversations?)|worked on|left open|still open|unfinished|loose ends|where (did|do) (we|i) leave off|pick (it |this |that )?up (again|where)|carry on (with )?(the|my|that)|continue (the|my|that|our) (session|work|chat|conversation)|(last|this) week'?s? work)\b/i;
/**
 * Sessions as the SOURCE of a request ("review the latest active sessions… make a list of the keys I still need",
 * "from my chats in the last 2 weeks"): only Fleet reads every machine's session notes and project pages. On
 * 2026-12-07 that request read as work on code (review + API) and went to Agent on one machine: Idris-2, too busy to
 * answer in 30 minutes, then Area51, which doesn't hold those projects' sessions and said it couldn't build the list.
 */
const SESSIONS = /\b(?:(?:latest|recent|last|past|active|previous|open|all(?: of)?(?: the| my)?|my|our)\s+(?:[\w-]+\s+){0,3}(?:sessions|chats|conversations|session notes)|(?:sessions|chats|conversations)\s+(?:from|in|within|over|during|of)\s+(?:the\s+)?(?:last|past|previous|this)\b|(?:across|in|from)\s+(?:all\s+)?(?:my|our|the)\s+(?:sessions|chats|conversations))\b/i;
/** whether the owner was told something: answered from the notifications log (rule 113), which only Fleet reads */
const NOTIFIED = /\b(?:(?:did|have|has|was|were)\s+(?:i|you|we|daedalus|it|they)\s+(?:been\s+|ever\s+)?(?:get|got|receive\w*|send|sent|told|notified|alerted|messaged)\b.*\b(?:alerts?|notifications?|notified|telegram|phone|push)|(?:alerts?|notifications?|telegram messages?)\s+(?:that\s+)?(?:were\s+|was\s+)?(?:sent|went out|reach\w*|arrive\w*|deliver\w*)|notifications?\s+log|why\s+(?:didn'?t|did not|haven'?t|have not)\s+i\s+(?:get|got|receive\w*|been told|been notified)|(?:alert|notification|telegram)\b.*\breach(?:ed)?\s+(?:my|the)\s+(?:phone|telegram))/i;
/** questions for the owner's standing agents (rule 149): that agent answers from its records, through Fleet */
const AGENTS = /\b(?:(?:email|mail|watcher|site ?health|meeting(?: prep)?|spend(?:ing)?|subscriptions?|client ?pulse|community|tester|incidents?) agent|\b(?:open|any|new|latest|recent)\s+incidents?\b|\bincidents?\b.{0,20}\b(?:open|today|this week|fixed|shipped|waiting)\b|\btester\b.{0,30}\b(?:found|find|failed|results?|tested|testing)\b|(?:the )?(?:meyousocial )?(?:community )?(?:queue|forums?)\b.{0,30}\b(?:new|bugs?|posts?|problems?|requests?|waiting|due|today)\b|\b(?:new|any)\b.{0,20}\b(?:bugs?|posts?|problems?|requests?)\b.{0,20}\b(?:in|on) the (?:queue|forums?)\b|(?:my|our)\s+(?:new\s+|unread\s+|recent\s+|watched\s+)?(?:emails?|mail|inbox|mailbox(?:es)?|subscriptions?|bills?|receipts?|invoices?|meetings?|calendar|spend(?:ing)?|websites?|sites?|watch(?:es|ed pages)?|pages|client updates?)\b|renew(?:s|al|als|ing)?\b|how much (?:did|have|do) (?:i|we) (?:spend|spent|pay|paid)|broken links?|site health|(?:lsi-media|meyousocial)\.com|next meeting|meeting (?:brief|follow-?up)|client (?:update|pulse)|(?:what'?s|what is|anything) due\b|price (?:went up|increase))/i;
/** what the owner asked the Hub before, and what it answered (rule 158): only Fleet reads the Hub's history */
const ASKED = new RegExp(String.raw`\b(?:what (?:did|have) i (?:ask|asked)(?: you| the hub| daedalus)?|(?:did|have) i (?:ever )?ask(?:ed)? (?:you|the hub|daedalus)|(?:(?:my|the) )?(?:past|previous|earlier|old|recent) (?:questions?|asks|requests|prompts)|(?:my|the) last (?:questions?|asks)|questions? (?:that )?i(?:'ve| have)? (?:asked|sent|typed|put)|(?:remember|keep|store|save|access to|record of)\w* (?:my |the |all )?(?:questions?|what i (?:asked|typed))|hub(?:'s)? history|(?:the )?answers? you gave me|what (?:did|have) you (?:tell|told|answer(?:ed)?) me)\b`, "i");
/**
 * what waits for the owner (rule 381): the Inbox's own list, which only Fleet is given. "What should I do first?" used to go to
 * a chat model that knows nothing of it.
 */
const WAITS =
  /\bwait(?:s|ing)? (?:on|for) (?:me|you|my (?:answer|attention|ok|okay|yes|reply|approval|decision))\b|\bneed(?:s|ed)? (?:me (?:right )?now\b|me\s*\?|my (?:attention|answer|ok|okay|yes|reply|approval|decision)\b)|\bneed(?:s|ed)? from me\b|\b(?:is|are) (?:anything|something|any work|everything) (?:held up|stuck|blocked|urgent)\b|\bwhat(?:'s| is) (?:held up|stuck|blocked|urgent)\b|\bhold(?:s|ing) (?:things|anything|something|everything|the work|work|us) up\b|^anything urgent\b|\bwhat (?:should|do|must) i (?:do|answer|settle|handle|look at) first(?: today| now)?\s*[?.!]*$|\banything (?:for me )?to (?:answer|approve|settle|decide)\b|\bhow many (?:things|items|questions|cards) (?:are )?wait(?:ing)?\b/i;
const DO =/^(please\s+)?(fix|build|implement|refactor|create|write|add|update|debug|test|review|rename|migrate|install|run|deploy|clean up|investigate|find out why|look into|audit|scaffold|generate)\b/i;
const CODE = /\b(repo(sitory)?|code(base)?|files?|folders?|bugs?|functions?|components?|pages?|scripts?|projects?|branch(es)?|commits?|tests?|builds?|api|endpoint|database|css|typescript|python|package|dependenc\w+|readme|pull request|pr)\b/i;

const QUESTION = /^(what|which|who|when|where|why|how|is|are|was|were|does|do|did|can|could|should|has|have)\b.*\?\s*$/i;

/**
 * ctx: what lib/machineTargets.ts found in the text (the caller runs it with the live fleet; this file stays free of
 * imports so its test runs without a build), so a request that NAMES machines is recognised (rule 73):
 *   an @mention or a leading "on X:" → a session on that machine (or one on each, for several);
 *   a trailing "… on Legion7 and Sabine" → the same, unless it is a question ("what's running on all machines?"),
 *   which is about the fleet and goes to Fleet. A machine named in passing ("is Legion7 online?") → Fleet.
 */
export function hubRoute(
  text: string,
  ctx: {
    targets?: Targets | null;
    namesMachine?: boolean;
    /** rule 199: a project with a home named in the text (lib/projectHomesRules.ts homeInText, run by the caller) */
    project?: { name: string; machine: string; leading: boolean; rest: string } | null;
  } = {},
): { route: HubRoute; why: string; targets?: Targets } {
  const t = text.trim();
  if (!t) return { route: "chat", why: "" };
  const targets = ctx.targets ?? null;
  if (targets && (targets.how !== "trailing" || !QUESTION.test(t))) {
    const n = targets.all ? 0 : targets.hosts.length;
    return { route: "agent", why: targets.all ? "it asks every machine" : n === 1 ? "it names a machine" : `it names ${n} machines`, targets };
  }
  // work on a project that has a home goes there (rule 199): "MissionForge: add a column…", "fix the sort in MissionForge".
  // A question about it ("what did we do on MissionForge?", "is MissionForge up?") is answered as any other question.
  const p = ctx.project;
  if (p) {
    const ask = p.rest || t;
    const question = QUESTION.test(ask) || ASKED.test(ask) || PAST.test(ask) || SESSIONS.test(ask);
    if (!question && (DO.test(ask) || (p.leading && ask.length > 0))) return { route: "agent", why: `it is work on ${p.name}, whose home is ${p.machine}` };
  }
  if (ASKED.test(t)) return { route: "fleet", why: "it is about what you asked before (the Hub's history)" };
  if (PAST.test(t)) return { route: "fleet", why: "it is about past sessions (their notes)" };
  if (SESSIONS.test(t)) return { route: "fleet", why: "it draws on your sessions across the fleet (their notes)" };
  if (DO.test(t) && CODE.test(t)) return { route: "agent", why: "it asks for work on code or files" };
  if (WAITS.test(t)) return { route: "fleet", why: "it asks what waits on you (your Inbox)" };
  if (AGENTS.test(t)) return { route: "fleet", why: "it is for one of your standing agents (their records)" };
  if (NOTIFIED.test(t)) return { route: "fleet", why: "it asks what you were told (the notifications log)" };
  if (FLEET.test(t) || ctx.namesMachine) return { route: "fleet", why: "it is about your fleet or its work" };
  if (DO.test(t) && t.length > 160) return { route: "agent", why: "it is a longer job" };
  // "Fix the sign-up form": work, but on what?
  return { route: "chat", why: DO.test(t) ? "no project, files or machine named, so a model answers" : "it is a question" };
}
