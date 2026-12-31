/**
 * Rule 299: a question that has to be answered before a certain moment. When that is, read from its own words; where it
 * stands in a list; and when the phone rings for it once more. Pure, client-safe, no imports: scripts/test-deadlines.mjs.
 *
 * On 30 December 2026 two sessions on Autopilot kept fourteen questions for the owner. Two of them had a time the next
 * morning ("I need your answer before 9 AM ET on 31 December"), stood second and first of ten in one card, and nothing rang.
 */
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Further away than this isn't a time to answer by: a year guessed wrong, or a date the question is about. */
const FAR_MS = 92 * DAY;
/** "before 5 PM" without a day is the next one, when that is near; else it tells of something that was. */
const NEAR_MS = 16 * HOUR;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MON = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?";
const NTH = "(\\d{1,2})(?:st|nd|rd|th)?\\b";
const YEAR = "(?:,?\\s+(20\\d\\d)\\b)?";

/** what stands before a time one must keep; "until" only where something works or is open until then */
const LEAD = /\b(before|by|(?:no|not) later than|due(?: (?:on|by|at))?|expires?(?: (?:on|at|by))?|closes?(?: (?:on|at))?|runs? out(?: (?:on|at))?|deadline(?: is|:)?(?: (?:on|at))?|(?:works?|valid|good|open|available|lasts?|stands?) (?:only )?until)\s+/gi;
/** something that happens again and again, or is over ("each photo" is neither) */
const AGAIN = /\b(?:(?:every|each) (?:other |single |second )?(?:day|night|morning|noon|afternoon|evening|hour|week|weekday|weekend|month|quarter|year|time|(?:mon|tues|wednes|thurs|fri|satur|sun)day)s?|daily|nightly|weekly|monthly|usually|always|yesterday|last (?:night|week|month|year))\b/i;
const YEARLY = /\b(?:every|each) year\b/i;
/** words that ask for the answer itself, whatever else the sentence says */
const WANTED = /\b(?:answer|reply|I(?:['’]ll| will)? need|is needed|tell me|let me know|unless|until you)\b/i;
/** a question about a time ("Is the shop open until 5 PM?"), not one that must be answered by it */
const ABOUT = /^(?:(?:and|also|so|or)\b,? )?(?:(?:is|are|was|were)\b(?! (?:you\b|(?:it|this|that) (?:ok|okay|fine|all ?right)\b))|(?:does|did|has|have|had|should (?!I\b)|will (?!you\b)|do (?!you want\b))\b)/i;
/** "May I tell them that we deliver by Friday?": the time is in what they are told */
const TOLD = /\b(?:tell|say|promise|write|announce|let [\w ]{1,30} know)\b(?=[^.!?\n]*\b(?:that|we|they|it|he|she)\b)/i;
/** after a time without a day: another day that wasn't understood ("5 PM next Friday"), so it isn't today's */
const OTHER_DAY = /^(?:, (?=on\b|next\b|the day\b))?(?:(?!\b(?:and|or|but|so|because|if|when|since|as|to|for|while)\b)[^.!?;:,\n]){0,40}?\b(?:on|next|the|this|in|of) (?:the |a )?(?:next|following|coming|day after|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun)\b|\d|week|month|(?:two|three|four|five|few|couple)\b)/i;

const ZONES: [RegExp, string][] = [
  [/^(?:E[SD]?T\b|Eastern\b(?: [Ss]tandard\b| [Dd]aylight\b)?(?: [Tt]ime\b)?)/, "America/New_York"],
  [/^(?:C[SD]?T\b|Central\b(?: [Ss]tandard\b| [Dd]aylight\b)?(?: [Tt]ime\b)?)/, "America/Chicago"],
  [/^(?:M[SD]?T\b|Mountain\b(?: [Ss]tandard\b| [Dd]aylight\b)?(?: [Tt]ime\b)?)/, "America/Denver"],
  [/^(?:P[SD]?T\b|Pacific\b(?: [Ss]tandard\b| [Dd]aylight\b)?(?: [Tt]ime\b)?)/, "America/Los_Angeles"],
  [/^(?:UTC|GMT)\b/, "UTC"],
];

interface Wall {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
}
/** The clock on the wall at a moment, in a zone (none: this computer's). */
function wallOf(t: number, zone?: string): Wall {
  const x = new Date(t);
  if (!zone) return { y: x.getFullYear(), m: x.getMonth(), d: x.getDate(), h: x.getHours(), min: x.getMinutes() };
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(x).map((q) => [q.type, Number(q.value)]));
  return { y: p.year, m: p.month - 1, d: p.day, h: p.hour, min: p.minute };
}
/** …and the moment at which it shows this. A day or an hour too many runs on into the next. */
function momentOf(w: Wall, zone?: string): number {
  if (!zone) return new Date(w.y, w.m, w.d, w.h, w.min).getTime();
  const want = Date.UTC(w.y, w.m, w.d, w.h, w.min);
  let t = want;
  for (let i = 0; i < 2; i++) {
    const is = wallOf(t, zone);
    t += want - Date.UTC(is.y, is.m, is.d, is.h, is.min);
  }
  return t;
}

/** What is read after "before …": a time, a day, or both, in either order. Null: neither, or a zone this doesn't know. */
function readWhen(s: string, said: number): { zone?: string; time?: { h: number; min: number }; day?: Pick<Wall, "y" | "m" | "d">; sure?: boolean } | null {
  let rest = s;
  let zone: string | undefined;
  let time: { h: number; min: number } | undefined;
  /** "tomorrow morning": a clock time that follows says it better */
  let part: { h: number; min: number } | undefined;
  let tonight = false;
  let day: ((w: Wall) => Pick<Wall, "y" | "m" | "d"> | null) | undefined;
  let dated = false;
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(rest);
    if (m) rest = rest.slice(m[0].length);
    return m;
  };
  let behind = rest;
  for (let i = 0; i < 5; i++) {
    behind = rest;
    take(/^[\s,(]*(?:(?:on|at)\s+)?/i);
    let m: RegExpExecArray | null;
    if (!time && (m = take(/^(?:(\d{1,2})(?::(\d{2}))?\s?([ap])\.?m\b\.?|(\d{1,2}):(\d{2})\b(?!\s?[ap]\.?m)|(noon|midnight)\b)/i))) {
      if (m[6]) time = { h: m[6].toLowerCase() === "noon" ? 12 : 24, min: 0 };
      else if (m[3]) {
        if (+m[1] < 1 || +m[1] > 12 || +(m[2] ?? 0) > 59) return null;
        time = { h: (+m[1] % 12) + (m[3].toLowerCase() === "p" ? 12 : 0), min: +(m[2] ?? 0) };
      } else {
        if (+m[4] > 23 || +m[5] > 59) return null;
        time = { h: +m[4], min: +m[5] };
      }
      const after = /^\s?\(?/.exec(rest)![0].length;
      const known = ZONES.find(([re]) => re.test(rest.slice(after)));
      if (known) {
        zone = known[1];
        rest = rest.slice(after).replace(known[0], "").replace(/^\)/, "");
      } else if (take(/^\s?\(?(?:your|my|our|local)(?: local)? time\b\)?/i)) {
        // this computer's
      } else if (/^\s?\(?(?:[A-Z]{3,5}\b|(?!(?:local|your|my|our)\b)[A-Z][a-z]+ time\b)/.test(rest)) return null; // "9 AM CEST", "9 AM Paris time"
      // the same moment once more, for somebody else: "5 PM ET (2 PM PT) on Friday", "5 PM ET / 2 PM PT"
      take(/^\s?(?:\(\s?\d{1,2}(?::\d{2}|\s?[ap]\.?m\b)[^()\n]{0,30}\)|\/\s?\d{1,2}(?::\d{2})?\s?(?:[ap]\.?m\b\.?)?(?: [A-Z]{2,4}\b)?)/i);
      continue;
    }
    if (!dated) {
      const on = (y: number | undefined, mo: number, d: number) => {
        dated = true;
        day = (w) => {
          if (d < 1 || d > new Date(Date.UTC(y ?? 2028, mo + 1, 0)).getUTCDate()) return null;
          if (y !== undefined) return { y, m: mo, d };
          // no year: this year's, or the next one's when that has been
          return { y: mo < w.m || (mo === w.m && d < w.d) ? w.y + 1 : w.y, m: mo, d };
        };
      };
      const month = (x: string) => MONTHS.indexOf(x.slice(0, 3).toLowerCase());
      if ((m = take(/^(20\d\d)-(\d{2})-(\d{2})\b/))) {
        on(+m[1], +m[2] - 1, +m[3]);
        continue;
      }
      if ((m = take(new RegExp(`^(?:the )?${NTH}(?: of)? ${MON}${YEAR}`, "i")))) {
        on(m[3] ? +m[3] : undefined, month(m[2]), +m[1]);
        continue;
      }
      if ((m = take(new RegExp(`^${MON} ${NTH}${YEAR}`, "i")))) {
        on(m[3] ? +m[3] : undefined, month(m[1]), +m[2]);
        continue;
      }
      // 1/5/2027, the month first; without a year only behind a time (else it is a half, or five of nine)
      if ((m = take(time ? /^(\d{1,2})\/(\d{1,2})(?:\/(20\d\d|\d\d))?\b(?!\/)/ : /^(\d{1,2})\/(\d{1,2})\/(20\d\d|\d\d)\b/))) {
        const [mo, d] = +m[1] > 12 ? [+m[2], +m[1]] : [+m[1], +m[2]];
        if (mo < 1 || mo > 12) return null;
        on(m[3] ? (+m[3] % 100) + 2000 : undefined, mo - 1, d);
        continue;
      }
    }
    // "by the end of Friday", "before the end of 31 December"
    if (!time && !day && /^(?:the )?end of (?:the )?(?:tomorrow|\w+day\b|\d|[a-z]+\.? \d)/i.test(rest) && !/^(?:the )?end of (?:the )?(?:day|today)\b/i.test(rest)) {
      take(/^(?:the )?end of (?:the )?/i);
      time = { h: 24, min: 0 };
      continue;
    }
    const short = !day && /^(Sun|Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat)\b\.?(?=\s*(?:$|[,;:!?)\d]|(?:at|noon|morning|afternoon|evening|night)\b))/.exec(rest); // "on Fri"
    if (!day && (m = take(short ? /^((\w+))\b/ : /^(today|tonight|tomorrow|(?:this )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday))\b(?:['’]s)?/i))) {
      const word = m[1].toLowerCase();
      const wd = m[2] ? DAYS.findIndex((x) => x.startsWith(m![2].slice(0, 3).toLowerCase())) : -1;
      if (wd >= 0 && /^,? (?:of |in )?(?:next week|(?:the )?(?:week after|following week)|after next|week\b)/i.test(rest)) return null;
      tonight = word === "tonight";
      day = (w) => ({ y: w.y, m: w.m, d: w.d + (wd >= 0 ? (wd - new Date(Date.UTC(w.y, w.m, w.d)).getUTCDay() + 7) % 7 : word === "tomorrow" ? 1 : 0) });
      const of = take(/^ (morning|noon|afternoon|evening|night)\b/i)?.[1].toLowerCase();
      if (of) part = { h: of === "morning" ? 9 : of === "evening" ? 18 : of === "night" ? 21 : 12, min: 0 };
      continue;
    }
    if (!day && !time && (m = take(/^(?:the )?(?:end of (?:the |this |your )?(?:(business|working) )?(day|today|month|year)\b|(eod)\b|(cob|close of business)\b)/i))) {
      const what = (m[2] ?? "day").toLowerCase();
      if (m[1] || m[4]) time = { h: 17, min: 0 };
      const other = what === "day" ? take(/^ (?:on |of )?(tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i)?.[1].toLowerCase() : undefined;
      if (other) {
        const w = wallOf(said, zone);
        const wd = DAYS.indexOf(other);
        return { zone, time: time ?? { h: 24, min: 0 }, day: { ...w, d: w.d + (wd < 0 ? 1 : (wd - new Date(Date.UTC(w.y, w.m, w.d)).getUTCDay() + 7) % 7) } };
      }
      day = (w) => (what === "month" ? { y: w.y, m: w.m + 1, d: 0 } : what === "year" ? { y: w.y, m: 11, d: 31 } : { y: w.y, m: w.m, d: w.d });
      // "before the end of the day" and "by the end of the day" are the same moment
      const got = day(wallOf(said, zone));
      return got && { zone, time: time ?? { h: 24, min: 0 }, day: got };
    }
    break;
  }
  if ((!time && !day) || (!day && OTHER_DAY.test(behind))) return null;
  const now = wallOf(said, zone);
  const got = day?.(now);
  if (got === null) return null;
  // "by 1 AM tonight", said in the evening, is after midnight
  if (got && tonight && time && time.h < 5 && now.h >= 5) got.d += 1;
  return { zone, time: time ?? part, day: got, sure: dated || tonight || NEAR_DAY.test(s) };
}
/** a day that is only one day, whatever happens again and again */
const NEAR_DAY = /^[^.!?;\n]{0,40}?\b(?:today|tonight|tomorrow)\b/i;

/**
 * The moment something must be done by, as its own words say it: "Before 12:12 PM ET on 31 December, …", "I need your answer
 * by Friday". Counted from when it was said; a time that names no zone is this computer's. Undefined: it names none (or
 * one that was over already). Only a real clock time or day counts, never "before the campaign starts".
 */
export function deadlineOf(text: string, said: number): number | undefined {
  // words in quotes are somebody's or something's, not its own
  const plain = text.replace(/“[^”]*”|"[^"\n]*"|`[^`\n]*`/g, (q) => "·".repeat(q.length));
  let best: number | undefined;
  for (const m of plain.matchAll(LEAD)) {
    const from = m.index + m[0].length;
    const starts = Math.max(0, ...[...plain.slice(0, m.index).matchAll(/[.!?;:]\s+|\n+/g)].map((x) => x.index + x[0].length));
    const before = plain.slice(starts, m.index);
    const behind = /^[^!?\n]*?(?:[!?\n]|\.(?=\s|$)|$)/.exec(plain.slice(from))?.[0] ?? "";
    const sentence = plain.slice(starts, from) + behind;
    // "move it to before 3 PM": where something goes, not when it is wanted
    if (/\b(?:to|for|from|at)\s+$/i.test(before)) continue;
    if (/\?\s*$/.test(behind) && !WANTED.test(sentence) && (ABOUT.test(sentence) || TOLD.test(before))) continue;
    // "by today's cap", "closes today's list" name something of that day; "before tomorrow's call" is a time
    if (!/^before$/i.test(m[1]) && /^(?:today|tonight|tomorrow|\w+day)['’]s\b/i.test(plain.slice(from))) continue;
    const w = readWhen(plain.slice(from, from + 90), said);
    if (!w) continue;
    // what happens every day has no last moment; "approve the weekly report before 5 PM today" has
    if ((!w.sure || YEARLY.test(sentence)) && (AGAIN.test(before) || AGAIN.test(/^[^,;:!?\n]*(?:, (?:every|each|daily)\b[^,;:!?\n]*)?/i.exec(behind)![0]))) continue;
    const today = wallOf(said, w.zone);
    let at: number;
    if (w.day) {
      // "by Friday" is the end of that day, "before Friday" its beginning
      const h = w.time ?? { h: /^before$/i.test(m[1]) ? 0 : 24, min: 0 };
      at = momentOf({ ...w.day, ...h }, w.zone);
    } else {
      if (/^should\b/i.test(sentence)) continue; // "Should the reminder go out before 9 AM?" asks about the time itself
      at = momentOf({ ...today, ...w.time! }, w.zone);
      if (at <= said) at = momentOf({ ...today, d: today.d + 1, ...w.time! }, w.zone);
      if (at - said > NEAR_MS) continue;
    }
    if (at > said && at - said <= FAR_MS && (best === undefined || at < best)) best = at;
  }
  return best;
}

// ─── said ───

const midnight = (t: number) => new Date(new Date(t).getFullYear(), new Date(t).getMonth(), new Date(t).getDate()).getTime();
const clock = (t: number) => (new Date(t).getHours() === 12 && !new Date(t).getMinutes() ? "noon" : new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }));
const dayOf = (t: number, now: number, lead: string): string => {
  const days = Math.round((midnight(t) - midnight(now)) / DAY); // rounded: a day of 23 or 25 hours is one too
  if (days === 0 || days === 1 || days === -1) return days === 0 ? "today" : days === 1 ? "tomorrow" : "yesterday";
  const d = new Date(t);
  return `${lead}${Math.abs(days) < 7 ? d.toLocaleDateString("en-US", { weekday: "long" }) : d.toLocaleDateString("en-US", { month: "long", day: "numeric" })}`;
};
/** "before 9:00 AM tomorrow", "before 4:00 PM", "by the end of Friday" */
export function whenSay(due: number, now: number): string {
  if (due === midnight(due)) return `by the end of ${dayOf(due - 1, now, "")}`;
  const day = dayOf(due, now, "on ");
  return `before ${clock(due)}${day === "today" ? "" : ` ${day}`}`;
}
/** On the question itself: "Needed before 9:00 AM tomorrow", "Was needed before 9:00 AM". */
export const dueSay = (due: number, now: number): string => `${due > now ? "Needed" : "Was needed"} ${whenSay(due, now)}`;

// ─── where it stands, and when it rings ───

/** With less than this to go it stands before everything else. */
export const SOON_MS = DAY;
/** The phone rings once more this long before. */
const AHEAD_MS = 2 * HOUR;
const [MORNING, NIGHT, EVENING] = [9, 21, 19];

/**
 * When the owner is reminded: two hours before; and when that is at night or early in the morning, at seven the evening
 * before, while there is still time to do something about it.
 */
export function remindAt(due: number): number {
  const at = due - AHEAD_MS;
  const d = new Date(at);
  if (d.getHours() >= MORNING && d.getHours() < NIGHT) return at;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getHours() < MORNING ? 1 : 0), EVENING).getTime();
}

/** The questions with a time to come first, the nearest one first; the others stay in their order. */
export function dueFirst<T extends { due?: number }>(list: T[], now: number): T[] {
  const ahead = (x: T) => (x.due !== undefined && x.due > now ? x.due : Infinity);
  return list.map((x, i) => ({ x, i })).sort((a, b) => (ahead(a.x) === ahead(b.x) ? a.i - b.i : ahead(a.x) - ahead(b.x))).map((r) => r.x);
}

export interface Ask {
  text: string;
  at: number;
  due?: number;
}
/** What a card with these open questions says about time: `due` the nearest, `soon`: it stands first, `remind`: the phone is told, once for each `at`. */
export interface DueOn {
  due?: number;
  soon?: boolean;
  remind?: { at: number; lead: string; text: string };
}
/**
 * `rang`: the phone rang when it was asked (a session's question), so it is reminded an hour later at the earliest; what an
 * Autopilot run keeps hasn't rung before.
 */
export function dueOn(asks: Ask[], now: number, rang: boolean): DueOn {
  const ahead = asks.filter((a): a is Ask & { due: number } => a.due !== undefined && a.due > now).sort((a, b) => a.due - b.due);
  if (!ahead.length) return {};
  const late = ahead.filter((a) => now >= (rang ? Math.max(remindAt(a.due), a.at + HOUR) : remindAt(a.due)));
  const lead = late.length ? whenSay(late[0].due, now) : "";
  return {
    due: ahead[0].due,
    ...(ahead[0].due - now < SOON_MS ? { soon: true } : {}),
    // by the last of them: when the first is answered, the others aren't news
    ...(late.length ? { remind: { at: late.at(-1)!.due, lead: lead[0].toUpperCase() + lead.slice(1), text: late.map((a) => a.text.replace(/\s+/g, " ").trim()).join(" · ").slice(0, 600) } } : {}),
  };
}
