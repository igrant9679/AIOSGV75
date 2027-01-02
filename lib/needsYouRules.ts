/**
 * Does a session's last reply leave it waiting on the owner? (rule 68; pure and client-safe, tested by
 * scripts/test-needs-you.mjs)
 *
 * Claude Code marks a session "waiting" only while it sits at a permission prompt. A turn that ENDS by asking the
 * owner to do something ("the WordPress sign-in has expired again… once you're signed in, I'll…") left the session
 * merely "idle", and nothing anywhere said it was waiting (2026-12-02). This reads the end of the reply and says
 * whether it asks the owner to sign in, approve, answer or do something before the work can go on. Optional offers
 * at the end of a finished reply ("Want me to also…?") are not a wait.
 */

export type AskReason = "sign-in" | "approve" | "question" | "action" | "check";

/**
 * How long a wait stands with nobody answering (rule 258). A question a turn ENDED on waits until it is answered: after
 * six hours it left every list, so one asked between ten in the evening and one at night was gone before the alerts held
 * through the night were sent, and nobody was ever told (2026-12-27). Three days, as long as the reports are kept. A
 * notice from the middle of a turn has no question of its own to come back to: six hours, as before.
 */
export function waitLasts(e: { ask?: unknown; windowOnly?: boolean; stopped?: boolean; onlyThere?: boolean }): number {
  return e.ask && (!e.windowOnly || e.stopped || e.onlyThere) ? 72 * 3600_000 : 6 * 3600_000;
}

export interface OwnerAsk {
  reason: AskReason;
  /** the sentence that asks, cleaned and clipped */
  text: string;
  /** one plain yes / no question, shown whole: "Yes" or "No" by itself is a full answer (rule 242) */
  yesNo?: true;
  /** the words the reply names for the owner to answer with (rule 263) */
  say?: string[];
}

export const ASK_LABEL: Record<AskReason, string> = {
  "sign-in": "Waiting for you to sign in",
  approve: "Waiting for your go-ahead",
  question: "Waiting for your answer",
  action: "Waiting for you to do something",
  check: "Its check failed",
};

/**
 * A check that ran by itself after a session's turn and FAILED (rule 83) leaves that session waiting on the owner:
 * the code is broken and nobody was told (2026-12-05: it showed only as a finished job named "check: test").
 * The line that says what broke: the last one that names an error, else the last line. `tail` is the end of the
 * check's output.
 */
export function checkFailureText(name: string, error: string | undefined, tail: string): string {
  const lines = tail
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l && !/^(npm (ERR!|error)|node:internal|at .+\(.+\)$|at .+:\d+:\d+$|\^+$|[{}]$|Node\.js v)/i.test(l));
  // the last line that NAMES a failure ("AssertionError: …", "error TS2322", "FAIL sum.test.js"); a property dump
  // further down ("expected: 5,") says less. A line that ends with a colon carries on in the next one ("-1 !== 5").
  const named = (l: string) => /\w*(Error|Exception)\b[^,]*:|\berror TS\d+|\bFAIL\b|\bfailed\b|\bpanic\b|✖|✗|✕|Found \d+ errors?/.test(l);
  const weak = (l: string) => /error|fail|assert|expected|cannot|not found|undefined/i.test(l) && !/^[\w$]+: .*,$/.test(l);
  let at = -1;
  for (let i = lines.length - 1; i >= 0 && at < 0; i--) if (named(lines[i])) at = i;
  for (let i = lines.length - 1; i >= 0 && at < 0; i--) if (weak(lines[i])) at = i;
  if (at < 0) at = lines.length - 1;
  let telling = lines[at] ?? "";
  if (telling.endsWith(":") && lines[at + 1] && lines[at + 1].length < 80) telling += ` ${lines[at + 1]}`;
  const why = (error ?? "").replace(/\s+/g, " ").trim();
  const said = telling && !why.includes(telling) ? ` ${telling.slice(0, 220)}` : "";
  return `The "${name}" check failed after this session's last turn${why ? `: ${why}` : "."}${said}`.slice(0, 400);
}

/** What "Ask it to fix this" sends to the session (the Inbox and the Board; the Workbench sends the full output). */
export function checkFixPrompt(message: string): string {
  if (/^The tester found/.test(message)) return `${message}\n\nPlease find the cause and fix it, commit the fix, then tell me briefly what was wrong and how to check it again.`;
  return `${message.replace(/after this session's last turn/, "after your last turn")}\n\nPlease find the cause and fix it, then tell me briefly what was wrong. The check will run again by itself when you are done.`;
}

/** Plain text of a reply's end: no code blocks, no markdown marks, whitespace squeezed. */
export function plain(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*|__|^#+\s*|^>\s*/gm, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** A reply's opening words on one line, for a card or an alert: no markdown marks, cut at a word. */
export function opening(s: string, max: number): string {
  // a heading is a sentence of its own ("Done. The numbers are in…"); list items keep a mark between them: "Three things: the header · the footer"
  const headed = s.replace(/^#{1,6}[ \t]+(.*?)[ \t]*$/gm, (_, h: string) => (/[.!?:]$/.test(h) ? h : `${h}.`));
  const t = (plain(headed) || s).replace(/([:;])?[^\S\n]*\n\s*[-*•]\s+/g, (_, c?: string) => (c ? `${c} ` : " · ")).replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : t;
}

function sentences(par: string): string[] {
  return par
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((x) => x.trim())
    .filter(Boolean);
}

const clip = (s: string, n = 220) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// the owner is asked to act ("once you're signed in, I'll…", "please click…", "let me know when…")
const TO_YOU =
  /\b(once you(?:'ve|'re| have| are)?|when you(?:'ve|'re| have| are)?|after you(?:'ve| have)?|as soon as you|please\b|can you\b|could you\b|would you\b|you(?:'ll| will)? need to|you have to|you must|let me know|tell me when|reply\b|waiting (?:for|on) you|i(?:'ll| will) (?:wait|continue|carry on|pick (?:it|this) up|resume)|needs? you(?:r)?\b|up to you|on your side|your (?:turn|call))/i;
const SIGN_IN =
  /\b(sign(?:ed|ing)?(?: back)?[- ]?in(?:to)?|log(?:ged|ging)?(?: back)?[- ]?in(?:to)?|re-?auth\w*|authenticat\w*|two-factor|2fa|mfa|verification code|one-time code|passkey|captcha|session (?:has )?expired|sign-in (?:has )?expired|login (?:has )?expired)\b/i;

// ─── does a sentence that mentions signing in ask the OWNER to do it? (rule 281) ───
// Of 92 real endings called "Sign-in needed", every second one only mentioned it: what an app's page does ("someone already
// confirmed is pointed to sign in"), a program that starts at sign-in, a preview that needs one (2026-12-30).

const DO_SIGN = "(?:(?:sign|log)(?: (?:back|yourself|it|them))? in(?:to)?|log ?in(?:to)?|re-?auth(?:enticate|ori[sz]e)|authenticate)";
const SIGNED = "(?:(?:signed|logged)(?: back)?[- ]in(?:to)?|(?:sign|log)(?: back)? in(?:to)?|authenticated)";
const SIGN_THING = "(?:sign-?ins?|log-?ins?|passkey|captcha|two-factor|2fa|mfa|(?:verification|one-time|authorization|email|login|sign-in) code|authorization)";
const ASKS_SIGN_IN = [
  // an order: "Please sign in …", "Sign in there and say "done"", "…: log in again", "Switch it on and sign in"
  new RegExp(`(?:^|[:;,·–—(]\\s*|\\s-\\s+|\\bplease\\s+)(?:(?:\\d+[.)]|please|just|then|now|first|so|also|and|or|simply|next|again)\\s+)*${DO_SIGN}\\b`, "i"),
  new RegExp(`(?:^|:\\s+)(?:(?:please|then|now|first|just|so|\\d+[.)])[,:]?\\s+)*(?:open|go|switch|turn|click|press|run|start|take|use|update)\\b[^.?!]*\\band (?:then )?${DO_SIGN}\\b`, "i"),
  new RegExp(`(?:^|[:;,·–—(]\\s*|\\s-\\s+|\\b(?:please|then|and)\\s+)(?:complete|finish|enter|solve|renew) (?:the|its|your|that|a)\\b[^.?!,;]{0,40}?\\b${SIGN_THING}\\b`, "i"),
  /(?:\btype|\brun|→|[-–—:]) ?(?:claude )?\/login\b|\brun (?:claude|codex|hermes|gh|railway) (?:auth )?login\b/i,
  // "you'll need to sign in", "needs you to log in", "could you sign in", "waiting for you to sign back in"
  new RegExp(`\\b(?:you(?:'ll| will| still| just)* (?:need|have) to|you must|(?:needs?|waiting (?:for|on)|asks?|want) you to|(?:can|could|would|will) you(?: please)?)\\s+(?:(?:first|just|also|please)\\s+)?${DO_SIGN}\\b`, "i"),
  new RegExp(`\\bneeds? you ${SIGNED}\\b`, "i"),
  // "needs your passkey", "until your next sign-in"
  new RegExp(`\\b(?:needs?|requires?|wait(?:s|ing)? (?:for|on)|without|until) (?:\\w+ )?your (?:[\\w-]+ ){0,3}?${SIGN_THING}\\b`, "i"),
  // "Sign-ins that need you: …", "Still waiting on you, by Tuesday: the sign-in on …"
  new RegExp(`\\bsign-ins? that needs? you\\b|\\b(?:need(?:ed|s)? (?:from )?you(?: now)?|i need from you|waiting (?:on|for) you|still yours|(?:on|from) your side)\\b[^.?!;·]{0,120}?\\b${SIGN_THING}\\b`, "i"),
];
/** "Once you're signed in, I'll …", "tell me when it is installed and signed in": somebody waits for it */
const ONCE_SIGNED = new RegExp(`\\b(?:once|when|after|as soon as|until|before) (?:you|it|both|they|\\w+)\\b[^.?!;]{0,60}?\\b${SIGNED}\\b`, "i");
const THEN_I = /\b(?:i(?:'ll| will| can|'m| am)|me|ready|say|reply|carry on|continue|resume)\b/i;
/** it stands still in front of one: "the sign-in has expired", "the tab is still on the sign-in page" */
const AT_SIGN_IN =
  /\b(?:sign-?in|log-?in|session|token)s?\b[^.?!,;:]{0,40}?\b(?:(?:has|have|is|are|'s)\s+(?:\w+\s+)?(?:expired|ended|run out)|expired(?=[.!]|$| and could))\b|\b(?:sign-?in|log-?in) (?:page|screen|window|form) is (?:still )?(?:open|up|waiting)\b|\b(?:still|is|are|it's|now|again) (?:open )?(?:shows?|showing|lands?|landing|on|at)(?: on| at)? (?:its|the|a) (?:[\w-]+ ){0,3}?(?:sign-?in|log-?in) (?:page|screen)\b/i;
/** …and the work stopped for it, whatever form the report has: "the sign-in has expired, and I can't deploy without it" */
const STOPPED = /\b(?:i|we) (?:had to stop|stopped|can['’]?t|cannot|couldn['’]?t)\b|\bnothing (?:was|could be|can be)\b/i;
/** "If its sign-in has run out, the usual rules …": what would happen, not what happened */
const CASE = /\b(?:if|when(?:ever)?|while|unless|once|until|after|before|in case)\b/i;
/** "I'd make it your account only, sign it in with your own login": the session's own plan */
const I_WOULD = /\bi(?:'d|'ll| would| will| can| could)\b(?!'t| not)/i;
/** what an app does for the people who use it */
const FOR_USERS = /\b(?:users?|visitors?|people|someone|somebody|anyone|everyone|members?|customers?|clients?|guests?|(?:an?|the) (?:owner|admin|person)|who|they|whoever)\b/i;

/** `report` = from a session that keeps what it needs on a list of its own: "its sign-in has run out" tells how things stand there */
export function asksSignIn(s: string, report = false): boolean {
  if (!SIGN_IN.test(s) && !/\/login\b/.test(s)) return false;
  const own = unquoted(s).replace(ITEM, "");
  if (OFFER.test(own)) return false;
  // "The links need you signed in", "preview (you need to be signed in)": how to look at it
  if (/\b(?:links?|previews?)\b/i.test(own) && !/\bplease\b/i.test(own)) return false;
  const to = /\b(?:you|your|please)\b/i.test(own);
  for (const r of ASKS_SIGN_IN) {
    const m = r.exec(own);
    if (m && (to || !FOR_USERS.test(own)) && !I_WOULD.test(own.slice(0, m.index))) return true;
  }
  if (ONCE_SIGNED.test(own) && THEN_I.test(own)) return true;
  const at = report && !STOPPED.test(own) ? null : AT_SIGN_IN.exec(own);
  return !!at && !FOR_USERS.test(own) && !CASE.test(own.slice(0, at.index));
}

const APPROVE = /\b(confirm|approve|approval|go[- ]ahead|ok to|okay to|your ok\b|your okay|permission to|sign[- ]off)\b/i;
const ACTION =
  /\b(?:please|you(?:'ll| will)? need to|can you|could you|once you(?:'ve| have)?|after you(?:'ve| have)?|when you(?:'ve| have)?)\s+(?:\w+\s+){0,2}?(run|click|open|paste|send|upload|install|restart|add|share|grant|enable|accept|check|press|choose|pick|select|enter|type|provide|set|turn on|turn off|connect|plug|allow|download|drag|copy|move|delete|create|scan|approve|sign|log)\b/i;
/** the line a closing list opens with: "Still yours: …", "Needed from you: …", "What I need from you: …" */
const YOURS = /^(?:(?:and|also|still|now)\s+)*(?:yours(?: to do)?|(?:needed|what i(?: still)? need) from you|your (?:steps?|part|side))\b[^.?!:]{0,50}:/i;
const REPLY_WITH = /^(?:please )?reply with (?:a |your )(?:yes|no|choice|answer)\b/i;
// optional offers at the end of a finished reply: not a wait
const OFFER =
  /^(?:want\b|do you want me to|would you like me to|shall i also|should i also|if you(?:'d)? like|if you want|happy to|i can also|i could also|let me know if you(?:'d)? (?:like|want)|any(?:thing)? else)\b/i;
/** the same words from a session that was told to keep going (rule 250): it stopped, so this is the question it stopped for */
const ASKS_TO_GO_ON = /^(?:do you want me to|want me to|would you like me to)\b/i;
// a closing line that only offers more help
const FAREWELL = /^(?:let me know if (?:you|there)|hope (?:this|that) helps|anything else)\b/i;
const NOT_WAITING = /\b(?:nothing|anything|whether|no (?:\w+ )?(?:is|are)|isn't|is not|aren't|are not|not|0|zero|none)\b[^.?!]{0,40}\b(?:waiting|waits) (?:on|for) you\b|\bno (?:\w+ )?(?:has|have) (?:\w+ ){0,3}(?:waiting|waited) (?:on|for) you\b/i;
/** rule 251: 'When you want the next one, say "go ahead"' offers NEW work; 'say "push it" when you want this live' is about work that waits */
const NEW_WORK = /^(?:and |so |then )?(?:when(?:ever)?|if|once) you(?:'re| are|'d)?\s+(?:want|like|need|ready for|feel like|up for)\b[^.?!"“]{0,40}\b(?:next|another|more|further|new)\b[^.?!"“]*,\s*(?:just\s+)?(?:say|tell me|send|type|reply|ask|write|let me know)\b/i;
/** what stands in quotation marks was said or shown by somebody else: a count on a screen, another session's words */
const unquoted = (s: string) => s.replace(/"[^"]*"|“[^”]*”/g, '""');

// ─── what a reply only REPORTS about other sessions (rule 214) ───

// asked of the owner here and now, or something this session can't go on without, whatever else the sentence is about
const DIRECT = /\b(?:please|once you|when you(?:'ve|'re| have| are)|after you|as soon as you|tell me|let me know|can you|could you|before i|so (?:that )?i can|i need|i can(?:'t|not)|i(?:'ll| will) (?:wait|continue|carry on|resume|pick))\b/i;
// "… session (WINAI5): needs your go-ahead", "… sessions are still waiting for you", "… session's handoff still says"
const SESSION_WAITS =
  /^(.*?)\bsessions?\b(\s*\([^)]*\))?(?:\s+(?:on|in|at)\s+[\w-]+)?\W*(?:(?:it|they)\s+)?(?:(?:is|are|was|were)\s+)?(?:(?:still|both|all|each|also|now)\s+)*(?:waiting (?:for|on)|waits?|needs?|wants?|asks?|asked|(?:has|have|had) (?:an? |one |two |some )?(?:open )?questions?|('s) [^.?!]{0,60}\b(?:says|said|shows|lists|mentions))\b/i;
// words before "session" that don't name another one: this one, a new one, the tool itself
const NOT_A_NAME = /^(?:this|that|these|those|my|your|our|its|the|an?|no|any|one|each|every|new|next|fresh|old|idle|same|current|first|last|all|claude|code|codex|hermes|chrome|browser|login|web)$/i;
const ITEM = /^\s*(?:[-*•]|\d+[.)])\s+/;

/**
 * Is this sentence (or list item) about ANOTHER session that waits? "Publisher app session (WINAI5): needs your
 * go-ahead" reads like an ask, but that session has its own card and its own alert. A miss costs more than a false
 * alarm, so everything else stays an ask: the other session must be named and be what waits (not "the plan for the
 * Publisher session needs your OK", not "restarting it needs your OK"), nothing may be asked directly, and a sign-in
 * counts only when it is plainly another session's ("the Velocity session needs you to log in" is a web sign-in).
 */
function aboutAnother(s: string): boolean {
  const t = s.replace(ITEM, "");
  if (DIRECT.test(t) || /\?\s*$/.test(t)) return false;
  const m = SESSION_WAITS.exec(t);
  if (!m) return false;
  // what stands right before "session", from the last comma on
  const subject = (m[1].split(/[,;:·—–]|\band\b|\bbut\b/i).pop() ?? "").trim();
  const words = subject.split(/\s+/).filter(Boolean);
  if (/ing$/i.test(words[0] ?? "") || /\b(?:for|of|to|in|on|from|with|about|by|at|if|when|while|until|unless|because|since|that|this|my|our)\b/i.test(subject)) return false;
  const other = /\b(?:other|another)\b/i.test(subject);
  // "(WINAI5)", or "session on WIN-06": a machine's name has a digit in it, a web service's rarely does
  const place = /^\s*\([A-Z][\w-]*\)$/.test(m[2] ?? "") || /\bsessions?\s+(?:on|at)\s+(?=[\w-]*\d)[A-Z][\w-]*/.test(m[0]);
  if (SIGN_IN.test(t) && !other && !m[3] && !place) return false;
  return other || place || words.some((w) => /^["'(]?[A-Z0-9]/.test(w) && !NOT_A_NAME.test(w.replace(/[^\w-]/g, "")));
}

/** a list's first line that says it lists other sessions: "Your other sessions:", "Two other sessions are waiting…:" */
const othersLead = (s: string) => aboutAnother(s) || (/\bother (?:[\w-]+ ){0,3}sessions?\b/i.test(s) && !DIRECT.test(s) && !/^(?!waiting\b)\w+ing\b/i.test(s));
/** "These were still waiting on you when I last looked": what was seen, not an ask */
const LOOKED = /\b(?:waiting|waited) (?:on|for) you\b[^.?!]*\bwhen i (?:last )?(?:looked|checked)\b/i;

/**
 * A paragraph without the list items that only report on other sessions. `above` is the line the list hangs under when
 * that is a paragraph of its own. `lead` = that line introduces nothing of this session's own, so it goes too.
 */
function ownPart(par: string, above = ""): { text: string; lead: boolean } {
  const blocks: { text: string; item: boolean }[] = [];
  for (const l of par.split("\n")) {
    const prev = blocks[blocks.length - 1];
    if (ITEM.test(l)) blocks.push({ text: l, item: true });
    else if (prev && (!prev.item || /^\s/.test(l))) prev.text += `\n${l}`;
    else blocks.push({ text: l, item: false });
  }
  const out: string[] = [];
  let lead = false;
  for (let k = 0; k < blocks.length; ) {
    let intro = "";
    let head: string[] = [];
    if (!blocks[k].item) {
      head = sentences(blocks[k].text.replace(/\s*\n\s*/g, " "));
      if (/:\s*$/.test(blocks[k].text) && blocks[k + 1]?.item) intro = head[head.length - 1] ?? "";
      else {
        out.push(blocks[k++].text);
        continue;
      }
      k++;
    } else if (k === 0) intro = above;
    const items: string[] = [];
    for (; k < blocks.length && blocks[k].item; k++) items.push(blocks[k].text);
    const mine = othersLead(intro) ? [] : items.filter((x) => !aboutAnother(x));
    const drop = mine.length === 0 || LOOKED.test(intro);
    if (drop && head.length) head = head.slice(0, -1);
    else if (drop) lead = true;
    out.push(...(head.length ? [head.join(" ")] : []), ...mine);
  }
  return { text: out.join("\n").trim(), lead };
}

const flat = (p: string) => p.replace(/\s*\n\s*/g, " ").trim();
/** the line a closing list hangs under, when that is a paragraph of its own */
function aboveOf(pars: string[]): string {
  const [up, last] = pars.slice(-2);
  return last !== undefined && ITEM.test(last) && /:\s*$/.test(up) ? (sentences(flat(up)).pop() ?? "") : "";
}

// ─── an ask that can be answered from a phone (rule 241) ───

/** An ask shorter than this rarely says what it is about: "Shall I?", "Which next?", "Should I block those days there too?" */
const ALONE = 75;
/** ask and what stands before it, together */
const ASK_MAX = 240;
/** "Still waiting on you 1.": a list's number ends like a sentence does */
const AT_NUMBER = /(?:^|[\s:])\(?\d{1,2}[.)]$/;
const WAITING_LEAD = /^(?:(?:and|also|still)\s+)*waiting (?:on|for) you(?: from before)?\s*[-–—:]\s*/i;
/** a question that picks from a list */
const CHOICE = /^(?:so,? )?(?:which|what)\b|\b(?:either|one of (?:these|them|those)|these|those|any of (?:these|them|those))\b/i;

/** What a list item is about: up to its first colon, dash or full stop. */
function itemHead(item: string): string {
  const t = item.replace(ITEM, "").replace(/\s*\n\s*/g, " ").trim();
  const head = /^(.{3,}?)(?:[:;.?!](?:\s|$)|\s[-–—]\s|\s\(|$)/.exec(t)?.[1] ?? t;
  return head.length > 48 ? `${head.slice(0, 47).replace(/\s+\S*$/, "")}…` : head;
}

/** A paragraph as its list items and the text between them, each on one line. */
function blocksOf(par: string): { text: string; item: boolean }[] {
  const out: { text: string; item: boolean }[] = [];
  for (const l of par.split("\n")) {
    const prev = out[out.length - 1];
    if (ITEM.test(l)) out.push({ text: l.trim(), item: true });
    else if (prev && (!prev.item || /^\s/.test(l))) prev.text += ` ${l.trim()}`;
    else out.push({ text: l.trim(), item: false });
  }
  return out;
}

/**
 * The ask as it reads on a phone, where nothing of the reply stands above it. 163 of 394 real asks were under 75
 * characters ("Shall I build it?", "Do you want it?"), and one that opened a list ended at its number ("Still waiting
 * on you 1."; 2026-12-27). A short one gets the sentence or two before it, a choice the names of what is offered, a
 * cut one the first thing of its list. Only the words change: what counts as an ask is decided before this.
 */
function telling(ask: string, pars: string[]): string {
  let p = -1;
  for (let k = pars.length - 1; k >= Math.max(0, pars.length - 3) && p < 0; k--) if (flat(pars[k]).includes(ask)) p = k;
  if (p < 0) {
    // put together from what is left of a list ("Waiting on you - the second thing"): without the list's own first words
    const own = ask.replace(WAITING_LEAD, "");
    return clip(own !== ask && own.length >= 20 ? own.charAt(0).toUpperCase() + own.slice(1) : ask);
  }
  if (AT_NUMBER.test(ask)) {
    const all = flat(pars[p]);
    const next = sentences(all.slice(all.indexOf(ask) + ask.length))[0];
    if (next) ask = `${ask.replace(AT_NUMBER, "").replace(/[\s:,]+$/, "")}: ${next}`;
  }
  const bare = ask.replace(WAITING_LEAD, "");
  if (bare !== ask && bare.length >= 20) ask = bare.charAt(0).toUpperCase() + bare.slice(1);
  ask = ask.replace(/^[-*•]\s+/, "").replace(/([;:])\s[-*•]\s+(?=\S)/g, "$1 ").replace(/([.?!])\s[-*•]\s+(?=\S)/g, "$1 · ");
  if (ask.length >= ALONE) return clip(ask);

  let before = "";
  const own = blocksOf(pars[p]);
  let at = -1;
  for (let k = own.length - 1; k >= 0 && at < 0; k--) if (own[k].text.includes(ask)) at = k;
  if (at < 0) return clip(ask);
  const said = sentences(own[at].text.replace(ITEM, ""));
  const mine = said.findIndex((s) => s.includes(ask) || ask.includes(s));
  const up = said.slice(0, Math.max(0, mine)).filter((s) => !AT_NUMBER.test(s));
  if (up.length) {
    before = up[up.length - 1];
    if (up.length > 1 && before.length + ask.length < ALONE + 15) before = `${up[up.length - 2]} ${before}`;
  } else if (!own[at].item) {
    // first in its own paragraph: the list it picks from, or the end of the text above it
    let above = own.slice(0, at);
    for (let k = p - 1; k >= Math.max(0, p - 3) && !above.length; k--) {
      const b = blocksOf(pars[k]).filter((x) => x.text && !x.text.startsWith("|"));
      const heading = b.length === 1 && !b[0].item && b[0].text.length < 60 && !/[.!?:)"]$/.test(b[0].text);
      if (!heading) above = b;
    }
    const items: string[] = [];
    for (let k = above.length - 1; k >= 0 && above[k].item; k--) items.unshift(above[k].text);
    if (items.length > 1) {
      if (CHOICE.test(ask) || ask.length < 25) before = `${items.slice(0, 4).map(itemHead).join(" / ")}${items.length > 4 ? " / …" : ""}`.replace(/([^.…])$/, "$1.");
    } else if (above.length) {
      const s = sentences(above[above.length - 1].text.replace(ITEM, ""));
      before = s[s.length - 1] ?? "";
      if (s.length > 1 && before.length + ask.length < ALONE + 15) before = `${s[s.length - 2]} ${before}`;
    }
  }
  if (!before) return clip(ask);
  const room = ASK_MAX - ask.length - 1;
  return `${before.length > room ? `${before.slice(0, room - 1).replace(/\s+\S*$/, "")}…` : before} ${ask}`;
}

// ─── a session that waits for its own work, not for the owner (rule 214) ───

const WORK = "machines?|builds?|releases?|rollouts?|updates?|tests?|checks?|runs?|jobs?|tasks?|renders?|rendering|exports?|uploads?|downloads?|deploys?|deployments?|agents?|subagents?|workers?|watchers?|monitors?|commands?|scripts?|recordings?|captures?|encodes?|encoding|transcriptions?|suite|pipeline|CI";
const OWN_WORK = new RegExp(
  `\\b(?:once|when|after|as soon as)\\s+(?:[\\w-]+\\s+){0,4}?(?:${WORK})\\s+(?:(?:has|have|is|are|all|both|each)\\s+){0,2}(?:reports?|reported|finish(?:es|ed)?|completes?|completed|ends?|ended|pass(?:es|ed)?|done|through)\\b` +
    `|\\bwhen the (?:[\\w-]+ )?notification (?:arrives|comes)\\b`,
  "i",
);
// "Waiting for the build to finish. I'll resume when it's ready.": said outright, in this sentence or the one before
const WAITS_FOR_WORK = new RegExp(`\\bwaiting (?:for|on) (?:the|its|my|both|all) (?:[\\w-]+\\s+){0,4}?(?:${WORK}) to (?:finish|complete|end|pass|come back)\\b`, "i");
// "The release checks are running. I'll carry on as soon as they finish.": the sentence before says what "they" are
const RUNNING = new RegExp(`\\b(?:${WORK}|reports?|research)\\b[^.?!]*\\b(?:running|going(?! to\\b)|under way|in progress)\\b|\\bwaiting (?:on|for) the (?:[\\w-]+\\s+){0,4}?(?:${WORK})\\b`, "i");
const THEY_END = /\b(?:once|when|after|as soon as)\s+(?:it|they|these|those|both|all)\s+(?:(?:has|have|is|are|all|both)\s+){0,2}(?:finish(?:es|ed)?|completes?|completed|comes? back|reports?(?: back| in)?|lands?|landed|ends?|ended|done|through)\b/i;
// what only a person does, so the wait may be the owner's after all
const BY_HAND = /\b(?:you|your|approv\w*|confirm\w*|accept\w*|allow\w*|grant\w*|sign\w*|answer\w*|review\w*|press\w*|click\w*)\b/i;
const DO_IT = /^(?:(?:so|then|now|first|next|just|also)[,:]?\s+)*(?:press|run|open|click|tap|go to|sign|log|paste|send|upload|install|restart|reboot|choose|pick|select|enter|type|plug|allow|approve|connect|start|turn|switch|scan|download)\b/i;
/**
 * "I'll carry on when the machines report they're updated" waits for a job the session started, and it goes on by
 * itself (2026-12-26: it stood in the Inbox as "your step needed"). Only when the sentence names such work and how it
 * ends, and nothing in it is a person's to do: "once it's done", "once the update is approved" stay an ask.
 * Both halves may stand in one sentence: "The checks are still running, and I'll carry on when they finish" (rule 257).
 */
const onItsOwnWork = (s: string, before = "") => !BY_HAND.test(s) && (OWN_WORK.test(s) || WAITS_FOR_WORK.test(s) || (THEY_END.test(s) && RUNNING.test(s)) || (!BY_HAND.test(before) && (WAITS_FOR_WORK.test(before) || (THEY_END.test(s) && RUNNING.test(before)))));

// ─── a question that "Yes" answers (rule 242) ───

/** What the buttons under a plain yes / no question say, which is exactly what they send. */
export const YES_NO = ["Yes", "No"];
/** "Shall I …?", "…, should I …?", "Is that OK?", "Do you want it in the next release?": the start, or after a pause */
const MAY_I =
  /(?:^|[,;:]\s+|\s[-–—]\s+)(?:so,?\s+|then,?\s+|and\s+)?(?:(?:shall|should|may|can) i\b|(?:is|are|would) (?:it|that|this|these|those|you) (?:be )?(?:ok|okay|all right|alright|fine|happy|good)\b|ok(?:ay)? (?:to|if)\b|do you (?:still )?want (?:it|that|this|these|those|them|all|both)\b|(?:does (?:it|that|this) )?(?:sounds?|looks?) (?:good|right|ok|okay|fine)\b)/i;
/** a choice, or a second question in the same sentence: "Yes" would leave open which */
const MORE_THAN_YES = /\bor\b|\beither\b|\bwhich\b|\binstead of asking\b|(?:,|\band) (?:is|are|do|does|did|should|shall|may|can|what|how|when|where|who|will|would)\b/i;
/** can't be taken back, costs money or reaches other people: the owner types that answer */
const HEAVY =
  /\b(?:delet\w*|eras(?:e|es|ing)|wip(?:e|es|ing)|purg\w+|destroy\w*|drop(?:ping)? the|overwrit\w+|reset\w*|reformat\w*|factory|force[- ]push\w*|for good|permanent\w*|irreversibl\w*|can(?:'t|not) be undone|pay|pays|paying|payments?|buy\w*|purchas\w*|refund\w*|charg(?:e|es|ing)|spend\w*|transfer\w*|invoice\w*|subscri\w+|send|sends|sending|e-?mails?|emailing|messag(?:e|ing) (?:them|him|her|the|your|every)\b|text (?:them|him|her)|invit(?:e|es|ing)|unsubscrib\w*|password\w*|(?:switch|turn)(?:ing)? off|disabl\w+|uninstall\w*|cents?|dollars?)\b|[$€£]\s?\d/i;

/** …said in other words: "post it on the shop's page", "reply to the customer", "order 200 boxes", "they can't be brought back" */
const PEOPLE = "(?:customers?|clients?|members?|users?|subscribers?|suppliers?|visitors?|guests?|buyers?|sellers?|staff|team|everyone|everybody|people|them|him|her)";
const HEAVY_TOO = new RegExp(
  [
    "\\b(?:can(?:['’]t|not)|can not|could(?:n['’]t| not)|won['’]t|never) be (?:undone|brought back|got back|taken back|restored|recovered|put back|reversed)\\b|\\bno way back\\b",
    "\\b(?:i|to|and|then) post\\b|\\bpost(?:ed|ing) (?:it|this|that|them|on|to|in)\\b",
    `\\b(?:reply|respond|write|writing|speak|talk|answer)(?:ing)? (?:back )?to (?:(?:the|our|your|all|every|each) )?(?:\\w+ )?${PEOPLE}\\b`,
    `\\b(?:tell|notify|inform|contact|call|phone|ring|text|remind|warn) (?:(?:the|our|your|all|every|each) )?(?:\\w+ )?${PEOPLE}\\b(?! (?:page|list|table|field|file|name))`,
    "\\bshar(?:e|ing|ed) (?:\\w+ ){1,4}with\\b",
    "\\b(?:i|to|and|then) (?:re)?order\\b(?! (?:\\w+ ){0,3}(?:by|alphabetically)\\b)|\\bordered (?:from|at)\\b",
    "\\b(?:i|to|and|then) (?:book|rent|hire|renew)\\b|\\bcancel(?:s|led|ed|ling|ing)?\\b",
    "\\bremov(?:e|es|ed|ing) (?:\\w+ ){0,5}(?:records?|orders?|customers?|clients?|members?|users?|accounts?|photos?|pictures?|files?|folders?|data|bookings?|comments?|messages?|backups?|history|people)\\b",
  ].join("|"),
  "i",
);
const TO_SOMEONE = /\b(?:[Rr]eply|[Rr]espond|[Ww]rit(?:e|ing)) (?:back )?to (?:M(?:r|s|rs|x)\.? )?[A-Z][a-z]+\b/;
const heavy = (t: string): boolean => HEAVY.test(t) || HEAVY_TOO.test(t) || TO_SOMEONE.test(t);

/**
 * Can this closing question be answered by "Yes" or "No" and nothing else? "Shall I commit and push it?" got a typed
 * yes 15 times out of 19 on Raider18, never a no (2026-12-27). Buttons only when a yes can mean ONE thing: the only
 * question at the end of the reply, no choice in it, shown whole, and nothing in it that can't be taken back, costs
 * money or goes to other people. Anything else keeps the reply box alone.
 */
function plainYesNo(question: string, pars: string[], shown: string, goOn = false): boolean {
  if (!shown.endsWith("?") || !(goOn || MAY_I.test(question)) || MORE_THAN_YES.test(question) || heavy(shown) || heavy(question)) return false;
  // another question near it ("1. … ? 2. … ?", "Two decisions: …?") would leave open which one was answered
  const near = pars.slice(-4).flatMap((p) => p.split("\n")).join(" ").replace(/["“][^"”]*["”]/g, "");
  return (near.match(/\?(?=\s|$|[)*])/g) ?? []).length === 1;
}

/**
 * What the reply asks of the owner, judged from its last paragraph (and the one before when the last is short), or
 * null when it doesn't ask anything that blocks the work. `goesOn`: the owner told this session to keep going by itself,
 * so "Do you want me to push it?" at its end isn't an offer after finished work, it is what it stopped for (rule 250).
 * `report`: it ended in the form Autopilot asks for, which has a list for what it needs (rule 281).
 */
export function asksOwner(reply: string | null | undefined, goesOn = false, report = false): OwnerAsk | null {
  const ask = judge(reply, goesOn, report);
  // 'Sign in, then say "done".': its own words are the answer (rule 263), under an ask that shows what they are for
  const named = namedWords(reply, true);
  if (!named?.say.length) return ask;
  if (!ask) return named.after ? { reason: SIGN_IN.test(named.text) ? "sign-in" : "action", text: named.text, say: named.say } : null;
  // "Yes" and "No" answer the question at the end; a bare "go" beside them would leave open what for
  const say = ask.yesNo ? named.say.filter((w) => !BARE.test(w)) : named.say;
  if (!say.length) return ask;
  const shown = say.every((w) => ask.text.toLowerCase().includes(w.toLowerCase()));
  // the question stays last: Yes and No belong to it
  const text = shown ? ask.text : ask.yesNo ? `${clip(named.text, 160)} ${ask.text}` : clip(`${ask.text} ${named.text}`, 300);
  return { ...ask, text, say };
}

function judge(reply: string | null | undefined, goesOn: boolean, report: boolean): OwnerAsk | null {
  if (!reply) return null;
  const pars = plain(String(reply))
    .split(/\n\s*\n/)
    .filter((p) => flat(p) && !/^[-*•]?\s*$/.test(flat(p)));
  if (!pars.length) return null;
  // a reply that ends by reporting on other sessions: its own last words are above that
  for (let k = 0; k < 2 && pars.length > 1; k++) {
    const above = aboveOf(pars);
    const end = ownPart(pars[pars.length - 1], above);
    if (sentences(flat(end.text)).some((s) => !LOOKED.test(s) && !aboutAnother(s))) break;
    pars.pop();
    if (above && end.lead) {
      const kept = sentences(flat(pars[pars.length - 1])).slice(0, -1).join(" ");
      if (kept) pars[pars.length - 1] = kept;
      else pars.pop();
    }
  }
  if (!pars.length) return null;
  // the end of the reply: the last paragraph, plus the one before when the last is a short line
  const last1 = pars[pars.length - 1];
  const above = aboveOf(pars);
  const end = ownPart(last1, above);
  const tail = [flat(end.text)];
  if (pars.length > 1 && flat(last1).length < 160) {
    const before = ownPart(pars[pars.length - 2]).text;
    tail.unshift(above && end.lead ? sentences(flat(before)).slice(0, -1).join(" ") : flat(before));
  }
  // "Nothing is waiting on you", "whether anything waits on you", another session's wait: a report, not an ask
  const sents = tail.flatMap(sentences).filter((s) => !FAREWELL.test(s) && !NEW_WORK.test(s) && !NOT_WAITING.test(s) && !LOOKED.test(s) && !aboutAnother(s));
  if (!sents.length) return null;

  // a real question at the end comes before a sign-in that only stands in a list above it
  const asked = /\?\s*$/.test(sents[sents.length - 1]) && !OFFER.test(sents[sents.length - 1]);
  const signIn = sents.find((s) => asksSignIn(s, report) && (!asked || TO_YOU.test(s)));
  if (signIn) return { reason: "sign-in", text: telling(signIn, pars) };

  // a real question at the very end (not an optional offer)
  const last = sents[sents.length - 1];
  const goOn = goesOn && ASKS_TO_GO_ON.test(last);
  if (/\?\s*$/.test(last) && (goOn || !OFFER.test(last)) && !/\balso\b/i.test(last)) {
    const text = telling(last, pars);
    return { reason: goOn || APPROVE.test(last) || /^(?:should|shall|can|may) i\b/i.test(last) ? "approve" : "question", text, ...(plainYesNo(last, pars, text, goOn) ? { yesNo: true as const } : {}) };
  }
  // "Reply with a yes and your choice of address, and I'll begin"
  const approve = sents.find((s) => REPLY_WITH.test(s) || (APPROVE.test(s) && (TO_YOU.test(s) || /^(?:confirm|approve|say yes|reply yes)\b/i.test(s)) && !OFFER.test(s)));
  if (approve) return { reason: "approve", text: telling(approve, pars) };
  const action = sents.find((s) => (ACTION.test(s) || YOURS.test(s)) && !OFFER.test(s));
  if (action) return { reason: "action", text: telling(action, pars) };
  const told = sents.some((s) => DO_IT.test(s)); // "Press Update all. I'll carry on when the update is done."
  const waits = sents.find((s, k) => /\b(waiting (?:for|on) you|i(?:'ll| will) (?:wait|continue|carry on|resume) (?:once|when|after|as soon as)|(?<!hand (?:it|this|them) )over to you)\b/i.test(unquoted(s)) && (told || !onItsOwnWork(s, sents[k - 1])));
  if (waits) return { reason: "action", text: telling(waits, pars) };
  return null;
}

// ─── a suggested next prompt: an offer at the end of finished work (not a wait) ───

export interface NextStep {
  /** the reply's own sentence that offers it */
  text: string;
  /** that offer as a prompt the owner can send ("Update the docs") */
  prompt: string;
  /** the words the reply names itself, each a button that sends exactly them; empty = the owner types them (rule 263) */
  say?: string[];
}

// "Want me to also…?", "If you want X, I can…", "I can also…", "Or ask the Hub to…", "Tell me the folder, or I'll…"
const SUGGEST =
  /^(?:or\s+)?(?:want\b|do you want me to|would you like me to|shall i|should i (?:also|next)|if you(?:'d)? (?:like|want)|if (?:that's|it's) useful|happy to|i can (?:also|next|then)|i could (?:also|next|then)|next,? i (?:can|could)|a (?:good|sensible|natural) next step|the next step (?:is|would be)|tell me (?:the|which|what|where)\b[^.?!]*,? or i(?:'ll| will)|say (?:the word|yes|go)|ask (?:the hub|me) to)\b/i;
// "I can start a Claude session…" inside "If you want the plan, I can start…"
const SUGGEST_ANYWHERE = /\b(?:i can|i could|i(?:'ll| will) happily)\s+(?:also\s+)?(\w[^.?!]*)/i;

// ─── the words a reply names for the owner to say (rule 263) ───

const SAY = "(?:say:?|(?:reply|answer|respond)(?: with)?|tell me)(?: just| only)?";
const SAY_WORDS = new RegExp(`\\b${SAY}\\s+["“]([^"“”\\n]{1,80})["”]`, "gi");
/** "It's waiting for your "push the release now".", "ready on your word: "push it"" */
const YOUR_WORDS = /\b(?:(?:waits?|waiting|ready|holds?|holding|held|standing by)(?: (?:it|this|that|them))? (?:for|on)|needs?|until|without) your (?:words?[:,]?\s*)?["“]([^"“”\n]{1,80})["”]/gi;
/** 'say "go", "wait" or just "stop"', 'say "go" to start, or "hold" if you want to test it first': the other choices */
const OR_WORDS = /^(?:\s*,\s*|\s*\/\s*|(?:[^"“”.!?;:\n]{0,70}[\s,(])?or\s+(?:just\s+|say\s+|reply\s+)?)["“]([^"“”\n]{1,80})["”]/i;
/** "say **push it**" marks its words the way others put them in quotes */
const SAY_BOLD = new RegExp(`(\\b${SAY}\\s+)((?:\\*\\*[^*"“”\\n]{1,60}\\*\\*(?:,? or (?:just )?|, |\\s*\\/\\s*)?)+)`, "gi");
const DOES = "sign|log|come|go|do|open|run|press|click|tap|paste|send|upload|install|restart|reboot|choose|pick|select|enter|type|plug|allow|approve|connect|start|stop|turn|switch|scan|download|finish|complete|check|look|read|answer|fix|add|create|copy|set|make|give|let|close|unlock|test|try|update|pull|merge|drag|wait|call|review|confirm|move|tell|save|put|get|use|have|watch|share|invite|grant|accept|change|rename|remove|delete";
const TOLD_TO = new RegExp(`^(?:(?:so|then|now|first|next|just|also|please|and|or|once more|again)[,:]?\\s+)*(?:${DOES})\\b`, "i");
const LINKS = "(?:(?:so|then|or|but|just|please|simply|otherwise|instead|either|first|next|finally)\\b,?\\s*)*";
const AT_START = new RegExp(`^(?:(?:and|now|also)\\b,?\\s*)?${LINKS}$`, "i");
const AFTER_PAUSE = new RegExp(`(?:([,])|[;:(–—]|\\s-)\\s*${LINKS}$`, "i");

/**
 * Is it the owner who is told to say it? "…, then say "done"", "nothing goes out until you say "send it"" are; "the page may
 * still say "up to date"", "cards without a figure now say "No data"" tell what something shows. `lead`: the sentence up to
 * the word "say". Only forms that name the owner, or an order, count: a miss leaves the reply box, a wrong one a wrong button.
 */
function toldToSay(lead: string): boolean {
  const t = lead.replace(ITEM, "").trimStart();
  if (/\b(?:e\.g\.|for example|for instance|such as|like)[,:]?\s*$/i.test(t)) return false;
  // a program's own question ("if it asks about the gallery, answer "Y""), another session's orders ("it's told not to until you say …")
  if (/\bprompts?\b[^,;]*[:,]\s*$|\b(?:is|are|was|were|'s|'re|been|i|i've) (?:also )?told\b/i.test(t)) return false;
  if (AT_START.test(t)) return true;
  if (/\b(?:until|unless|when(?:ever)?|once|if|as soon as|after) you(?:\s+(?:just|only|then))?\s*$/i.test(t)) return true;
  if (/\byou(?:\s+(?:just|only))?(?:\s+(?:need|have))?\s+to\s+(?:just\s+)?$/i.test(t)) return true;
  const pause = AFTER_PAUSE.exec(t);
  // after a comma it may still be the pages that say it ("The cards, once refreshed, say …")
  if (pause) return !pause[1] || /\b(?:you|your|i|i'(?:ll|m|ve)|me|my)\b/i.test(t) || /^(?:if|when|whenever|once|for|to|after|before|otherwise|or|then|as soon as)\b/i.test(t) || TOLD_TO.test(t);
  // "Sign in there and say "done"": the same person does both
  const link = /^(.*?)[,]?\s+(?:and|or|then|and then)\s+(?:just\s+|then\s+|please\s+)?$/i.exec(t);
  return !!link && TOLD_TO.test((link[1].split(/[;:–—(]\s*|,\s+(?=then\b)/).pop() ?? "").trim());
}

/** Is this something a button can say? Whole, plain words: not a pattern to fill in, a command, an address or a question. */
const sayable = (w: string) => w.length > 0 && w.length <= ANSWER_OPTION_CHARS && !/^[yn]$/i.test(w) && !/[<>{}[\]\\=$|`?…]|\.\.\.|https?:|^[/@#-]/.test(w) && /[a-z]/i.test(w);
/** words that say what will happen only together with their sentence */
const BARE = /^(?:\S+|go ahead|go for it|do it|do that|keep going|carry on|yes please|all of (?:it|them)|the (?:first|second|third|last)(?: one)?)$/i;

/** 'answer "how do I" questions', 'tell me "which page" you were on', 'say "not enough yet" rather than guess': not an answer to send */
const TELLS_ON = /^\s+(?:questions?|messages?|buttons?|cards?|lines?|labels?|links?|pages?|tabs?|fields?|boxes|box|notices?|badges?|prompts?|(?:it|they|he|she) \w|you (?:were|are|saw|see)\b|rather than\b|instead of\b|is\b|are\b|was\b|were\b)/i;
/** what is said after doing something: the session can't go on before that */
const DONE_WORDS = /^(?:(?:i'?m |it'?s |ok,? |okay,? |all )?(?:done|ready|finished|signed in|logged in|connected|installed|restarted)(?: now)?|in|retry|try again)$/i;

/** how much of a reply's end is looked through for named words */
const NAMED_IN = 4000;

/**
 * The words the end of a reply names for the owner: 'Say "push the release now" and it goes live' (rule 263). 224 of this
 * fleet's replies named theirs and 106 of those showed nothing anywhere, though the owner then sent just those words
 * (2026-12-30). `say` is what a button may send, exactly; words that delete, pay or write to people are the owner's to type
 * (rule 242), and so is a bare "go" when that is what its sentence is about. `text`: the sentences that name them.
 * `after`: one of them is said after doing something ("Sign in there and say "done""). `typed`: the first the owner types.
 */
export function namedWords(reply: string | null | undefined, blocking = false): { say: string[]; text: string; typed?: string; after?: true } | null {
  if (!reply) return null;
  const marked = String(reply)
    .replace(/^\s*[>|].*$/gm, "")
    .replace(SAY_BOLD, (_, verb: string, words: string) => verb + words.replace(/\*\*([^*]+)\*\*/g, '"$1"'));
  const all = plain(marked);
  const end = all.length > NAMED_IN ? all.slice(all.indexOf("\n", all.length - NAMED_IN) + 1) : all;
  const say: string[] = [];
  const from: string[] = [];
  const seen = new Set<string>();
  let after = false;
  let typed = "";
  for (const par of end.split(/\n\s*\n/))
    for (const b of blocksOf(par))
      for (const s of sentences(b.text)) {
        // the next piece of work isn't the answer to what this one waits for
        if (blocking && NEW_WORK.test(s.replace(ITEM, ""))) continue;
        for (const m of [...[...s.matchAll(SAY_WORDS)].filter((x) => toldToSay(s.slice(0, x.index))), ...s.matchAll(YOUR_WORDS)]) {
          const words = [m[1]];
          let rest = s.slice(m.index + m[0].length);
          if (TELLS_ON.test(rest)) continue;
          for (let o = OR_WORDS.exec(rest); o && words.length < ANSWER_OPTIONS_MAX; o = OR_WORDS.exec(rest)) {
            words.push(o[1]);
            rest = rest.slice(o[0].length);
          }
          for (const w0 of words) {
            const w = w0.replace(/\s+/g, " ").trim().replace(/[.,;:!]+$/, "").trim();
            if (!sayable(w)) continue;
            const known = seen.has(w.toLowerCase());
            seen.add(w.toLowerCase());
            if (known) continue;
            if (DONE_WORDS.test(w)) after = true;
            if (HEAVY.test(w) || (BARE.test(w) && HEAVY.test(s))) typed ||= w;
            else say.push(w);
            // a sentence that only names the same words again says nothing more
            const line = s.replace(ITEM, "");
            if (!from.includes(line)) from.push(line);
          }
        }
      }
  return seen.size ? { say: answerOptions(say), text: clip(from.join(" "), 300), ...(typed ? { typed } : {}), ...(after ? { after: true as const } : {}) } : null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The offer as something to send: "Want me to also update the docs?" → "Update the docs". */
function asPrompt(s: string): string {
  // "…; it offers to do that now": the aside after a semicolon isn't part of the ask
  let t = s.replace(/;.*$/, "").replace(/[?.!]+\s*$/, "").trim();
  const strip = [
    /^or\s+/i,
    /^(?:want me to|do you want me to|would you like me to|shall i|should i)\s+(?:also\s+|next\s+)?/i,
    /^want\s+(?:me\s+to\s+)?/i,
    /^(?:i can|i could|happy to|next,? i (?:can|could))\s+(?:also\s+|next\s+|then\s+)?/i,
    /^(?:a (?:good|sensible|natural) next step|the next step) (?:is|would be)(?: to)?\s+/i,
    /^ask (?:the hub|me) to\s+/i,
  ];
  // "If you want the plan…, I can start a session…" → the part after "I can"
  const m = /^if\b[^,]*,\s*(.*)$/i.exec(t);
  if (m) t = m[1];
  for (const r of strip) t = t.replace(r, "");
  t = t.replace(/\b(?:for you|if you(?:'d)? like|if you want)\b/gi, "").replace(/\s+,/g, ",").replace(/\s{2,}/g, " ").trim().replace(/,$/, "");
  return t ? cap(t) : s;
}

/**
 * The next step a FINISHED reply offers, as a quiet suggestion (never a wait: asksOwner says what blocks). Taken from
 * the reply's last paragraph (and the one before when the last is short); a bare "anything else?" is not one.
 * ("If you want the plan the note asks for, I can start a Claude session on Idris-2 for it." 2026-12-03)
 */
export function suggestsNext(reply: string | null | undefined): NextStep | null {
  if (!reply) return null;
  // 'Say "push the release now" when you want this live': the words it names are the prompt (rules 251, 263)
  const named = namedWords(reply);
  if (named) return { text: named.text, prompt: named.say[0] ?? named.typed ?? "", say: named.say };
  const pars = plain(String(reply))
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter((p) => p && !/^[-*•]?\s*$/.test(p));
  if (!pars.length) return null;
  let tail = pars.slice(-1);
  if (pars.length > 1 && tail[0].length < 160) tail = pars.slice(-2);
  const sents = tail.flatMap(sentences);
  for (let k = sents.length - 1; k >= 0; k--) {
    const s = sents[k];
    if (FAREWELL.test(s) || /^let me know if you need\b/i.test(s) || /^any(?:thing)? else\b/i.test(s)) continue;
    const offer = SUGGEST.test(s) || (/^if you\b/i.test(s) && SUGGEST_ANYWHERE.test(s));
    if (!offer) continue;
    // "Tell me the folder, or I'll use X": the offer is the sentence before ("I can start a session…") when there is one
    if (/^tell me\b/i.test(s) && k > 0 && (SUGGEST.test(sents[k - 1]) || SUGGEST_ANYWHERE.test(sents[k - 1]))) {
      const both = `${sents[k - 1]} ${s}`;
      return { text: clip(both, 300), prompt: clip(`${asPrompt(sents[k - 1])}. ${s.replace(/^tell me\b[^,]*,?\s*or\s+/i, "").replace(/^i(?:'ll| will)\s+/i, "").replace(/[.!]+$/, "").replace(/^\w/, (c) => c.toUpperCase())}.`, 300) };
    }
    const prompt = asPrompt(s);
    // "Want either?" names nothing to do
    if (prompt.split(/\s+/).length < 2) continue;
    return { text: clip(s, 300), prompt: clip(prompt, 300) };
  }
  return null;
}

const GOES_OUT = /\b(?:push(?:es|ing)?|releas\w*|deploy\w*|publish\w*|merg(?:e|es|ing)|live|ship(?:s|ping)?|submit\w*|launch\w*|post(?:s|ing)?|install\w*)\b/i;
/**
 * Is this next step the owner's own to say? Putting work live, or what can't be taken back. Autopilot answers a session's
 * offers with "Yes: …" (rule 155), and 'Say "push the release now"' would have got that yes from it (2026-12-30).
 */
export const ownersWord = (step: NextStep): boolean => onlyOwners(step.text) || onlyOwners(step.prompt);

/** Words that put something live, or that can't be taken back: the owner's to say, whoever else may answer (rules 84, 263). */
export const onlyOwners = (words: string): boolean => GOES_OUT.test(words) || HEAVY.test(words);

/** …and those of them that can't be taken back, cost money or reach people: never said for the owner, whatever they allowed (rule 276). */
export const cantUndo = (words: string): boolean => HEAVY.test(words);

// ─── what the owner is asked, standing by itself, answered in one tap (rules 299, 302) ───

/** a question that yes or no can answer starts with one of these */
const CLOSED = /^(?:(?:so|and|also|then|now),?\s+)?(?:is|are|am|was|were|does|do|did|has|have|can|could|will|would|should|shall|may)\b/i;
/** …and asks to let the session do something, or asks the owner to do it */
const LET_ME = /\b(?:shall|should|may|can|could) i\b|\bok(?:ay)? (?:to|if)\b|\b(?:like|want|prefer) me to\b/i;
/** no would be the word that lets it happen: "Do you mind if I …?", "Any objection to …?", "Is there a reason not to …?" */
const NO_IS_YES = /\bmind\b|\b(?:you|anyone|anybody|they) object\b|\bobjections?\b|\breasons? (?:not|why not|against)\b|\b(?:speaks?|anything|something|are you) against\b|\bproblem (?:with|if)\b|\bbother\b|\bopposed\b/i;
/** yes leaves open which one, how many or what: only the no is a whole answer */
const ONLY_NO = /\bany\b|^(?:do|have) you (?:have|got)\b|^(?:is|are) there\b/i;
/** "Could you say …", "Would you describe …": only their own words answer that */
const IN_WORDS = /^(?:(?:so|and|also|then|now),?\s+)?(?:can|could|would|will) you (?:please |also |maybe |perhaps |quickly )?(?:tell|say|name|describe|explain|suggest|choose|pick|decide|give|show|share|write|list|send me)\b/i;
/** "… keeps who wrote and when?" names two things, it doesn't ask a second one */
const NAMES_TWO = /(\b(?:who|whom|whose|where|how|why|what|when)\b[^,;:?]*) and (?:who|whom|where|how|why|what|when)(?=\?)/i;
const OPEN = /\b(?:know|say|tell|decide[ds]?|sure|remember|ask|chosen?|choose|see|find)\b[^?]*\b(?:who|whom|whose|how|why|where|what|when)\b/i;
const TO_DO =
  "add|allow|approve|attach|book|buy|call|cancel|change|check|clear|click|close|connect|copy|create|delete|download|email|empty|enable|enter|finish|go|install|invite|log|make|mark|merge|move|open|order|paste|pay|phone|plug|post|press|print|publish|put|read|remove|rename|renew|replace|reply|restart|review|run|save|scan|send|set|sign|start|stop|submit|switch|tap|test|tick|top up|transfer|turn|type|unplug|update|upload|upgrade|verify|visit|watch";
/** "Order 1042 is still unpaid.", "Open orders stay as they are.": it says something, and asks for nothing */
const SAYS_SO = `(?:${TO_DO})\\s+(?:(?!(?:the|an?|your|my|our|its?|this|that|these|those|all|both|each|every|them|and|or|in|on|up|out|off|to|again|for|from|with|at|so|if|when|where|which|who|because)\\b)[\\w#’'-]+\\s+){1,2}(?:is|are|was|were|has|have|had|stays?|stands?|comes?|goes|needs?|will|can|must|should|does|did|shows?|looks?|works?|belongs?|remains?|costs?)\\b`;
/** an order to the owner: "Press …", "Before 5 PM, open …", "For the sign-up page, paste …", "If so, add …" */
const ORDER = new RegExp(`^(?:[^:.?!]{1,60}:\\s+)?(?:(?:please|first|then|now|also),?\\s+)*(?:(?:before|by|for|to|when|once|if|in|on|at|after|until|with|from)\\b[^.?!]{0,160}?,\\s+(?:please\\s+)?)?(?!${SAYS_SO})(?:${TO_DO})\\b(?!:)`, "i");
/** "Would you sign it?" asks them to do it; "Would you like …?" and "Can you see …?" ask yes or no */
const WOULD_YOU = new RegExp(`^(?:(?:so|and|also|then|now),?\\s+)?(?:can|could|would|will) you (?:please |also |maybe |perhaps |quickly )?(?:${TO_DO})\\b`, "i");
/** …and one that only their own words answer */
const OWN_WORDS = /\b(?:tell|give|send|show|write)\s+me\b(?!\s+(?:if|when|once)\b)|\blet me know\b(?!\s+(?:if|when|once)\b)|(?:^|[.!?:;]\s+|,\s+)(?:please\s+)?(?:choose|pick|decide|name|say|describe|confirm|answer)\b/i;
const COSTS = /\b(?:costs?|credits?|fees?)\b/i;
/** …reaches people without the word "send" */
const REACHES = /\b(?:newsletters?|mailings?|publish\w*|announc\w+|sign(?:ing)? (?:a|the|this) contract)\b|\bgo(?:es)?(?: out| live)?(?: again)? to\b[^?.!]*\b(?:customers?|clients?|members?|users?|subscribers?|suppliers?|everyone|everybody)\b/i;
/** "Answer before Monday 4 January, 8 AM.": by when, not what (rule 299 asks sessions to say it) */
const BY_WHEN = /^(?:please\s+)?(?:answer|decide|reply|respond|confirm|say(?: so)?|let me know)\s+(?:(?:it|this|me|please)\s+)?(?:by|before|until|no later than)\b(?![^]*\b(?:which|what|who|whom|whose|how|why|where|and|with|or)\b)[^:;?]*$/i;
/** "… [the blue one | the red one]": the answers it offers, written out by the session; by when may stand behind them */
const CHOICES = /\[([^\[\]\n|]*(?:\|[^\[\]\n|]*)+)\](?!\()/g;
/** putting something live, said as something to do: a "live chart" or "the post" isn't */
const GO_LIVE = /\b(?:i|to|and|then|be) (?:push|merge|deploy|release|launch|ship|submit|post|publish)(?:e?d)?\b|\bdeploy\w*|\b(?:go|goes|going|put|puts|putting|make|bring|set|switch) (?:\w+ ){0,4}live\b|\broll(?:s|ing|ed)? (?:\w+ ){0,3}out\b/i;
/** what follows is what happens after a no */
const IF_NOT = /\bif (?:not|no\b|you (?:don['’]t|do not|say no))|\bif (?:it|they|that|this) (?:isn['’]t|aren['’]t|is not|are not|doesn['’]t|don['’]t)\b|\botherwise\b|\bor else\b|\bunless\b|\bwithout (?:an? )?(?:yes|ok(?:ay)?|answer|word)\b/i;
/** a yes keeps things as they are, so it may be the no that costs */
const KEEP = /\b(?:keep|kept|stays?|remains?|retain|leave|left|still (?:need|use|want)(?:ed)?)\b/i;
/** …or a question about how things are, not about doing something */
const ABOUT_DOING = /^(?:(?:so|and|also|then|now),?\s+)?(?:may|shall|should|can|could|do you (?:still )?(?:want|wish)|would you (?:like|prefer|want|rather))\b|\b(?:ok|okay|all right|alright|fine|good) (?:to|if|with|that)\b|\b(?:sounds?|looks?) (?:good|right|ok|okay|fine)\b/i;

/** What stands under a kept question as buttons; each says exactly what is sent. */
export const DONE_IT = "It’s done";
export const YES_SURE = "Yes, go ahead";
export const NO_SURE = "No, I’m sure";
/** the answers that leave everything as it is */
const LEAVES_IT = /^(?:no|none|neither|nothing|not|leave|keep|stay|wait|later|skip|don['’]t|as (?:it is|they are|before))\b/i;
/** Does this answer take a second tap? `sure`: the question's; "all": there a no may cost as much as a yes. */
export const twoTaps = (sure: QuickAnswers["sure"], w: string): boolean => Boolean(sure) && (sure === "all" || !LEAVES_IT.test(w) || (!/^no$/i.test(w) && isCostly(w)));
/** Rule 350: an answer's button takes a whole row: half of one breaks a long word in two on a phone ("CommunityForce'" / "s"). */
export const wideWords = (w: string): boolean => w.length > 18 || w.split(/\s+/).some((x) => x.length > 14);
/** What the second button says, and sends: "Yes" as "Yes, go ahead", any other answer in its own words. */
export const sureWords = (w: string): string => (/^yes$/i.test(w) ? YES_SURE : /^no$/i.test(w) ? NO_SURE : w);
export interface QuickAnswers {
  /** the question without the answers it wrote out */
  text: string;
  say: string[];
  /** a yes here costs money, reaches people or can't be undone: it takes a second tap; "all": so may a no */
  sure?: true | "all";
}

/**
 * Rule 302: the answers that fit something kept for the owner, read from its own words. The question goes along with the
 * answer, so a tap can't land on another one (what rule 242 has to fear); what is left out is a question a button wouldn't
 * answer whole. A plain question has Yes and No, "any of them?" only No, something to do "It’s done", and one that wrote its
 * answers out has those.
 */
export function quickAnswers(text: string): QuickAnswers {
  const own = [...text.matchAll(CHOICES)].at(-1);
  if (own) {
    const rest = text.slice(own.index + own[0].length).replace(/^[.!]/, "").trim();
    // "[yes | no]" as the session wrote it stood in small letters beside the "No" and "It’s done" of other questions
    const say = answerOptions(own[1].split("|"), false).map((w) => (/^(?:yes|no)\b/.test(w) ? w[0].toUpperCase() + w.slice(1) : w));
    // a list that can't be buttons is still a list: yes or no wouldn't answer it
    if (say.length < 2 || say.length !== own[1].split("|").length || (rest && !saysOnly(rest))) return { text, say: [] };
    const asked = [text.slice(0, own.index).trim(), rest].filter(Boolean).join(" ");
    const sure = costs(asked, true) ?? (say.some(isCostly) ? true : undefined);
    return { text: asked, say, ...(sure ? { sure } : {}) };
  }
  const plain = text.replace(/“[^”]*”|"[^"\n]*"/g, "“…”").replace(/[*_`]+/g, "").replace(/\s+/g, " ").trim();
  const parts = plain.split(/(?<=[.!?])\s+/).filter((x) => !BY_WHEN.test(x));
  const asks = parts.filter((x) => /\?[)”"]*$/.test(x));
  const none = { text, say: [] };
  if (asks.length > 1 || (plain.match(/\?(?=\s|$|[)*])/g) ?? []).length > 1) return none;
  if (!asks.length) return parts.some((x) => ORDER.test(x)) && !OWN_WORDS.test(parts.join(" ")) ? { text, say: [DONE_IT] } : none;
  const q = asks[0].replace(/^(?:so|and|also|then|now),?\s+/i, ""); // "So, can you …?" is one question, not a second one
  const after = parts.slice(parts.indexOf(asks[0]) + 1);
  if (!(CLOSED.test(q) || MAY_I.test(q)) || MORE_THAN_YES.test(q.replace(NAMES_TWO, "$1")) || OPEN.test(q) || NO_IS_YES.test(q) || IN_WORDS.test(q) || /^\w+(?:n['’]t| not)\b/i.test(q) || OWN_WORDS.test(q)) return none;
  const sure = costs(text);
  if (ONLY_NO.test(q)) return { text, say: ["No"], ...(sure ? { sure: "all" as const } : {}) };
  const words = OWN_WORDS.test(after.join(" "));
  // a yes here is something the owner does: "Would you sign it?", "Do you want card payments? If so, add the number."
  if (WOULD_YOU.test(q) || after.some((x) => ORDER.test(x))) return words || LET_ME.test(q) || /\b(?:whether|if|which|what)\b/i.test(WOULD_YOU.test(q) ? q : "") ? none : { text, say: [DONE_IT, "No"] };
  if (words) return none;
  return { text, say: YES_NO, ...(sure ? { sure } : {}) };
}
/** What stands behind the answers only tells something ("I found none on either page.") or says by when: it asks for nothing more, and hangs on nothing. */
const saysOnly = (rest: string): boolean =>
  !/[?\[\]]/.test(rest) && !/\b(?:i|we)(?:['’]d)? (?:\w+ )?(?:need|want|require|miss|wait for)\b|\b(?:is|are) (?:still |also )?missing\b/i.test(rest) && !/\b(?:if|unless|otherwise|or else)\b/i.test(rest) && rest.split(/(?<=[.!])\s+/).every((x) => BY_WHEN.test(x) || !(ORDER.test(x) || OWN_WORDS.test(x) || /^(?:or|please)\b/i.test(x)));
/** Which answer to it costs money, reaches people or can't be undone: a yes, or perhaps the no as well ("Keep them? If not, I delete them.") */
function costs(text: string, /** its answers are written out, so each says what it does */ named = false): QuickAnswers["sure"] {
  if (!isCostly(text)) return undefined;
  const plain = text.replace(/\s+/g, " ");
  const not = IF_NOT.exec(plain);
  if (not && isCostly(plain.slice(not.index))) return "all";
  if (named) return true;
  const q = askedIn(plain);
  return !ABOUT_DOING.test(q) || (KEEP.test(q) && !isCostly(q)) ? "all" : true;
}
/** the question itself, without what stands around it */
const askedIn = (plain: string): string => plain.split(/(?<=[.!?])\s+/).find((x) => /\?[)”"]*$/.test(x)) ?? plain;
/** Does it ask whether something is to be done ("May I …?"), and not how things are ("Is it paid already?")? */
export const asksToDo = (text: string): boolean => ABOUT_DOING.test(askedIn(text.replace(/\s+/g, " ").trim()));
/**
 * The same, with what the session would choose counted in, which stands apart from the question (rule 306): "Should I keep the old
 * copies? I'd delete them." is a question whose no deletes them (rule 368).
 */
export function sureWith(q: QuickAnswers, advice: string | undefined): QuickAnswers["sure"] {
  if (!advice || !isCostly(advice) || !q.say.length || q.say.includes(DONE_IT)) return q.sure;
  if (q.sure === "all" || q.say.every((w) => w === "No")) return "all";
  return costs(`${q.text} ${advice}`, q.say.join() !== "Yes,No") ?? q.sure;
}
/** Its words speak of money, of other people or of what can't be undone. */
export const isCostly = (text: string): boolean => heavy(text) || COSTS.test(text) || REACHES.test(text) || GO_LIVE.test(text);

/**
 * A card's buttons for whoever looks at it. A session can't tell who pressed "push the release now", so nobody but the owner
 * gets that button; an assistant still has the box, and the job carries their name. `about`: an offer's own sentence, which
 * is what a bare "go" on its button stands for.
 */
export function actionsFor<T extends { path: string; body?: Record<string, unknown> }>(actions: T[] | undefined, role: string, about = ""): T[] | undefined {
  if (role === "owner") return actions;
  return actions?.filter((a) => {
    if (a.path !== "/api/hub/sessions" || a.body?.action !== "reply" || a.body.answers === undefined) return true;
    const words = String(a.body.prompt ?? "");
    return !onlyOwners(words) && !(BARE.test(words) && onlyOwners(about));
  });
}

// ─── questions asked through a tool, not in the reply's words ───

/** how many answer buttons a question may carry, and how long one may be */
export const ANSWER_OPTIONS_MAX = 6;
export const ANSWER_OPTION_CHARS = 60;
const OWN_BUTTONS = new Set(["dismiss", "open", "ask it to fix this", "send answer"]);

/**
 * The choices a question offered, as buttons the owner can answer with in one tap (Inbox, Board). What the button
 * says is EXACTLY what is sent to the session, so each must be short enough to read whole: a longer one is left
 * out (the reply box is still there), never shortened. Events also arrive from other machines and through the
 * vault, so this is run again where the buttons are made: only plain one-line strings, no duplicates, none that
 * reads like one of Daedalus's own buttons, six at most. Pure: tested.
 */
export function answerOptions(raw: unknown, /** they stand among the card's own buttons ("Open", "Dismiss") */ among = true): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== "string") continue;
    const s = x.replace(/\s+/g, " ").trim();
    if (!s || s.length > ANSWER_OPTION_CHARS || /[\u0000-\u001f\u007f]/.test(s)) continue;
    const k = s.toLowerCase();
    if ((among && OWN_BUTTONS.has(k)) || out.some((o) => o.toLowerCase() === k)) continue;
    out.push(s);
    if (out.length >= ANSWER_OPTIONS_MAX) break;
  }
  return out;
}

/**
 * The one-tap answers under an ask at the END of a turn, where the owner's next message is the answer (rules 68, 242):
 * the choices its card offered, or Yes / No for a plain question. None for a card asked mid-turn.
 */
export function tapAnswers(ask: (OwnerAsk & { options?: string[]; tool?: string }) | null | undefined): string[] {
  if (!ask || ask.reason === "check") return [];
  if (ask.tool) return answeredByResult(ask.tool) ? [] : answerOptions(ask.options);
  return answerOptions([...(ask.yesNo ? YES_NO : []), ...(ask.say ?? [])]);
}

/** An ask carried by a tool call, with the answer buttons it offered. */
export interface ToolAsk extends OwnerAsk {
  options: string[];
  /** AskUserQuestion can ask up to four questions at once: each with its options (the first is also text/options) */
  questions?: { text: string; options: string[] }[];
  /** the tool that asked (its full name) */
  tool?: string;
}

/**
 * Does this tool's RESULT carry the owner's answer? AskUserQuestion, the branch card, the folder picker and plan
 * approval return the owner's choice as their result, so a result means it was answered. The Claude app's wrap-up
 * returns at once and the answer arrives as the owner's next message, so its result means nothing.
 */
export const answeredByResult = (tool: string | undefined): boolean => !!tool && !/(?:^|__)wrap_up$/.test(tool);

/** The tools askFromTool (below) reads: their input is kept whole, a cut one couldn't be read. */
export const asksByTool = (tool: string | undefined): boolean => !!tool && /^(?:AskUserQuestion|ExitPlanMode)$|(?:^|__)(?:wrap_up|propose_branch|request_directory)$/.test(tool);

const questionReason = (q: string): AskReason =>
  APPROVE.test(q) || /^(?:should|shall|can|may) i\b/i.test(q) || /^(?:commit|push|deploy|publish|delete|merge|send|go ahead)\b/i.test(q) ? "approve" : "question";

/**
 * The Claude app ends a turn with its own tool (mcp__ccd_turn__wrap_up: { recap, ask?, actions?: [{ label }] }) and
 * shows `ask` as a question card with buttons; Claude Code's AskUserQuestion ({ questions: [{ question, options }] })
 * asks mid-turn. Either way the question is in the tool's INPUT, not the reply text, so a reply reader never saw it
 * (the ACF JV "Is acfjvllc.com the domain this site will move to?" card, 2026-12-02). `input` may be the object or its
 * JSON text (as the thread view holds it).
 */
export function askFromTool(name: string | undefined, input: unknown): ToolAsk | null {
  if (!name) return null;
  let i: unknown = input;
  if (typeof i === "string") {
    try {
      i = JSON.parse(i);
    } catch {
      return null;
    }
  }
  if (!i || typeof i !== "object") return null;
  const o = i as Record<string, unknown>;
  const labels = (xs: unknown) =>
    (Array.isArray(xs) ? xs : [])
      .map((a) => (typeof a === "string" ? a : String((a as { label?: unknown })?.label ?? "")).trim())
      .filter(Boolean)
      .slice(0, 6);
  if (/(?:^|__)wrap_up$/.test(name)) {
    const ask = typeof o.ask === "string" ? o.ask.replace(/\s+/g, " ").trim() : "";
    return ask ? { reason: questionReason(ask), text: clip(ask, 300), options: labels(o.actions), tool: name } : null;
  }
  if (name === "AskUserQuestion") {
    const qs = ((Array.isArray(o.questions) ? o.questions : []) as { question?: unknown; options?: unknown }[])
      .slice(0, 4)
      .map((q) => ({ text: typeof q?.question === "string" ? clip(q.question.replace(/\s+/g, " ").trim(), 300) : "", options: labels(q?.options) }))
      .filter((q) => q.text);
    if (!qs.length) return null;
    return { reason: questionReason(qs[0].text), text: qs[0].text, options: qs[0].options, ...(qs.length > 1 ? { questions: qs } : {}), tool: name };
  }
  // the Claude app's own cards (2026-12-02: "Work on a separate branch?" in a LevelUp session showed nowhere)
  if (/(?:^|__)propose_branch$/.test(name)) {
    const b = typeof o.suggested === "string" ? o.suggested.trim().slice(0, 120) : "";
    return { reason: "question", text: `Work on a separate branch?${b ? ` (suggested: ${b})` : ""}`, options: [b ? `New branch ${b}` : "New branch", "Stay on the current branch"], tool: name };
  }
  if (/(?:^|__)request_directory$/.test(name)) {
    const why = [o.reason, o.message, o.prompt, o.purpose].find((v) => typeof v === "string" && v.trim()) as string | undefined;
    return { reason: "action", text: clip(`Choose a folder for this session${why ? `: ${why.replace(/\s+/g, " ").trim()}` : ""}`, 300), options: [], tool: name };
  }
  if (name === "ExitPlanMode") return { reason: "approve", text: "Approve the plan?", options: ["Approve", "Keep planning"], tool: name };
  return null;
}

/** A thread entry, as far as this needs one (lib/sessionThread.ts ThreadEntry). */
export interface AskEntry {
  kind: string;
  name?: string;
  input?: unknown;
  /** a tool's result, when it has one */
  output?: string;
  text?: string;
}

/**
 * What the LAST turn of a thread leaves waiting on the owner: a question asked through a tool since their last
 * message, else the reply's own words when the thread ends with them. Null when the owner has the last word.
 */
export function turnAsk(entries: AskEntry[], goesOn = false): (OwnerAsk & { options?: string[]; tool?: string }) | null {
  let from = 0;
  for (let k = entries.length - 1; k >= 0; k--)
    if (entries[k].kind === "user") {
      from = k + 1;
      break;
    }
  const turn = entries.slice(from);
  if (!turn.length) return null;
  for (let k = turn.length - 1; k >= 0; k--) {
    const e = turn[k];
    if (e.kind === "tool") {
      const a = askFromTool(e.name, e.input);
      // answered already: the result holds the owner's choice
      if (a && !(answeredByResult(e.name) && e.output !== undefined)) return a;
    }
  }
  const last = [...turn].reverse().find((e) => e.kind !== "note");
  return last?.kind === "assistant" ? asksOwner(last.text, goesOn) : null;
}

/** The words a finished thread's last message names for the owner, when it leaves nothing waiting (rule 263): its buttons. */
export function turnSays(entries: AskEntry[]): { say: string[]; text: string } | null {
  const last = [...entries].reverse().find((e) => e.kind !== "note");
  const named = last?.kind === "assistant" ? namedWords(last.text) : null;
  return named?.say.length ? { say: named.say, text: named.text } : null;
}

const PERMISSION_TO_USE = /permission to use (.+?)\.?$/i;
const sameTool = (name: string, said: string) => {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z]/g, "");
  return norm(name.split("__").pop() ?? "") === norm(said);
};

/** Is this what a call came back with when Claude Code's auto mode refused it? (rule 284; `kind`: the transcript's own mark) */
export const autoModeStopped = (kind: unknown, text: string): boolean => kind === "automode-blocked" || (kind === undefined && /^Permission for this action was denied by the Claude Code auto mode classifier\b/.test(text));

/**
 * Auto mode refused the turn's last step, the turn ended, and Claude Code then asks the owner about it, worded like any other
 * permission notice ("Claude needs your permission to use Bash", rule 284): the alert says which step it is. Null = this notice is
 * about something else. `last`: that refused step, `what` in Claude's own few words, empty when it must not be shown.
 */
export function stoppedStep(message: string, last: { name: string; what: string } | null | undefined): string | null {
  const m = PERMISSION_TO_USE.exec(message);
  if (!m || !last || !sameTool(last.name, m[1])) return null;
  const what = last.what.replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();
  return `Auto mode stopped a step${what ? `: ${what.length > 200 ? `${what.slice(0, 199)}…` : what}` : ` (${m[1]})`}. Allow or refuse it in the session's own window.`;
}

/**
 * "Claude needs your permission to use Bash" names no step (rule 262): with the call it stopped at, the alert says what a yes
 * is for. `open`: the calls that have no result yet; `what`: the call in a line, empty when it must not be shown.
 */
export function permissionSays(message: string, open: { name: string; what: string }[]): string {
  const m = PERMISSION_TO_USE.exec(message);
  if (!m) return message;
  const call = open.filter((x) => sameTool(x.name, m[1]));
  // two of a kind at once: which of them it is about isn't said, so neither is claimed
  const what = call.length === 1 ? call[0].what.replace(/\s+/g, " ").trim() : "";
  return what ? `${message.replace(/\.$/, "")}: ${what.length > 200 ? `${what.slice(0, 199)}…` : what}` : message;
}
