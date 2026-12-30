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
export function waitLasts(e: { ask?: unknown; windowOnly?: boolean }): number {
  return e.ask && !e.windowOnly ? 72 * 3600_000 : 6 * 3600_000;
}

export interface OwnerAsk {
  reason: AskReason;
  /** the sentence that asks, cleaned and clipped */
  text: string;
  /** one plain yes / no question, shown whole: "Yes" or "No" by itself is a full answer (rule 242) */
  yesNo?: true;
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
  const t = (plain(headed) || s).replace(/([:;])?\s*\n+\s*[-*•]\s+/g, (_, c?: string) => (c ? `${c} ` : " · ")).replace(/\s+/g, " ").trim();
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
  /\b(sign(?:ed|ing)?[- ]?in|log(?:ged|ging)?[- ]?in|re-?auth\w*|authenticat\w*|two-factor|2fa|mfa|verification code|one-time code|passkey|captcha|session (?:has )?expired|sign-in (?:has )?expired|login (?:has )?expired)\b/i;
const APPROVE = /\b(confirm|approve|approval|go[- ]ahead|ok to|okay to|your ok\b|your okay|permission to|sign[- ]off)\b/i;
const ACTION =
  /\b(?:please|you(?:'ll| will)? need to|can you|could you|once you(?:'ve| have)?|after you(?:'ve| have)?|when you(?:'ve| have)?)\s+(?:\w+\s+){0,2}?(run|click|open|paste|send|upload|install|restart|add|share|grant|enable|accept|check|press|choose|pick|select|enter|type|provide|set|turn on|turn off|connect|plug|allow|download|drag|copy|move|delete|create|scan|approve|sign|log)\b/i;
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

/**
 * Can this closing question be answered by "Yes" or "No" and nothing else? "Shall I commit and push it?" got a typed
 * yes 15 times out of 19 on Raider18, never a no (2026-12-27). Buttons only when a yes can mean ONE thing: the only
 * question at the end of the reply, no choice in it, shown whole, and nothing in it that can't be taken back, costs
 * money or goes to other people. Anything else keeps the reply box alone.
 */
function plainYesNo(question: string, pars: string[], shown: string, goOn = false): boolean {
  if (!shown.endsWith("?") || !(goOn || MAY_I.test(question)) || MORE_THAN_YES.test(question) || HEAVY.test(shown) || HEAVY.test(question)) return false;
  // another question near it ("1. … ? 2. … ?", "Two decisions: …?") would leave open which one was answered
  const near = pars.slice(-4).flatMap((p) => p.split("\n")).join(" ").replace(/["“][^"”]*["”]/g, "");
  return (near.match(/\?(?=\s|$|[)*])/g) ?? []).length === 1;
}

/**
 * What the reply asks of the owner, judged from its last paragraph (and the one before when the last is short), or
 * null when it doesn't ask anything that blocks the work. `goesOn`: the owner told this session to keep going by itself,
 * so "Do you want me to push it?" at its end isn't an offer after finished work, it is what it stopped for (rule 250).
 */
export function asksOwner(reply: string | null | undefined, goesOn = false): OwnerAsk | null {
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

  const signIn = sents.find((s) => SIGN_IN.test(s) && (TO_YOU.test(s) || /\bexpired\b/i.test(s) || /\bsign-in page\b/i.test(s)));
  if (signIn) return { reason: "sign-in", text: telling(signIn, pars) };

  // a real question at the very end (not an optional offer)
  const last = sents[sents.length - 1];
  const goOn = goesOn && ASKS_TO_GO_ON.test(last);
  if (/\?\s*$/.test(last) && (goOn || !OFFER.test(last)) && !/\balso\b/i.test(last)) {
    const text = telling(last, pars);
    return { reason: goOn || APPROVE.test(last) || /^(?:should|shall|can|may) i\b/i.test(last) ? "approve" : "question", text, ...(plainYesNo(last, pars, text, goOn) ? { yesNo: true as const } : {}) };
  }
  const approve = sents.find((s) => APPROVE.test(s) && (TO_YOU.test(s) || /^(?:confirm|approve|say yes|reply yes)\b/i.test(s)) && !OFFER.test(s));
  if (approve) return { reason: "approve", text: telling(approve, pars) };
  const action = sents.find((s) => ACTION.test(s) && !OFFER.test(s));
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
}

// "Want me to also…?", "If you want X, I can…", "I can also…", "Or ask the Hub to…", "Tell me the folder, or I'll…"
const SUGGEST =
  /^(?:or\s+)?(?:want\b|do you want me to|would you like me to|shall i|should i (?:also|next)|if you(?:'d)? (?:like|want)|if (?:that's|it's) useful|happy to|i can (?:also|next|then)|i could (?:also|next|then)|next,? i (?:can|could)|a (?:good|sensible|natural) next step|the next step (?:is|would be)|tell me (?:the|which|what|where)\b[^.?!]*,? or i(?:'ll| will)|say (?:the word|yes|go)|ask (?:the hub|me) to)\b/i;
// "I can start a Claude session…" inside "If you want the plan, I can start…"
const SUGGEST_ANYWHERE = /\b(?:i can|i could|i(?:'ll| will) happily)\s+(?:also\s+)?(\w[^.?!]*)/i;

/** the words a reply tells the owner to answer with, told as an order ("the cards say "No data"" isn't); a bare "yes" says nothing by itself */
const SAY_WORDS = /(?:^|[,;:–—]\s+|\b(?:just|please|or|then|you can|to)\s+)(?:say|reply|answer|type|send|tell me)(?: with| just)?:?\s+["“]([^"“”?]{4,120})["”]/i;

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
    // 'Say "push the release now" when you want this live': the words it names are the prompt (rule 251)
    const words = SAY_WORDS.exec(s)?.[1].replace(/[.!,]+$/, "").trim();
    if (words && words.split(/\s+/).length > 1) return { text: clip(s, 300), prompt: cap(words) };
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
export function answerOptions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== "string") continue;
    const s = x.replace(/\s+/g, " ").trim();
    if (!s || s.length > ANSWER_OPTION_CHARS || /[\u0000-\u001f\u007f]/.test(s)) continue;
    const k = s.toLowerCase();
    if (OWN_BUTTONS.has(k) || out.some((o) => o.toLowerCase() === k)) continue;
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
  return ask.yesNo ? [...YES_NO] : [];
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

/**
 * "Claude needs your permission to use Bash" names no step (rule 262): with the call it stopped at, the alert says what a yes
 * is for. `open`: the calls that have no result yet; `what`: the call in a line, empty when it must not be shown.
 */
export function permissionSays(message: string, open: { name: string; what: string }[]): string {
  const m = /permission to use (.+?)\.?$/i.exec(message);
  if (!m) return message;
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z]/g, "");
  const call = open.filter((x) => norm(x.name.split("__").pop() ?? "") === norm(m[1]));
  // two of a kind at once: which of them it is about isn't said, so neither is claimed
  const what = call.length === 1 ? call[0].what.replace(/\s+/g, " ").trim() : "";
  return what ? `${message.replace(/\.$/, "")}: ${what.length > 200 ? `${what.slice(0, 199)}…` : what}` : message;
}
