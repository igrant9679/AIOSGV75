import { counted } from "./countWords";
import { numberOf, sameMatter, settles, type OverMark } from "./mailMatterRules";
import { addressOf, sameMail, type MailMark } from "./mailRules";

/**
 * Rule 358: a website that keeps going down is one matter, and nobody saw it as one. Each outage is a card that leaves by
 * itself once the website answers (rule 355), and a short one doesn't even ring: six in three days looked like none. Here
 * is which reports are one outage, when a website has had enough of them to be told about, and what is said. Pure
 * (scripts/test-outages.mjs); the emails are the mail agent's (lib/mailAgent.ts).
 */

/**
 * An email that said a website is down, with when it was over, if anything said so. `from`: who wrote; `no`: the number
 * that service gave it. `look`: the end is Daedalus's own look; `by`: it answered when Daedalus looked then, and nobody
 * knows since when.
 */
export interface Report { host: string; at: number; end?: number; look?: true; by?: number; from?: string; no?: string }
/** `last`: its last report, a reminder for instance */
export interface Outage { at: number; last: number; end?: number; look?: true; by?: number }
export interface DownHabit {
  host: string;
  /** the newest first */
  list: Outage[];
}
/** Per website: a moment. When the owner said Done, or was told. */
export type Moments = Record<string, number>;

const H = 3_600_000, DAY = 24 * H;
/** so many in so long is a habit */
const ENOUGH = 3, WITHIN = 7 * DAY;
/** the same outage reported twice: a second service, a second mailbox, a reminder */
const SAME = H / 2;
/** a look ends an outage when it was still down, or had just been reported, no longer before than this: looks are an hour apart at most on the first day */
const NEAR = 1.1 * H;

/** `over`: when it was over, by an email; `seen`: it answered Daedalus then, and `out`: and hadn't the last time before */
export type Alarm = MailMark & { host: string; over?: number; seen?: number; out?: number };

/**
 * The emails that said a website is down, each with its end: the first all-clear about the same matter, or Daedalus's own
 * look when that was earlier and close enough to say when. Without a number, one that came after the next alarm belongs to that one.
 */
export function reportsOf(alarms: Alarm[], marks: OverMark[]): Report[] {
  const clear = marks.filter((o) => !o.amount && !o.looked);
  const first = (list: number[]) => (list.length ? Math.min(...list) : undefined);
  return alarms
    .filter((x) => !clear.some((o) => sameMail(o, x))) // an all-clear that was listed as an alarm (rule 354)
    .map((x) => {
      const who = addressOf(x.from), no = numberOf(x.subject), later = alarms.filter((y) => y.at > x.at && y.host === x.host);
      const next = no ? Infinity : (first(later.filter((y) => sameMatter(x, y)).map((y) => y.at)) ?? Infinity);
      const said = first([...clear.filter((o) => settles(o, x)).map((o) => o.at), x.over ?? 0].filter((t) => t >= x.at && t <= next));
      // it was reported down again before that look: the look says nothing of this one
      const seen = x.seen && x.seen >= x.at && x.seen <= (first(later.map((y) => y.at)) ?? Infinity) ? x.seen : undefined;
      const look = seen !== undefined && (said === undefined || seen < said) ? seen : undefined;
      const near = look !== undefined && look - Math.max(x.at, x.out ?? 0) <= NEAR;
      return {
        host: x.host,
        at: x.at,
        from: who,
        ...(near ? { end: look, look: true as const } : said !== undefined ? { end: said } : look !== undefined ? { by: look } : {}),
        ...(no ? { no: `${who} ${no}` } : {}),
      };
    });
}

/**
 * The reports of one website as outages. One number is one outage, and so are reports that touch, or that fall into one
 * that was going on. A service without numbers that writes again while nothing said it was over only reminds: that is no
 * second outage, for a day.
 */
export function outagesOf(reports: Report[]): Outage[] {
  const out: (Outage & { nos: Set<string>; from: Set<string | undefined> })[] = [];
  for (const r of [...reports].sort((a, b) => a.at - b.at)) {
    const end = r.end && r.end >= r.at ? r.end : undefined;
    const joins = (x: (typeof out)[number]) => {
      // the same service gave it another number, and the word that the first is over came days later: the word was late
      const late = !!r.no && x.from.has(r.from) && !!x.end && x.end - x.at > DAY;
      if (x.end && !late) return r.at - Math.max(x.last, x.end) < SAME;
      return r.at - x.last < (r.no || x.nos.size || x.by || !x.from.has(r.from) ? SAME : DAY);
    };
    const own = out.find((x) => !!r.no && x.nos.has(r.no)), o = own ?? out.findLast(joins);
    if (!o) {
      out.push({ at: r.at, last: r.at, end, look: r.look, by: r.by, nos: new Set(r.no ? [r.no] : []), from: new Set([r.from]) });
      continue;
    }
    if (!own && !end && o.end && o.end < r.at) Object.assign(o, { end: undefined, look: undefined }); // down again, and nothing says until when
    o.last = Math.max(o.last, r.at);
    if (r.no) o.nos.add(r.no);
    o.from.add(r.from);
    if (r.by) o.by = Math.max(r.by, o.by ?? 0);
    if (end && end >= (o.end ?? 0)) Object.assign(o, { end, look: r.look });
  }
  return out.map(({ at, last, end, look, by }) => ({ at, last, ...(end ? { end, ...(look ? { look } : {}) } : by ? { by } : {}) })).reverse();
}

/** When an outage was over, as far as anyone knows: with no word at all, a day after its last report. */
const overAt = (o: Outage): number => o.end ?? o.by ?? o.last + DAY;
/** Is the last one still going on? Whatever became of its card: Done says that the owner knows, not that it is back. */
export const stillDown = (h: DownHabit, now: number): boolean => overAt(h.list[0]) > now;

/** The websites that keep going down: three times within the last seven days, and as often again since the owner said Done. */
export function downHabits(reports: Report[], done: Moments, now: number): DownHabit[] {
  return [...new Set(reports.map((r) => r.host))]
    .map((host) => ({ host, list: outagesOf(reports.filter((r) => r.host === host && r.at <= now && now - r.at < 30 * DAY)) }))
    .flatMap(({ host, list }) => {
      const fresh = list.filter((o) => now - o.at < WITHIN && o.at > (done[host] ?? 0));
      // what came before the week is part of the story when it hangs together with it
      return fresh.length >= ENOUGH ? [{ host, list: together(list) }] : [];
    })
    .sort((a, b) => b.list[0].at - a.list[0].at);
}
/** back until a whole week without one */
function together(list: Outage[]): Outage[] {
  const gap = list.findIndex((o, i) => i > 0 && list[i - 1].at - o.at >= WITHIN);
  return gap < 0 ? list : list.slice(0, gap);
}

/**
 * Told once, when the last outage is over: not again while it goes on like that, nor within a week of it. And only as
 * news: an outage that was over more than a day ago rings for nobody, whatever has become possible since.
 */
export const toTell = (list: DownHabit[], told: Moments, now: number): DownHabit[] =>
  list.filter((h) => {
    const over = overAt(h.list[0]), before = told[h.host] ?? 0;
    return over <= now && now - over < DAY && h.list[0].at > before && now - before >= WITHIN;
  });

const span = (ms: number) => {
  const min = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(min / 60), rest = min % 60;
  return min < 60 ? `${min} min` : h >= 48 ? `${Math.round(h / 24)} days` : rest && h < 10 ? `${h} h ${rest} min` : `${Math.round(min / 60)} h`;
};
const day = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const clock = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** "garden.example was reported down 6 times since Dec 30" */
export const habitTitle = (h: DownHabit): string => `${h.host} was reported down ${counted(h.list.length, "time")} since ${day(h.list[h.list.length - 1].at)}`;
/** How long, and the last one. */
export function habitSays(h: DownHabit, now: number): string {
  const known = h.list.flatMap((o) => (o.end ? [o.end - o.at] : [])).sort((a, b) => a - b), last = h.list[0];
  const low = span(known[0] ?? 0), high = span(known[known.length - 1] ?? 0);
  const long = !known.length ? "" : low === high ? `Each time for about ${low}` : `For ${low} to ${high} at a time, ${span(known.reduce((n, x) => n + x, 0))} in all`;
  const unsaid = h.list.length - known.length;
  const when = sameDay(last.at, now) ? `today at ${clock(last.at)}` : sameDay(last.at, now - DAY) ? `yesterday at ${clock(last.at)}` : `on ${day(last.at)} at ${clock(last.at)}`;
  return [long && unsaid ? `${long}, as far as it was said` : long, `The last one began ${when}${stillDown(h, now) ? ", and nothing says yet that it is over" : ""}`].filter(Boolean).map((s) => `${s}.`).join(" ");
}
/** One outage in the list: "Fri, Jan 1, 6:03 AM to 6:18 AM (15 min)" */
export function outageLine(o: Outage): string {
  const from = new Date(o.at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const then = (t: number) => `${sameDay(o.at, t) ? "" : `${day(t)}, `}${clock(t)}`;
  if (o.end) return `${from}, ${clock(o.at)} to ${then(o.end)} (${span(o.end - o.at)})`;
  return `${from}, ${clock(o.at)}, ${o.by ? `it answered again by ${then(o.by)}` : "no word on when it was back"}`;
}
/** To send to whoever hosts the website: every time, the oldest first, in the time zone of who copies it. */
export function habitText(h: DownHabit, zone: string): string {
  const looked = h.list.some((o) => o.look || o.by);
  return [
    `${habitTitle(h)}.`,
    `The times are those of the monitoring emails${looked ? ", and of looking at the website" : ""}${zone ? ` (time zone: ${zone})` : ""}:`,
    ...[...h.list].reverse().map((o) => `- ${outageLine(o)}`),
    "",
    "What does the server's log say about these times?",
  ].join("\n");
}
