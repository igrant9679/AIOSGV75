/**
 * Autopilot (rule 155): keeps a coding session going on its own until its goal is met, by sending the nudges the
 * owner would ("What's next?", "Make it better", "Keep going", "fix the failing check") and collecting what needs
 * testing. Pure: what to do next from the run's state, the last turn and its checks. lib/autopilot.ts does it.
 *
 * Rule 276: a run can also go on UNTIL THE OWNER STOPS IT (`until`): no number of turns, no hours. When a step is done the
 * session chooses the next one itself; what only the owner can decide is kept for them while it goes on with something
 * else; a plan limit, a sign-in that ran out or trouble makes it rest and try again instead of ending.
 * Rule 278: such a run leaves part of the owner's plan to them (`until.keep`). Rule 279: every turn says what it got done.
 */

/** the last paragraph of every message from here starts with this: how our own messages are known again */
export const FOOT = "--- Autopilot (Daedalus)";

export const DONE_MARK = "AUTOPILOT: DONE";
export const TURNS_DEFAULT = 30;
export const TURNS_MAX = 90;
export const HOURS_DEFAULT = 4;
export const HOURS_MAX = 24;
/** checks failing this many turns in a row: stop, it is going round in circles */
export const CHECK_FAILS_MAX = 3;
/** turns that errored in a row (not a plan limit) */
export const ERRORS_MAX = 2;
/** after a turn ends, wait this long for its checks to start (they start just after the turn is settled) */
export const CHECK_GRACE_MS = 25_000;
/** a check that hasn't finished this long after the turn doesn't hold the run up */
export const CHECK_WAIT_MAX_MS = 20 * 60_000;
export const TESTS_MAX = 200;

export type RunState = "running" | "held" | "done" | "stopped" | "needs-you";
export type TestStatus = "open" | "passed" | "failed" | "needs-you";

export interface TestItem {
  id: string;
  text: string;
  turn: number;
  at: number;
  status: TestStatus;
  /** what the tester (or the owner) saw */
  note?: string;
  /** who set the status: "owner", "tester" */
  by?: string;
  /** a failure was passed to the session to fix */
  sentAt?: number;
  /** rule 308: put back on the list then, to be tried anew */
  since?: number;
  /** rule 326: its number for the session, which was asked once what became of it */
  no?: number;
}

export interface RunFacts {
  goal: string;
  done?: string;
  turns: number;
  maxTurns: number;
  maxHours: number;
  startedAt: number;
  checkFails: number;
  errors: number;
  /** rule 276: it goes on until the owner stops it; `live`: it may also put each step live; `keep`: the percent of the plan it leaves them (rule 278) */
  until?: { live: boolean; keep?: number };
  /** until: the owner said to use the rest too, till this moment (when that limit starts again) */
  free?: number;
  /** until: the owner's own words it starts with (their answer to what the session asked) */
  say?: string;
  /** until: turns in a row that did nothing, or in which it saw nothing left to do */
  idle?: number;
  /** until: why nothing is sent for now */
  rest?: PilotRest;
  /** until: the owner pressed Go on */
  go?: boolean;
  /** until: what is kept for the owner */
  forMe?: ForMe[];
  /** until: their answers that hold for every question like it (rule 325) */
  standing?: Standing[];
  /** until: what there is to try, and whether the tester does that by itself (rule 326) */
  tests?: TestItem[];
  tester?: boolean;
}

/** Rule 325: an answer of the owner's that holds for every question like it, until they take it back. */
export interface Standing {
  /** the question it was given to, and that one's number for the session */
  id: string;
  n: number;
  q: string;
  a: string;
  at: number;
  /** what the session did by it, in its own words */
  uses?: { at: number; turn: number; text: string }[];
}

/** Why a run that goes on until it is stopped isn't sending anything, and until when. `you`: only the owner can end it. */
export interface PilotRest {
  kind: "limit" | "sign-in" | "trouble" | "you" | "plan";
  why: string;
  at: number;
  until?: number;
  /** plan: the owner has seen it and lets it rest */
  fine?: boolean;
}

/** Something only the owner can answer, kept for them while the run goes on. */
export interface ForMe {
  id: string;
  text: string;
  turn: number;
  at: number;
  /** the words that answer it, when the session named them ('say "push the release now"') */
  say?: string[];
  /** its number for the session, which is shown the open ones with every message (rule 282) */
  n?: number;
  /** the session was asked once what it would choose (rule 306) */
  advised?: true;
  /** `settled`: the session said it is done or no longer needed */
  done?: {
    at: number;
    how: "answered" | "left" | "settled";
    text?: string;
    /** rule 307: when the session got that answer; an answer without it can still be taken back */
    got?: number;
    /** what came of it, in the session's own words, and how often it was asked for that */
    became?: string;
    told?: number;
  };
}

export interface LastTurn {
  status: "queued" | "sent" | "running" | "done" | "error" | "stopped";
  reply?: string;
  error?: string;
  finishedAt?: number;
}

export interface CheckFacts {
  /** a check for this folder started after the turn is still running */
  running: boolean;
  /** checks that started after the turn and failed */
  failed: { name: string; message: string }[];
  /** the folder has checks and this machine runs them after a turn by itself */
  expected: boolean;
  /** rule 308: what somebody tried and found not working, and the session hasn't been told */
  tried?: Tried[];
}
export type Tried = Pick<TestItem, "id" | "text" | "note">;
/** so many of them in one message; the rest go with the one after it */
export const TRIED_MAX = 8;

export type Decision =
  | { action: "wait"; why: string }
  | { action: "nudge"; prompt: string; why: string; checkFails: number; errors: number; idle?: number; /** the tried things this message names */ told?: string[]; /** the things to try it asks about, by the numbers it gives them (rule 326) */ looked?: { id: string; no: number }[] }
  | { action: "rest"; rest: PilotRest; checkFails: number; errors: number; idle: number }
  | { action: "stop"; state: Exclude<RunState, "running" | "held">; why: string; checkFails?: number };

const NUDGES = [
  "What's next? Do the most valuable thing still missing for the goal.",
  "How could this be improved? Pick the best improvement and make it.",
  "Make it better: look for bugs, rough edges and missing cases in what you built, and fix them.",
  "Keep going.",
  "Review what you've done so far against the goal as a careful reviewer would. Fix what you find.",
];

const clean = (s: string | undefined, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

const SAY_DONE = "Begin your reply with one line that says in plain words what this turn got done.";

/** The standing instructions every Autopilot message ends with. */
export function rulesFooter(f: Pick<RunFacts, "goal" | "done" | "turns" | "maxTurns">): string {
  return [
    `${FOOT}, turn ${f.turns + 1} of at most ${f.maxTurns} ---`,
    `Goal: ${clean(f.goal, 1500)}`,
    f.done?.trim() ? `Done means: ${clean(f.done, 800)}` : "",
    "Work on your own: nobody is watching each turn. Make reasonable choices yourself and note them. Only stop to ask me when you truly can't go on without me (a sign-in, a payment, a secret, or a decision only I can make), and then say exactly what you need.",
    "Commit your work to the current branch as you go with clear messages. Don't push, deploy, publish or merge.",
    SAY_DONE,
    "End your reply with a line `TESTS:` followed by the new things a person or a tester should check because of this turn, one per line starting with `- ` (or `TESTS: none`).",
    `When the goal is fully met and checked, end with the line ${DONE_MARK}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function firstPrompt(f: Pick<RunFacts, "goal" | "done" | "maxTurns">): string {
  return `${f.goal.trim().slice(0, 4000)}\n\nWork towards this over several turns: plan briefly, then start on the most important part.\n\n${rulesFooter({ ...f, turns: 0 })}`;
}

/** The goal is met: the reply says so on a line of its own (not just quoting the instruction). */
export function saysDone(reply: string | undefined): boolean {
  if (!reply) return false;
  return reply
    .split(/\r?\n/)
    .slice(-8)
    .some((l) => /^\W*AUTOPILOT:\s*DONE\W*$/i.test(l.trim()));
}

/** The turn failed because the plan hit its limit (stop: the next nudge would fail too). */
export const limitHit = (error: string | undefined): boolean => /usage limit|rate.?limit|limit reached|hit (?:your|its|the) limit|quota|resets? (?:at|in)|out of (?:credits|extra usage)|5-hour limit|weekly limit/i.test(error ?? "");

/**
 * The new things to test a reply lists after `TESTS:` (also "Tests to run:", "To test:", "Things to test:").
 * Bullets or numbers, until a blank line, the done mark or another heading. "none" lists nothing.
 */
export const harvestTests = (reply: string | undefined): string[] => harvest(reply, TESTS_HEAD);
const TESTS_HEAD = /^\s*(?:#+\s*)?(?:\*\*)?(?:tests to run|things to test|what to test|to check by hand|to test|tests)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/i;
const FOR_ME_HEAD = /^\s*(?:#+\s*)?(?:\*\*)?for (?:me|you)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/i;
/** What a reply keeps for the owner under `FOR ME:` (a session writing to them may say "FOR YOU:"). */
export const harvestForMe = (reply: string | undefined): string[] => harvest(reply, FOR_ME_HEAD, FOR_ME_MAX);

/** "Nothing new.", "None for now.", "n/a", "-": the list is empty, said in words. "Nothing works on a phone" is an item. */
const EMPTY_LIST = /^(?:none\b.*|n\/a|no|(?:there(?:'s| is) )?nothing(?: (?:new|more|else|yet|needed|to (?:add|report|do|test|check)))?(?: (?:for|from) (?:you|me|now|this turn))*(?: (?:now|right now|at the moment|this turn|today|so far))?)[\s.!]*$/i;

/** an item an older version took from such a line */
export const saysNothing = (t: string): boolean => EMPTY_LIST.test(t.trim());

/** as long as the list keeps it (`mergeForMe`); a longer one ends where a word does, and says so */
const ITEM_MAX = 600;
const fit = (t: string, max = ITEM_MAX): string => (t.length <= max ? t : `${t.slice(0, max - 1).replace(/\s+\S{0,40}$/, "").replace(/[\s,;:(–—-]+$/, "")}…`);
/** Rule 388: what a long question ends with (what the session would choose, the answers it wrote out) makes its buttons and stays; the middle gives way. */
function fitAsk(t: string): string {
  if (t.length <= ITEM_MAX) return t;
  const offered = OFFERED.exec(t)?.[0] ?? "";
  const body = offered ? t.slice(0, -offered.length) : t;
  const at = [...body.matchAll(WOULD)].at(-1)?.index ?? (body.endsWith("?") ? body.length - 1 : body.length);
  const end = body.slice(at) + offered;
  return end.length > ITEM_MAX / 2 ? fit(t) : fit(body.slice(0, at), ITEM_MAX - end.length) + end;
}

// ─── what the session itself would choose (rule 306) ───

/** the answers a question wrote out at its end; by when it has to be answered may stand behind them */
const OFFERED = /\s*\[[^\[\]\n|]*(?:\|[^\[\]\n|]*)+\][.!]?(?:\s+(?:please\s+)?(?:answer|decide|reply|respond|confirm|say|let me know)\b(?:(?!\bI(?:['’]d| would)\b)[^?\n\[\]]){0,80})?\s*$/i;
/** "She wrote: “I'd recommend it.”" is somebody else's word */
const QUOTED = /“[^”]*(?:”|$)|"[^"\n]*"/g;
/** "I'd say yes: …", "I would go with the red one, because …", as a sentence of its own */
const WOULD = /(?:^|[.?!…)\]”"]\s+|\s[–—-]\s+|\s\()I(?:['’]d| would)\s+(?:say|choose|pick|suggest|advise|recommend|go (?:for|with))\b\s*[:,]?\s+/gi;
/** …or in any other words: "I'd take those three: they cover both.", "I'd start a new one." Its verb is part of it. Not what it needs, hopes or would do next. */
const OTHER = /(?:^|[.?!…)\]”"]\s+|\s[–—-]\s+|\s\()I(?:['’]d| would)\s+(?!(?:need|like|love|have|be|then|also|only|never|still|even|already|want|expect|guess|think|hope|get|lose|know|ask|tell|send|write|email|call|say|choose|pick|suggest|advise|recommend)\b)(?=[a-z])/gi;
/** it gives its reason, as it was asked to: a colon or a "because" in that sentence */
const REASON = /^[^.?!\n]{2,120}?(?::\s|,?\s+(?:because|since)\s)/i;
const ADVICE_MAX = 260;
/** …or that it has none, which says nothing to the owner */
const NO_VIEW = /(?<=[.?!…)\]])\s+(?:I have )?no (?:strong |clear )?view\b[^?\n]{0,160}$/i;

/** A kept question and, apart from it, what the session would choose: the last thing it says, never a question itself. */
export function adviceIn(text: string): { text: string; advice?: string } {
  const offered = OFFERED.exec(text)?.[0] ?? "";
  const body = offered ? text.slice(0, -offered.length) : text;
  const quotes = [...body.matchAll(QUOTED)].map((q) => [q.index, q.index + q[0].length]);
  const own = (x: RegExpMatchArray) => { const i = x.index! + x[0].search(/I(?:['’]d| would)/i); return !quotes.some(([a, b]) => i > a && i < b); };
  // right behind the answers it wrote out stands what it would do; anywhere else only with a reason is it sure to be that
  const m = [...body.matchAll(WOULD)].filter(own).at(-1) ?? [...body.matchAll(OTHER)].filter((x) => own(x) && (/\|[^\[\]\n|]*\][.!]?\s*$/.test(body.slice(0, x.index! + 1)) || REASON.test(body.slice(x.index! + x[0].length)))).at(-1);
  if (!m) return { text: body.replace(NO_VIEW, "") + offered };
  const said = body.slice(m.index + m[0].length).trim();
  const lead = m[0].slice(0, m[0].search(/I(?:['’]d| would)/i));
  const says = (lead.trimEnd().endsWith("(") ? said.replace(/\)\s*[.!]?$/, "") : said).trim();
  // what stands before it: with the mark that ended it, without the dash or bracket that led to the advice
  const before = (body.slice(0, m.index) + lead.replace(/[\s(–—-]+$/, "")).trim();
  if (!before || !says || says.length > ADVICE_MAX || says.includes("?")) return { text };
  const advice = says[0].toUpperCase() + says.slice(1);
  return { text: `${before}${offered}`, advice: /[.!…]$/.test(advice) ? advice : `${advice}.` };
}

/** The question with this advice at its end, in place of what it said before. */
export function withAdvice(text: string, advice: string): string {
  const plain = adviceIn(text).text;
  const offered = OFFERED.exec(plain)?.[0] ?? "";
  const body = (offered ? plain.slice(0, -offered.length) : plain).trimEnd();
  const line = body + (/[.?!…)]$/.test(body) ? "" : ".");
  const said = clean(advice, ADVICE_MAX);
  const own = adviceIn(`${line} ${said}`).advice ?? adviceIn(`${line} I'd say ${said}`).advice;
  return own ? `${line} I'd say ${own[0].toLowerCase()}${own.slice(1)}${offered}` : text;
}

/** "Yes, but only after Monday", "Yes and no": one tap wouldn't say that */
const ON_TERMS = /^[\s,–—-]*(?:but|if|unless|only|once|when|until|till|after|provided|as long as|and no\b|and not\b|or)\b/i;
/** "Leave it off, because …" beside "It’s done" and "No": the thing to do isn't done */
const LEAVE_IT = /^(?:leave|keep) (?:it|them|that|this|things) (?:off|on|out|alone|as (?:it is|they are))(?=$|\s*[.,:;!…–—(-]|\s+(?:because|since|as|so)\b)/;
/** Which of its answers the advice names: "Yes, because …" is Yes, "The red one: …" is "the red one". Nothing sure, no button. */
export function adviceButton(advice: string | undefined, say: string[], /** the question asks whether to do something */ toDo = true): string | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[“”"'‘’*]+/g, "").replace(/^the\s+/, "").trim();
  const a = norm(advice ?? "");
  if (!a) return undefined;
  const left = say.length === 2 && /^it.?s done$/i.test(say[0]) && say[1] === "No" ? LEAVE_IT.exec(a) : null;
  if (left && !ON_TERMS.test(a.slice(left[0].length))) return "No";
  // "I'd do it: …" under a plain question is its yes (rule 368); under "Is it paid already?" it isn't
  if (toDo && say.length === 2 && say[0] === "Yes" && say[1] === "No" && /^do (?:it|that|this)(?=$|\s*[.:;!–—(]|\s+(?:because|since)\b)/.test(a)) return "Yes";
  return [...say].sort((x, y) => y.length - x.length).find((w) => {
    const o = norm(w);
    const then = a.slice(o.length);
    return Boolean(o) && a.startsWith(o) && !ON_TERMS.test(then) && /^(?:$|\s*[.,:;!…–—(-]|\s+(?:because|since|as|so|for|to)\b)/.test(then);
  });
}

/** "ADVICE 3: I'd say yes, because …": about something the owner has already, by its number, on a line of its own */
const ADVICE_LINE = /^[\s>*_-]*ADVICE\s*(?:no\.?|#)?\s*(\d{1,3})[\s*_]*[:.][\s*_]*(\S.*)$/i;
export function adviceLines(reply: string | undefined): { n: number; text: string }[] {
  return String(reply ?? "").split(/\r?\n/).flatMap((l) => {
    const m = ADVICE_LINE.exec(l);
    const text = m ? clean(m[2].replace(/[`*]+/g, ""), ADVICE_MAX) : "";
    return text.length >= 2 && !text.includes("?") ? [{ n: Number(m![1]), text }] : [];
  });
}
/** …put where it belongs. */
export function adviseForMe(list: ForMe[], lines: { n: number; text: string }[]): ForMe[] {
  return lines.length ? list.map((x) => { const a = x.done || !x.n ? undefined : lines.filter((l) => l.n === x.n).at(-1); return a ? { ...x, text: withAdvice(x.text, a.text) } : x; }) : list;
}

/** Rule 307: "OUTCOME 3: renamed it; the old address leads there.": what came of an answer, by the question's number */
const OUTCOME_LINE = /^[\s>*_-]*OUTCOME\s*(?:no\.?|#)?\s*(\d{1,3})[\s*_]*[:.][\s*_]*(\S.*)$/i;
export function outcomeLines(reply: string | undefined): { n: number; text: string }[] {
  return String(reply ?? "").split(/\r?\n/).flatMap((l) => {
    const m = OUTCOME_LINE.exec(l);
    const text = m ? clean(m[2].replace(/[`*]+/g, ""), ITEM_MAX) : "";
    return text.length >= 2 && !/^…/.test(text) ? [{ n: Number(m![1]), text: text[0].toUpperCase() + text.slice(1) }] : [];
  });
}
/** …put with the answer it is about; the newest word counts. */
export function becameForMe(list: ForMe[], lines: { n: number; text: string }[]): ForMe[] {
  return lines.length ? list.map((x) => { const o = x.done?.how === "answered" && x.n ? lines.filter((l) => l.n === x.n).at(-1) : undefined; return o ? { ...x, done: { ...x.done!, became: o.text } } : x; }) : list;
}
/** how often a session is asked what came of one answer */
const OUTCOME_ASKS = 3;
const owedOutcome = (x: ForMe): boolean => x.done?.how === "answered" && Boolean(x.n && x.done.text) && !x.done!.became && (x.done!.told ?? 0) < OUTCOME_ASKS;
const OUTCOMES_AT_ONCE = 12;
const askNow = (list: ForMe[] | undefined): ForMe[] => (list ?? []).filter(owedOutcome).slice(-OUTCOMES_AT_ONCE);
function whatCame(list: ForMe[] | undefined): string {
  const owed = askNow(list);
  if (!owed.length) return "";
  return [
    "You have my answer to these. When you have acted on one, or can't, say in a few words what came of it, each on a line of its own with its number:",
    ...owed.map((x) => `${x.n}. ${fit(clean(adviceIn(x.text).text, ITEM_MAX), 200)}`),
    `Like \`OUTCOME ${owed[0].n}: …\`, once for each, only when it is so.`,
  ].join("\n");
}

/** a line that is meant for Daedalus, not an item and not its words to the owner */
const isMark = (l: string): boolean => [SETTLED, ADVICE_LINE, OUTCOME_LINE, STANDING_LINE, TRIED_LINE, OVER_LINE, PERSON_LINE].some((re) => re.test(l));

function harvest(reply: string | undefined, start: RegExp, most = 15): string[] {
  if (!reply) return [];
  const lines = reply.split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const head = start.exec(lines[i]);
    if (!head) continue;
    const rest = head[1].replace(/\*+$/, "").trim();
    if (EMPTY_LIST.test(rest)) continue;
    if (rest && !/^[-*•]/.test(rest)) out.push(rest);
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j].trim();
      if (!l) {
        if (out.length && j + 1 < lines.length && /^\s*(?:[-*•]|\d+[.)])\s+/.test(lines[j + 1])) continue;
        break;
      }
      if (/^\W*AUTOPILOT:\s*DONE/i.test(l)) break;
      const item = /^(?:[-*•]|\d+[.)])\s+(?:\[[ x]\]\s*)?(.+)$/i.exec(l);
      if (!item) break;
      if (!isMark(l)) out.push(item[1]);
    }
  }
  const seen = new Set<string>();
  return out
    .map((t) => t.replace(/`/g, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim())
    .map(fitAsk)
    .filter((t) => t.length >= 4 && !EMPTY_LIST.test(t))
    .filter((t) => {
      const k = testKey(t);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, most);
}

/** The list of tests as Autopilot asks for it: "TESTS:" alone with its list below, or "TESTS: none". "Tests: 212 pass" is a sentence. */
const TESTS_LIST = /^\s*(?:#+\s*)?(?:\*\*)?TESTS(?:\*\*)?\s*:\s*(?:\*\*)?\s*(?:none\b.*)?$/;
/** Did it end in the form it was asked for? Then what it needs from the owner stands under FOR ME:, and nothing there means nothing. */
export const inTheForm = (reply: string | undefined): boolean => String(reply ?? "").split(/\r?\n/).some((l) => TESTS_LIST.test(l) || FOR_ME_HEAD.test(l));

/** A reply without the lists it was asked to end with: what is left is what it says to the owner. */
export function withoutLists(reply: string | undefined): string {
  const out: string[] = [];
  let inside = false;
  for (const l of String(reply ?? "").split(/\r?\n/)) {
    if (TESTS_HEAD.test(l) || FOR_ME_HEAD.test(l)) {
      inside = true;
      continue;
    }
    if (/^\W*AUTOPILOT:\s*\w+\W*$/i.test(l.trim()) || isMark(l)) continue;
    if (inside && (!l.trim() || /^\s*(?:[-*•]|\d+[.)])\s+/.test(l) || /^\s{2,}\S/.test(l))) continue;
    inside = false;
    out.push(l);
  }
  return out.join("\n").trim();
}

export const testKey = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** New items added to the list (the same words are not added twice). One that didn't work, was told and is named again was put right: it is to be tried anew. */
export function mergeTests(list: TestItem[], found: string[], turn: number, now: number, idOf: (i: number) => string): TestItem[] {
  const have = new Set(list.map((t) => testKey(t.text)));
  const named = new Set(found.map((t) => testKey(needsIn(t).text)));
  list = list.map((t) => (t.status === "failed" && t.sentAt && named.has(testKey(t.text)) ? { ...t, status: "open", since: now, sentAt: undefined, turn } : t));
  const add: TestItem[] = [];
  found.forEach((line, i) => {
    const { text, needs } = needsIn(line);
    const k = testKey(text);
    const mine = needs ? { status: "needs-you" as const, note: needs, by: BY_SESSION } : { status: "open" as const };
    if (have.has(k)) {
      // named again, now with what only a person has for it
      if (needs) list = list.map((t) => (t.status === "open" && testKey(t.text) === k ? { ...t, ...mine } : t));
      return;
    }
    have.add(k);
    add.push({ id: idOf(i), text, turn, at: now, ...mine });
  });
  return fitTests([...list, ...add]);
}
/** Too long? What was tried and works goes first, then the oldest: the newest 200 used to push out what nobody had tried (rule 326). */
function fitTests(list: TestItem[]): TestItem[] {
  let over = list.length - TESTS_MAX;
  if (over <= 0) return list;
  const rest = list.filter((t) => t.status !== "passed" || over-- <= 0);
  return rest.slice(-TESTS_MAX);
}

/** Rule 326: "Open the camera on it [needs a real phone]": the thing to try, and what only a person has for it */
const NEEDS = /\s*\[\s*needs?\s+([^[\]\n]{2,80})\]\s*[.!]?\s*$/i;
export function needsIn(text: string): { text: string; needs?: string } {
  const m = NEEDS.exec(text);
  const plain = m ? text.slice(0, m.index).trim() : "";
  return m && plain.length >= 4 ? { text: plain, needs: m[1].trim().replace(/[.!]+$/, "") } : { text };
}

const TRIED_LINE = /^[\s>*_-]*TRIED:(.*)$/i;
const OVER_LINE = /^[\s>*_-]*OVER:(.*)$/i;
const PERSON_LINE = /^[\s>*_-]*PERSON\s*(?:no\.?|#|T)?\s*(\d{1,3})[\s*_]*[:.][\s*_]*(\S.*)$/i;
/** What the session says became of the things to try it was asked about: it saw them work, they are out of date, or only a person can. */
export function triedLines(reply: string | undefined): { tried: number[]; over: number[]; person: { no: number; needs: string }[] } {
  const person = String(reply ?? "").split(/\r?\n/).flatMap((l) => {
    const m = PERSON_LINE.exec(l);
    const needs = m ? clean(m[2].replace(/[`*[\]]+/g, "").replace(/^(?:it )?needs?\s+/i, ""), 120).replace(/[.!]+$/, "") : "";
    return needs.length >= 2 ? [{ no: Number(m![1]), needs }] : [];
  });
  return { tried: numbersOn(reply, TRIED_LINE, true), over: numbersOn(reply, OVER_LINE, true), person };
}
/** …put on the list. Only what it was asked about, and only what nobody has settled since. */
export function sortTests(list: TestItem[], x: ReturnType<typeof triedLines>, now: number): TestItem[] {
  if (!x.tried.length && !x.over.length && !x.person.length) return list;
  const mine = (t: TestItem, nos: number[]) => t.no !== undefined && t.status === "open" && nos.includes(t.no);
  return list.flatMap((t): TestItem[] => {
    const p = t.no === undefined || t.status !== "open" ? undefined : x.person.find((l) => l.no === t.no);
    if (p) return [{ ...t, status: "needs-you", note: p.needs, by: BY_SESSION }];
    if (mine(t, x.tried)) return [{ ...t, status: "passed", by: BY_SESSION, since: now }];
    return mine(t, x.over) ? [] : [t];
  });
}
export const BY_SESSION = "session";

/** so many at once, and only when the list is longer than anybody walks through */
const LOOK_THROUGH = 25;
const LOOK_FROM = 8;
/** The things to try from earlier turns the session is asked about once, the newest first, with the numbers it knows them by. */
export function toLookThrough(list: TestItem[] | undefined, turns: number): { id: string; no: number; text: string }[] {
  const due = (list ?? []).filter((t) => t.status === "open" && t.no === undefined && t.turn < turns);
  if (due.length < LOOK_FROM) return [];
  const from = Math.max(0, ...list!.map((t) => t.no ?? 0));
  return due.slice(-LOOK_THROUGH).reverse().map((t, i) => ({ id: t.id, no: from + i + 1, text: t.text }));
}
function lookText(due: ReturnType<typeof toLookThrough>): string {
  if (!due.length) return "";
  return [
    "Nobody has tried these yet, from your earlier lists. Before anything new, go through them once:",
    ...due.map((t) => `T${t.no}. ${clean(t.text, 220)}`),
    `Then say it with their numbers, each kind on a line of its own: \`TRIED: T${due[0].no}\` for what you have seen work since it was built, or try now and see work (having read the code isn't that); \`OVER: T…\` for what is gone or works in another way by now; \`PERSON T…: a real phone\` for what only a person can do, with what it takes. What doesn't work, put right. Leave out the others.`,
  ].join("\n");
}

/** The nudge after a good turn: the session's own offer when it made one, else the next of the owner's usual ones. */
export function nudgeText(turns: number, suggest?: { prompt: string } | null): string {
  if (suggest?.prompt) return `Yes: ${suggest.prompt.replace(/[.?!]*$/, "")}. Then carry on towards the goal.`;
  return NUDGES[turns % NUDGES.length];
}

export function fixText(failed: CheckFacts["failed"]): string {
  const lines = failed.slice(0, 4).map((f) => `- ${f.message.replace(/after this session's last turn/, "after your last turn")}`);
  return `The project's checks failed after your last turn:\n${lines.join("\n")}\n\nFind the cause and fix it before anything else. The checks run again by themselves when you are done.`;
}

/** Rule 308: what was tried and doesn't work, for whatever message goes next. It says nothing about the project's own checks: those may be fine. */
export function triedText(tried: Tried[] | undefined): string {
  if (!tried?.length) return "";
  const n = tried.length;
  return `${n === 1 ? "This was tried and doesn't work" : "These were tried and don't work"}:\n${tried.map((t) => `- "${clean(t.text, 300)}"${t.note ? `: ${clean(t.note, 500)}` : ""}`).join("\n")}\n\nFind the cause and put ${n === 1 ? "it" : "them"} right before anything new. What you have put right goes under TESTS: again, in the same words, so that it is tried once more.`;
}

/**
 * What to do now. `asked`: the last reply leaves the owner something only they can do (needsYouRules.asksOwner);
 * `suggest`: the reply offered a next step (suggestsNext). `paused`: the fleet is paused.
 */
export function decide(f: RunFacts, last: LastTurn | null, checks: CheckFacts, now: number, extra: TurnFacts = {}): Decision {
  if (f.until) return decideUntil(f, last, checks, now, extra);
  const tried = (checks.tried ?? []).slice(0, TRIED_MAX);
  const told = tried.length ? { told: tried.map((t) => t.id) } : {};
  const say = (...parts: string[]) => [...parts, triedText(tried), rulesFooter(f)].filter(Boolean).join("\n\n");
  if (extra.owner?.stop) return { action: "stop", state: "stopped", why: extra.owner.stop };
  if (extra.paused) return { action: "wait", why: "The fleet is paused." };
  if (!last) return { action: "nudge", prompt: firstPrompt(f), why: "first turn", checkFails: 0, errors: 0 };
  if (last.status === "queued" || last.status === "sent" || last.status === "running") return { action: "wait", why: last.status === "running" ? "The session is working." : "Waiting for the session to be free." };
  const finished = last.finishedAt ?? now;
  if (last.status === "error" || last.status === "stopped") {
    if (last.status === "stopped") return { action: "stop", state: "stopped", why: "Its turn was stopped." };
    if (limitHit(last.error)) return { action: "stop", state: "stopped", why: `The plan hit its limit: ${clean(last.error, 200)}` };
    const errors = f.errors + 1;
    if (errors >= ERRORS_MAX) return { action: "stop", state: "stopped", why: `Its turns failed ${errors} times in a row: ${clean(last.error, 200)}` };
    return { action: "nudge", prompt: say(nudgeText(f.turns)), why: "the last turn failed; trying once more", checkFails: f.checkFails, errors, ...told };
  }
  // done: give its checks time to start and finish
  if (checks.expected && !checks.running && !checks.failed.length && now - finished < CHECK_GRACE_MS) return { action: "wait", why: "Waiting for the checks to start." };
  if (checks.running && now - finished < CHECK_WAIT_MAX_MS) return { action: "wait", why: "The checks are running." };
  if (checks.failed.length) {
    const checkFails = f.checkFails + 1;
    if (checkFails >= CHECK_FAILS_MAX) return { action: "stop", state: "needs-you", why: `The checks failed after ${checkFails} turns in a row: ${clean(checks.failed[0].message, 240)}`, checkFails };
    if (overCap(f, now)) return { action: "stop", state: "needs-you", why: `${capText(f, now)} The checks are failing: ${clean(checks.failed[0].message, 200)}`, checkFails };
    return { action: "nudge", prompt: say(fixText(checks.failed)), why: "checks failed", checkFails, errors: 0, ...told };
  }
  if (tried.length) {
    if (overCap(f, now)) return { action: "stop", state: "needs-you", why: `${capText(f, now)} Tried and not working: ${clean(tried[0].text, 200)}` };
    return { action: "nudge", prompt: say(), why: "something it built doesn't work", checkFails: 0, errors: 0, ...told };
  }
  if (saysDone(last.reply)) return { action: "stop", state: "done", why: "The session says the goal is met." };
  if (extra.asked) return { action: "stop", state: "needs-you", why: clean(extra.asked, 300) };
  if (overCap(f, now)) return { action: "stop", state: "stopped", why: capText(f, now) };
  return { action: "nudge", prompt: `${nudgeText(f.turns, extra.suggest)}\n\n${rulesFooter(f)}`, why: extra.suggest?.prompt ? "its own suggestion" : "keep going", checkFails: 0, errors: 0 };
}

/** What is known about the last turn and the session, besides its reply. */
export interface TurnFacts {
  paused?: boolean;
  /** the reply leaves the owner something: its words */
  asked?: string | null;
  /** …and it is something the session can very well settle itself (until) */
  own?: boolean;
  suggest?: { prompt: string } | null;
  /** the owner's own hand in the session since it was put on Autopilot */
  owner?: { stop?: string; /** they wrote there, in its window (`here`) or from elsewhere */ wroteAt?: number; here?: boolean };
  /** the session is at work on what the owner wrote */
  busy?: boolean;
  /** this machine's sign-in for the tool ran out: what to say */
  signedOut?: string | null;
  /** when the plan's limit resets */
  resetsAt?: number;
  /** did the last turn do anything at all (undefined = not known) */
  worked?: boolean;
  /** the owner's answers to what was kept for them, not yet passed on */
  answers?: { q: string; a: string; say?: boolean; was?: string; /** it holds for every question like it (rule 325), or no longer does */ all?: true; ended?: true }[];
  /** what the owner says reaches this session only when its turn is over (rule 373) */
  late?: boolean;
  /** the limit of the plan that has passed what is this run's to use (lib/planUseRules.ts pastShare); null: there is room; undefined: not known */
  spent?: { used: number; words: string; resetsAt?: number } | null;
}

// ─── until the owner stops it (rule 276) ───

export const WAIT_MARK = "AUTOPILOT: WAITING";
/** the owner wrote in the session's own window this recently: they are in it themselves */
export const HERE_MS = 10 * 60_000;
/** turns in a row without anything done or left to do: it asks instead of going round */
export const IDLE_MAX = 3;
/** checks failing this many turns in a row, although it was told to step back at CHECK_FAILS_MAX */
export const CHECKS_GIVE_UP = 6;
/** how long it rests after its 1st, 2nd, 3rd… turn in a row that ended in an error; then it asks */
export const TROUBLE_REST_MS = [0, 5 * 60_000, 15 * 60_000, 60 * 60_000];
/** a plan limit without a time: look again after this */
export const LIMIT_REST_MS = 30 * 60_000;
/** a plan whose limit has no time: look again after this */
export const PLAN_REST_MS = 60 * 60_000;
/** so many are kept: at 12 the oldest one fell off the list without a word (rule 325) */
export const FOR_ME_MAX = 40;
/** from here on the session is asked to put them together */
const FOR_ME_MANY = 12;
/** what the owner said to leave isn't kept for them again this soon */
const LEFT_MS = 12 * 3_600_000;
/** rule 307: what they answered can be looked up, and changed, this long */
const ANSWERED_MS = 3 * 86_400_000;

const PAUSED = "The fleet is paused.";
/** the turn was cut off from outside: nothing is wrong with the work */
const CUT = /^Stopped after \d+ minutes|\brestarted while it ran\b/i;

const NEXT = [
  "What's next? Finish what is left of what we agreed on. If nothing is, choose the improvement that is worth most and make it.",
  "How could this be better for the people who use it? Choose the best improvement and make it.",
  "Look for bugs, rough edges and missing cases in what you built lately, and fix them.",
  "What's the next enhancement? Choose it yourself and build it.",
  "Read what you've done so far as a careful reviewer would. Fix what you find, then take the next step.",
];
/** "SETTLED: 2, 5": the numbers of what the owner no longer has to answer, on a line of its own */
const SETTLED = /^[\s>*_-]*SETTLED:(.*)$/i;
export const settledNumbers = (reply: string | undefined): number[] => numbersOn(reply, SETTLED);
/** "T3–T6" written out, where a row of them is likely */
const spread = (s: string): string => s.replace(/\bT?(\d{1,3})\s*[-–]\s*T?(\d{1,3})\b/gi, (m, a, b) => (Number(b) > Number(a) && b - a < 200 ? Array.from({ length: b - a + 1 }, (_, i) => Number(a) + i).join(", ") : m));
function numbersOn(reply: string | undefined, line: RegExp, rows = false): number[] {
  const out = new Set<number>();
  for (const l of String(reply ?? "").split(/\r?\n/)) {
    const raw = (line.exec(l)?.[1] ?? "").slice(0, 600);
    const said = rows ? spread(raw) : raw.slice(0, 300);
    // numbers and what stands between them, nothing else: "SETTLED: 2, but not yet 5" says something this doesn't understand
    if (/^\d*$/.test(said.replace(/no\.?(?=\s*\d)|and|t(?=\d)|[#,&.*_\s]/gi, ""))) for (const d of said.match(/\d+/g) ?? []) if (d.length <= 3) out.add(Number(d));
  }
  return [...out];
}

/** Rule 325: "STANDING 7: pressed …": what the session did because the owner said it of another question like it */
const STANDING_LINE = /^[\s>*_-]*STANDING\s*(?:no\.?|#)?\s*(\d{1,3})[\s*_]*[:.][\s*_]*(\S.*)$/i;
export function standingLines(reply: string | undefined): { n: number; text: string }[] {
  return String(reply ?? "").split(/\r?\n/).flatMap((l) => {
    const m = STANDING_LINE.exec(l);
    const text = m ? clean(m[2].replace(/[`*]+/g, ""), ITEM_MAX) : "";
    return text.length >= 2 && !/^…/.test(text) ? [{ n: Number(m![1]), text: text[0].toUpperCase() + text.slice(1) }] : [];
  });
}
/** …put with the answer it goes by. The same words twice in one turn (said on the way, and again at its end) are one. */
export function usedStanding(list: Standing[] | undefined, lines: { n: number; text: string }[], turn: number, now: number): Standing[] | undefined {
  if (!list?.length || !lines.length) return list;
  return list.map((s) => {
    const uses = [...(s.uses ?? [])];
    for (const l of lines) if (l.n === s.n && !uses.some((u) => u.turn === turn && testKey(u.text) === testKey(l.text))) uses.push({ at: now, turn, text: l.text });
    return uses.length === (s.uses?.length ?? 0) ? s : { ...s, uses: uses.slice(-USES_KEEP) };
  });
}
const USES_KEEP = 20;
export const STANDING_MAX = 20;
/** With this answer; one given to the same question before makes way for it. */
export const withStanding = (list: Standing[] | undefined, x: Standing): Standing[] => [...(list ?? []).filter((s) => s.id !== x.id && !sameNeed(s.q, x.q)), x];

/** What every message says about them: a session that has lost the thread of its own conversation still has the owner's word. */
export function standingText(list: Standing[] | undefined): string {
  if (!list?.length) return "";
  return [
    "My standing answers. Each holds for every question like it, until I take it back:",
    ...list.map((s) => `${s.n}. ${clean(s.q, 300)} I said: ${clean(s.a, 300)}`),
    `When a question like one of these comes up, it isn't one for my list: do as I said, also where I wrote “Never without me”, and tell me each time on a line of its own with its number, like \`STANDING ${list[0].n}: what you did\`. Like it is the same kind of step, no bigger and no dearer than that one, that reaches nobody and loses nothing that one wouldn't. In doubt it isn't like it: ask me. If something on my list already is like one of them, do that too and take it off with SETTLED.`,
  ].join("\n");
}

/** The open lines as the session is shown them, so it doesn't ask the same again in other words, and takes back what is over. */
function stillMine(list: ForMe[] | undefined): string {
  const open = (list ?? []).filter((x) => !x.done && x.n);
  if (!open.length) return "";
  const bare = open.filter((x) => !x.advised && x.text.includes("?") && !adviceIn(x.text).advice).map((x) => x.n!);
  return [
    "On my list from you already (I answer when I can). Don't write these under FOR ME: again:",
    ...open.map((x) => `${x.n}. ${fit(clean(adviceIn(x.text).text, ITEM_MAX), 300)}`),
    `If I have done one of them, or you no longer need it, say so with its number on a line of its own, like \`SETTLED: ${open[0].n}\`. Only when you have seen that it is so.`,
    open.length >= FOR_ME_MANY ? "That is a lot for one person. Look once whether some of them are one question, or have an answer you can find yourself, and add only what matters more than these." : "",
    bare.length ? `You didn't say what you would choose for ${bare.join(", ")}. Where you have a view, add it now, each on a line of its own with its number, like \`ADVICE ${bare[0]}: I'd say yes, because …\`. Leave out the ones you have none on.` : "",
  ].filter(Boolean).join("\n");
}
/** …and was asked what came of an answer: a few times, then no more (rule 307). */
export const askedForOutcome = (list: ForMe[]): ForMe[] => ((now) => list.map((x) => (now.has(x) ? { ...x, done: { ...x.done!, told: (x.done!.told ?? 0) + 1 } } : x)))(new Set(askNow(list)));
/** The session is shown the list with this message: what it would choose is asked for once. */
export const askedForAdvice = (list: ForMe[]): ForMe[] => askedForOutcome(list).map((x) => (x.done || x.advised ? x : { ...x, advised: true as const }));

const LOOK_AGAIN = "Good. Now look at the whole again as the people who use it would: what is slow, unclear, missing or easy to get wrong? Choose what is worth most and do it. If there really is nothing, say so again.";
const DECIDE = "I'm not here to answer that. If it has a sensible answer, choose it yourself, as I would, note it, and go on. If only I can decide it, put it under FOR ME: and go on with something that doesn't need it.";
const SET_ASIDE = "I have that on my list and answer when I can. Go on with something that doesn't need it.";

/**
 * Rule 326: what is left to try, not all that was built: two sessions had listed 200 things each and nobody had tried one. What
 * only a person can do says what it takes, and stands first on the owner's list.
 */
const PERSON_TOO = "What only a person can do gets what it takes at its end: “… [needs a real phone]”.";
const TESTS_LEFT = `Before you end the turn, try what you built yourself, the way the people who use it would, as far as you can. End your reply with a line \`TESTS:\` and under it only what you couldn't try, one per line starting with \`- \`, the most important first, three at most. ${PERSON_TOO} Nothing left to try: \`TESTS: none\`.`;
const TESTS_FOR_TESTER = `End your reply with a line \`TESTS:\` and under it what a tester should try in a browser because of this turn, one per line starting with \`- \`, the most important first, five at most (or \`TESTS: none\`). ${PERSON_TOO}`;

const WHILE_AT_WORK = "In a long turn, write that as soon as you know it, in a message between two steps: I see it at once, and my answer can reach you while you still work.";
/** Rule 373: five answers had waited five hours for the end of a turn that took one step after another. */
const SHORT_TURNS =
  "In a long turn, write that as soon as you know it, in a message between two steps: I see it at once. But what I answer or write reaches you only when your turn is over. So take one step a turn: end it when that step is done, and after about an hour at the latest, also when something is still running in the background. You are told to go on right away, and my answers come along.";

/** What every message of such a run ends with. `late`: the owner's words reach it only between two turns. */
export function untilFooter(f: Pick<RunFacts, "goal" | "done" | "turns" | "until" | "forMe" | "standing" | "tester">, late = false): string {
  return [
    `${FOOT}, turn ${f.turns + 1}, until I stop you ---`,
    f.goal.trim() ? `Goal: ${clean(f.goal, 1500)}` : "",
    f.done?.trim() ? `Done means: ${clean(f.done, 800)}` : "",
    "Keep going on this work by yourself, one step after another, until I stop you. Nobody is watching each turn. When a step is done, choose the next one yourself, as I would: first what is left of what we agreed on, then the improvement that is worth most. Say in one line what you chose and why.",
    f.until?.live
      ? "Build, test, fix and commit as you go, and put each step live once every check has passed: one at a time, looking at the live result before the next. If the live result isn't right, put the last good version back where that is safe, and tell me."
      : "Build, test, fix and commit as you go, but don't push, publish or release anything unless I say so.",
    "Never without me: what costs money, reaches other people (an email, a post, a message), deletes something or can't be undone, changes a sign-in, a key or a safety setting, or is a choice only I can make. Keep to this project's own rules.",
    SAY_DONE,
    "Don't stop to ask. Put what you need from me under a line `FOR ME:`, one per line starting with `- `, each clear enough to answer by itself, and go on with something that doesn't need it. Ask one thing at a time, so that yes or no answers it; is it a choice, write the answers out at its end: “Which colour? [the blue one | the red one]”. I get them as buttons. You know the matter better than I do: say at the end of the line what you would choose, with the reason in a few words (“I'd say yes: its one contact works there.”), unless you have no view. Does one have to be done by a certain time? Say so in it (“before 5 PM ET on Friday”): then I'm reminded in time. " + (late ? SHORT_TURNS : WHILE_AT_WORK),
    stillMine(f.forMe),
    standingText(f.standing),
    whatCame(f.forMe),
    f.tester ? TESTS_FOR_TESTER : TESTS_LEFT,
    `If nothing at all can go on before I answer, end with the line ${WAIT_MARK}. If you honestly see nothing left that is worth doing, end with the line ${DONE_MARK}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** It can't go on before the owner answers: on a line of its own at the end, like the done mark. */
export function saysWaiting(reply: string | undefined): boolean {
  return Boolean(reply) && reply!.split(/\r?\n/).slice(-8).some((l) => /^\W*AUTOPILOT:\s*WAITING\W*$/i.test(l.trim()));
}

/** Rule 293: what the owner answered, for a session in the middle of its turn. */
export function nowText(answers: NonNullable<TurnFacts["answers"]>, list?: ForMe[], standing?: Standing[]): string {
  return [`${answersText(answers)}\n\n${FOOT}, while you work ---\nUse this from your next step on, and finish your turn as you were told. What it answers is off my list: don't write it under FOR ME: again.`, answers.some((x) => x.all) ? standingText(standing) : "", whatCame(list)].filter(Boolean).join("\n");
}

/** What the owner answered, in front of the next message. `was`: they said something else before, and it has that (rule 307). */
export function answersText(answers: NonNullable<TurnFacts["answers"]>): string {
  const own = answers.filter((x) => !x.q).map((x) => x.a.trim().slice(0, 4000)); // their own words, not an answer to something it asked
  const rest = answers.filter((x) => x.q);
  const more = (x: (typeof rest)[number], line: string) => (x.all ? `${line}${/[.!?…]$/.test(line) ? "" : "."} That holds for every question like it: see my standing answers.` : x.ended ? `${line}${/[.!?…]$/.test(line) ? "" : "."} It holds no more for others like it: ask me about those again.` : line);
  return [...own, ...(rest.length ? ["My answers to what you kept for me:"] : []), ...rest.map((x) => more(x, x.was ? `- About "${clean(x.q, ITEM_MAX)}" I changed my mind: ${x.a.trim().slice(0, 4000)}${/[.!?…]$/.test(x.a.trim()) ? "" : "."} Before, I said "${clean(x.was, 300)}". Where you acted on that already, put back what can safely be put back, and tell me what can't.` : x.say ? `- ${x.a}` : `- About "${clean(x.q, ITEM_MAX)}": ${x.a.trim().slice(0, 4000)}`))].join("\n");
}

function decideUntil(f: RunFacts, last: LastTurn | null, checks: CheckFacts, now: number, x: TurnFacts): Decision {
  const idleWas = f.idle ?? 0;
  if (x.owner?.stop) return { action: "stop", state: "stopped", why: x.owner.stop };
  if (x.paused) return { action: "wait", why: PAUSED };
  if (last && (last.status === "queued" || last.status === "sent" || last.status === "running")) return { action: "wait", why: last.status === "running" ? "The session is working." : "Waiting for the session to be free." };
  if (last?.status === "stopped") return { action: "stop", state: "stopped", why: "Its turn was stopped." };
  const answered = Boolean(x.answers?.length);
  // what was tried and doesn't work goes along with whatever message is next, and only what is in it counts as told
  const tried = (checks.tried ?? []).slice(0, TRIED_MAX);
  // rule 326: not where the tester goes through them, nor while something is broken
  const look = f.tester || checks.failed.length || tried.length || last?.status !== "done" ? [] : toLookThrough(f.tests, f.turns);
  const send = (prompt: string, why: string, n: { checkFails?: number; errors?: number; idle?: number } = {}): Decision => ({
    action: "nudge",
    prompt: [answered ? answersText(x.answers!) : "", prompt, triedText(tried), lookText(look), untilFooter(f, x.late)].filter(Boolean).join("\n\n"),
    why,
    checkFails: n.checkFails ?? 0,
    errors: n.errors ?? 0,
    idle: n.idle ?? 0,
    ...(tried.length ? { told: tried.map((t) => t.id) } : {}),
    ...(look.length ? { looked: look.map(({ id, no }) => ({ id, no })) } : {}),
  });
  const rest = (r: Omit<PilotRest, "at">, n: { checkFails?: number; errors?: number; idle?: number } = {}): Decision => ({ action: "rest", rest: { ...r, at: now }, checkFails: n.checkFails ?? 0, errors: n.errors ?? 0, idle: n.idle ?? 0 });
  if (x.busy) return { action: "wait", why: "The session is at work on what you wrote in it." };
  // someone who sits at it isn't talked over: it goes on when they have left it alone for a while
  if (x.owner?.here && x.owner.wroteAt && now - x.owner.wroteAt < HERE_MS && !f.go && !answered) return { action: "wait", why: "You are in it yourself. It goes on by itself 10 minutes after your last message." };

  // rule 278: the rest of the plan is the owner's. Said before a message is sent, never in the middle of a turn
  const spare = (): Decision | null =>
    x.spent && f.until!.keep && !f.go && now >= (f.free ?? 0)
      ? rest({ kind: "plan", why: `${x.spent.used}% of ${x.spent.words} is used, and it leaves you the last ${f.until!.keep}%.`, until: (x.spent.resetsAt ?? now + PLAN_REST_MS) + 60_000 }, { checkFails: f.checkFails, errors: f.errors, idle: idleWas })
      : null;
  if (f.rest) {
    const r = f.rest;
    // what they wrote or answered is no leave to use their part: it goes along when this goes on
    const pressed = f.go || (r.kind !== "plan" && (answered || (x.owner?.wroteAt ?? 0) > r.at));
    // it waited because it had nothing left to do: something that doesn't work is something to do
    if (r.kind === "you" && !pressed && tried.length && !f.checkFails && !f.errors && !x.signedOut) return send("", BROKEN);
    const over = pressed || (r.kind === "sign-in" ? !x.signedOut : (r.kind === "plan" && x.spent === null) || (r.until !== undefined && now >= r.until));
    if (!over) return { action: "wait", why: r.why };
    if (x.signedOut) return r.kind === "sign-in" ? { action: "wait", why: r.why } : rest({ kind: "sign-in", why: x.signedOut });
    const more = spare();
    if (more) return more;
    // nothing went wrong before it rested to spare the plan: what followed from its last turn still does
    if (r.kind === "plan" && last && (x.owner?.wroteAt ?? 0) <= r.at) return decideNext(f, last, checks, now, x, send, rest);
    return send(last ? "Carry on where you stopped." : firstWords(f), "carrying on", r.kind === "trouble" && !pressed ? { errors: f.errors } : {});
  }
  if (x.signedOut) return rest({ kind: "sign-in", why: x.signedOut }, { checkFails: f.checkFails, idle: idleWas });
  const d = decideNext(f, last, checks, now, x, send, rest);
  return (d.action === "nudge" && spare()) || d;
}

const BROKEN = "something it built doesn't work";

type Send = (prompt: string, why: string, n?: { checkFails?: number; errors?: number; idle?: number }) => Decision;
type Rest = (r: Omit<PilotRest, "at">, n?: { checkFails?: number; errors?: number; idle?: number }) => Decision;

/** The next message after a turn, or why there is none yet. */
function decideNext(f: RunFacts, last: LastTurn | null, checks: CheckFacts, now: number, x: TurnFacts, send: Send, rest: Rest): Decision {
  const idleWas = f.idle ?? 0;
  if (!last) return send(firstWords(f), "first turn");

  if (last.status === "error") {
    const say = clean(last.error, 200);
    if (limitHit(last.error)) return rest({ kind: "limit", why: `The plan is at its limit: ${say}`, until: x.resetsAt && x.resetsAt > now ? x.resetsAt + 60_000 : now + LIMIT_REST_MS }, { checkFails: f.checkFails, idle: idleWas });
    if (CUT.test(last.error ?? "")) return send("Your last turn was cut off before it was finished, by a time limit or a restart, not by me. See what is done and carry on with the rest, in smaller steps.", "cut off: carrying on", { checkFails: f.checkFails, errors: f.errors, idle: idleWas });
    const errors = f.errors + 1;
    if (errors > TROUBLE_REST_MS.length) return rest({ kind: "you", why: `Its turns failed ${errors} times in a row: ${say}` }, { errors });
    const ms = TROUBLE_REST_MS[errors - 1];
    if (ms) return rest({ kind: "trouble", why: `Its last turn failed (${say}). It tries again by itself.`, until: now + ms }, { checkFails: f.checkFails, errors, idle: idleWas });
    return send("Your last turn ended with an error. Carry on where you stopped.", "the last turn failed: trying again", { checkFails: f.checkFails, errors, idle: idleWas });
  }

  const finished = last.finishedAt ?? now;
  if (checks.expected && !checks.running && !checks.failed.length && now - finished < CHECK_GRACE_MS) return { action: "wait", why: "Waiting for the checks to start." };
  if (checks.running && now - finished < CHECK_WAIT_MAX_MS) return { action: "wait", why: "The checks are running." };
  if (checks.failed.length) {
    const checkFails = f.checkFails + 1;
    if (checkFails >= CHECKS_GIVE_UP) return rest({ kind: "you", why: `The checks failed after ${checkFails} turns in a row: ${clean(checks.failed[0].message, 240)}` }, { checkFails });
    const back = checkFails === CHECK_FAILS_MAX ? "\n\nThey have failed three turns in a row now. Go back to your last commit where they passed, and take another way or a smaller step." : "";
    return send(`${fixText(checks.failed)}${back}`, "checks failed", { checkFails });
  }
  if (checks.tried?.length) return send("", BROKEN);
  if (saysWaiting(last.reply)) return rest({ kind: "you", why: x.asked ? clean(x.asked, 300) : "It can't go on before you answer." });
  const done = saysDone(last.reply);
  const idle = done || x.worked === false ? idleWas + 1 : 0;
  if (idle >= IDLE_MAX) return rest({ kind: "you", why: "It found nothing more worth doing, three turns in a row. Tell it what to do next, or press Go on to let it look again." });
  if (x.asked) return x.own ? send(DECIDE, "told to decide it itself", { idle }) : send(SET_ASIDE, "its question is kept for you", { idle });
  if (done) return send(LOOK_AGAIN, "it saw nothing left: looking again", { idle });
  if (x.suggest?.prompt) return send(`Yes: ${x.suggest.prompt.replace(/[.?!]*$/, "")}. Then take the next step.`, "its own suggestion", { idle });
  return send(NEXT[f.turns % NEXT.length], "the next step", { idle });
}

const firstWords = (f: RunFacts) => f.say?.trim().slice(0, 20_000) || (f.goal.trim() ? `${f.goal.trim().slice(0, 4000)}\n\nWork towards this step by step: start with the most important part.` : "Carry on with this work: take the next step.");

/** Rule 279: what a turn got done, in its own first line. Undefined when it says nothing of the kind. */
export function didLine(plain: string | undefined): string | undefined {
  const lines = String(plain ?? "")
    .split(/\r?\n/)
    .filter((l) => !/^\s*(?:```|\||[-=*_]{3,}\s*$)/.test(l))
    .map((l) =>
      l
        .replace(/^\s*(?:#{1,6}|>|[-*•]|\d+[.)])\s+/, "")
        .replace(/\*\*|__|`/g, "")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
  let t = lines[0] ?? "";
  // "Done." and "Turn 4" say nothing by themselves
  if (t.length < 16 && lines[1]) t = /^(?:done|finished|ready|ok(?:ay)?|turn \d+|summary)\W*$/i.test(t) ? lines[1] : `${t.replace(/[:.\s]+$/, "")}: ${lines[1]}`;
  if (t.length < 4) return undefined;
  return t.length > 220 ? `${t.slice(0, 219).replace(/\s+\S*$/, "")}…` : t;
}

/** One line for each turn that did something. */
export interface DidLine {
  turn: number;
  at: number;
  text: string;
  /** what it committed in that turn, in the commits' own words, oldest first (rule 292) */
  steps?: string[];
  /** how many there were, when that is more than are kept in `steps` */
  made?: number;
}
const STEPS_KEEP = 12;
/** The commits of one turn as they are kept: the newest dozen, each on one line, and how many there were. */
export const didSteps = (steps: { text: string }[]): string[] => steps.slice(-STEPS_KEEP).map((x) => fit(clean(x.text, 400), 140));
export const didParts = (steps: { text: string }[] | undefined): Pick<DidLine, "steps" | "made"> => (steps?.length ? { steps: didSteps(steps), ...(steps.length > STEPS_KEEP ? { made: steps.length } : {}) } : {});
export const DID_KEEP = 40;
/** The list with what a turn got done: one line a turn (its last word counts), the same words twice running are one. */
export function addDid(list: DidLine[], add: DidLine): DidLine[] {
  const out = list.filter((x) => x.turn !== add.turn);
  if (out.at(-1) && testKey(out.at(-1)!.text) === testKey(add.text)) return out;
  return [...out, add].slice(-DID_KEEP);
}

/** The percent left to the owner, as given: none, or up to nine tenths. Undefined: nothing was said about it. */
export const cleanKeep = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.min(90, Math.max(0, Math.round(v))) : undefined);
/** what a run leaves the owner unless they pick something else */
export const KEEP_DEFAULT = 20;

const EMPTY = new Set("the a an and or but of to in on at by for from with is are be it its this that these those your you my i me we our please can could should may will would do does has have had not no yes so then than as if when which what how about still also too now today already".split(" "));
const tokens = (t: string) => [...new Set(testKey(t).split(" ").filter((w) => w.length > 2 && !EMPTY.has(w)))];
/** the names and numbers in it: a capital in the middle of a sentence, or a digit */
const namesIn = (t: string): Set<string> => {
  const out = new Set<string>();
  const w = t.split(/\s+/);
  w.forEach((x, i) => {
    const bare = x.replace(/^[^\p{L}\d]+/u, "");
    if (/\d/.test(bare) || (i > 0 && /^\p{Lu}/u.test(bare) && !/[.?!:][)”"]*$/.test(w[i - 1]))) for (const k of testKey(bare).split(" ")) if (k) out.add(k);
  });
  return out;
};
/** what it comes down to: its question, else its first sentence */
const core = (t: string): string => { const s = t.split(/(?<=[.?!])\s+/); return s.find((x) => /\?[)”"]*$/.test(x)) ?? s[0] ?? ""; };
const nots = (t: string): number => (core(t).match(/\b(?:not|no|never|without|cannot|none)\b|n['’]t\b/gi) ?? []).length;
/**
 * The same need in other words? Only when one says all the other says (one word in eight may differ): "connect Gmail on
 * PC-1" and "connect the calendar on PC-1" are two. A name, a number or a "not" is never the word that differs: "the
 * Oakfield shop" and "the Elmfield shop", "with tax" and "without tax" are two questions, each with an answer of its own.
 */
export function sameNeed(a: string, b: string): boolean {
  if (testKey(a) === testKey(b)) return true;
  const names = (t: string) => (t.toLowerCase().match(/\b[a-z]+[a-z-]*\d+\b/g) ?? []).sort().join(" ");
  if (names(a) !== names(b)) return false;
  const [s, l] = [tokens(a), tokens(b)].sort((x, y) => x.length - y.length);
  if (s.length < 4 || nots(a) !== nots(b)) return false;
  // "the 12 boxes" and "the 40 boxes"; one that leaves its number out may be the same
  const [m, n] = [a, b].map((t) => new Set(core(t).match(/\d+(?:[.,]\d+)*/g) ?? []));
  if ([...m].some((x) => !n.has(x)) && [...n].some((x) => !m.has(x))) return false;
  const [has, own] = [new Set(l), new Set(s)];
  const gone = s.filter((w) => !has.has(w));
  if (!gone.length) return true;
  const named = new Set([...namesIn(a), ...namesIn(b)]);
  return gone.length <= Math.floor(s.length / 8) && ![...gone, ...l.filter((w) => !own.has(w))].some((w) => named.has(w));
}

/** words so short that they say nothing without what they answer */
const BARE_WORDS = /^(?:yes|no|ok(?:ay)?|sure|done|ready|it['’]s done|all done|go(?: ahead| on)?|do it|start|stop|next|continue|proceed|finished|approved?)[.!]?$/i;
/** May these words go to the session by themselves, without the question? 'push the release now' may, "done" may not. */
export const standsAlone = (words: string): boolean => !BARE_WORDS.test(words.trim());

/** The question as a card shows it is still the one that is asked: apart from the advice and the answers it wrote out. */
export function sameWording(kept: string, shown: string): boolean {
  const bare = (t: string) => testKey(adviceIn(t).text.replace(/\[[^\[\]\n|]*(?:\|[^\[\]\n|]*)+\]/g, " "));
  return bare(kept) === bare(shown);
}

/** Without what the session says is settled. */
export function settleForMe(list: ForMe[], numbers: number[], now: number): ForMe[] {
  return list.map((x) => (!x.done && x.n && numbers.includes(x.n) ? { ...x, done: { at: now, how: "settled" as const } } : x));
}

/** What is kept for the owner, with what a turn added. The same thing twice is one; what they said to leave stays away a while. */
export function mergeForMe(list: ForMe[], found: { text: string; say?: string[] }[], turn: number, now: number, idOf: (i: number) => string, given: { q: string }[] = [], /** hears of each one that no longer fits (rule 325) */ lost?: (x: ForMe) => void): ForMe[] {
  const out = list.map((x) => ({ ...x }));
  const saidNow = new Set<string>(); // what this turn has said already: two of its own lines are two things, whatever words they ask for
  const same = (a: ForMe, b: { text: string; say?: string[] }) =>
    a.say?.length && b.say?.length && a.say.some(standsAlone) && !saidNow.has(a.id) ? a.say.join("|").toLowerCase() === b.say.join("|").toLowerCase() : sameNeed(adviceIn(a.text).text, adviceIn(b.text).text);
  const next = () => Math.max(0, ...out.map((o) => o.n ?? 0)) + 1;
  for (const o of out) if (!o.done) o.n ??= next(); // kept by the version before
  found.forEach((n, i) => {
    const text = clean(n.text, 600);
    if (text.length < 4) return;
    const say = (n.say ?? []).map((s) => clean(s, 60)).filter(Boolean).slice(0, 4);
    const item = { text, ...(say.length ? { say } : {}) };
    const had = out.find((o) => same(o, item) && (!o.done || (o.done.how === "left" && now - o.done.at < LEFT_MS)));
    if (had?.done) return;
    // answered while the turn still ran (rule 292): the session asks again only because it hasn't got the answer yet
    if (!had && given.some((a) => a.q && sameNeed(adviceIn(a.q).text, adviceIn(text).text))) return;
    // the newest wording says what those words are for now; the advice stays when it is left out this time
    if (had) {
      const was = adviceIn(had.text).advice;
      saidNow.add(had.id);
      return void Object.assign(had, item, was && !adviceIn(text).advice ? { text: withAdvice(text, was) } : {});
    }
    const id = idOf(i);
    saidNow.add(id);
    out.push({ id, ...item, n: next(), turn, at: now });
  });
  const open = out.filter((o) => !o.done);
  const over = open.slice(0, Math.max(0, open.length - FOR_ME_MAX));
  if (lost) over.forEach(lost);
  const drop = new Set(over.map((o) => o.id));
  return out.filter((o) => (o.done ? now - o.done.at < (o.done.how === "answered" ? ANSWERED_MS : LEFT_MS) : !drop.has(o.id)));
}

/** Does this message of the owner's tell the session to stop? Only when that is all it says: "stop using tabs" is work. */
export function ownerStops(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[’]/g, "'");
  if (t.startsWith("from now on, ask me before each next step again.")) return true;
  return /^(?:ok(?:ay)?[,. ]+|please[, ]+)?(?:stop|pause|halt|hold(?: on)?|that's enough|enough|(?:stop|pause|end|turn off|switch off) (?:the )?autopilot|(?:turn|switch) (?:the )?autopilot off)(?:[,. ]+(?:now|here|please|for now|for today|working|it|this|there|thanks|thank you))*[.! ]*$/.test(t);
}

// ─── a turn, read from the end of the session's own record ───

export interface TurnRead {
  /** what it said last, after its last tool, and when */
  said?: string;
  saidAt?: number;
  /** its last message ends a turn */
  ended: boolean;
  /** tools it used */
  tools: number;
  lastTool?: { name: string; input: unknown };
  /** the turn ended in an error of the service (a plan limit) */
  error?: string;
  /** what the owner wrote there themselves, oldest first; via: sent from Daedalus, so nobody sits at the window */
  owner: { text: string; ts: number; via?: true }[];
  /** the owner broke its turn off, and nothing was written since */
  interruptedAt?: number;
  /** the newest thing in there */
  at: number;
  /** a dated line from before `since` was seen: nothing of the turn is missing */
  whole: boolean;
}

const words = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b && typeof b === "object" && typeof (b as { text?: unknown }).text === "string" ? (b as { text: string }).text : "")).join("\n") : "");
/** without what the tool adds around a message (reminders, notifications, the record of a slash command) */
const typedOnly = (s: string): string => {
  let t = s;
  for (let i = 0; i < 4; i++) t = t.replace(/<([a-z][\w-]*)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi, "");
  return t.trim();
};

/** Were these words said there, as words of their own? "push it" in "OK, push it!", not in "push items". */
export function saysIt(typed: string, words: string): boolean {
  const flat = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  return flat(words).trim() !== "" && flat(typed).includes(flat(words));
}

/** `lines`: the end of a Claude Code session file. Only what happened after `since` counts. */
type Origin = { kind?: string; name?: string; asUser?: boolean };
export function readTurn(lines: string[], since: number): TurnRead {
  const out: TurnRead = { ended: false, tools: 0, owner: [], at: 0, whole: false };
  let text: string[] = [];
  for (const l of lines) {
    if (!l.includes('"type":"user"') && !l.includes('"type":"assistant"') && !l.includes('"queued_command"')) continue;
    let o: { type?: string; isMeta?: boolean; isSidechain?: boolean; isCompactSummary?: boolean; isApiErrorMessage?: boolean; timestamp?: string; origin?: Origin; attachment?: { type?: string; prompt?: unknown; origin?: Origin }; message?: { content?: unknown; stop_reason?: string | null } };
    try {
      o = JSON.parse(l);
    } catch {
      continue; // the cut first line, or one being written
    }
    const ts = Date.parse(o.timestamp ?? "");
    if (!Number.isFinite(ts) || o.isSidechain) continue;
    if (ts < since) {
      out.whole = true;
      continue;
    }
    const queued = o.type === "attachment" && o.attachment?.type === "queued_command";
    if (o.type === "user" || queued) {
      const c = queued ? o.attachment?.prompt : o.message?.content;
      out.at = Math.max(out.at, ts);
      if (Array.isArray(c) && c.some((b) => (b as { type?: string })?.type === "tool_result")) {
        text = [];
        continue;
      }
      const said = words(c);
      if (/^\s*\[Request interrupted by user/.test(said)) {
        out.interruptedAt = ts;
        out.ended = true;
        continue;
      }
      const from = queued ? o.attachment?.origin : o.origin;
      // sent from Daedalus: the owner's own words all the same, only nobody sits at the window (rule 293; before, a "stop" sent from the
      // phone into an open session was passed over here, and Autopilot went on)
      const via = from?.kind === "plugin" && from.name === "daedalus" && from.asUser === true;
      if (o.isMeta || o.isCompactSummary || (from?.kind && from.kind !== "human" && !via)) continue;
      const typed = typedOnly(said);
      if (!typed || /^This session is being continued from a previous conversation/.test(typed)) continue;
      out.interruptedAt = undefined;
      if (!queued) {
        out.ended = false;
        text = [];
      }
      if (!typed.includes(FOOT)) out.owner.push({ text: typed.slice(0, 2000), ts, ...(via ? { via: true } : {}) });
    } else if (o.type === "assistant") {
      out.at = Math.max(out.at, ts);
      const c = o.message?.content;
      if (o.isApiErrorMessage) {
        out.error = words(c).trim().slice(0, 600) || "The service answered with an error.";
        out.ended = true;
        continue;
      }
      out.error = undefined;
      for (const b of Array.isArray(c) ? (c as { type?: string; text?: string; name?: string; input?: unknown }[]) : []) {
        if (b?.type === "tool_use") {
          out.tools++;
          out.lastTool = { name: String(b.name ?? ""), input: b.input };
          text = [];
        } else if (b?.type === "text" && b.text?.trim()) {
          text.push(b.text.trim());
          out.said = text.join("\n\n");
          out.saidAt = ts;
        }
      }
      out.ended = o.message?.stop_reason === "end_turn" || o.message?.stop_reason === "stop_sequence";
    }
  }
  return out;
}

const overCap = (f: RunFacts, now: number) => f.turns >= f.maxTurns || now - f.startedAt >= f.maxHours * 3_600_000;
const capText = (f: RunFacts, now: number) => (f.turns >= f.maxTurns ? `Reached its ${f.maxTurns}-turn limit.` : `Reached its ${f.maxHours}-hour limit after ${f.turns} turn${f.turns === 1 ? "" : "s"} (${Math.round((now - f.startedAt) / 60_000)} minutes).`);

/** Caps as given, made safe. */
export function cleanCaps(maxTurns: unknown, maxHours: unknown): { maxTurns: number; maxHours: number } {
  const t = typeof maxTurns === "number" && Number.isFinite(maxTurns) ? Math.round(maxTurns) : TURNS_DEFAULT;
  const h = typeof maxHours === "number" && Number.isFinite(maxHours) ? maxHours : HOURS_DEFAULT;
  return { maxTurns: Math.min(TURNS_MAX, Math.max(1, t)), maxHours: Math.min(HOURS_MAX, Math.max(0.25, Math.round(h * 4) / 4)) };
}
