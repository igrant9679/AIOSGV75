import { counted } from "./countWords";
import { matterOf, sameMatter, settles, type OverMark } from "./mailMatterRules";
import { addressOf, sameMail, type MailMark } from "./mailRules";

/**
 * Rule 358: a website that keeps going down is one matter, and nobody saw it as one. Each outage is a card that leaves by
 * itself once the website answers (rule 355), and a short one doesn't even ring: six in three days looked like none. Here
 * is which reports are one outage, when a website has had enough of them to be told about, and what is said. Pure
 * (scripts/test-outages.mjs); the emails are the mail agent's (lib/mailAgent.ts).
 */

/** An email that said a website is down, with when it was over, if anything said so. `no`: the number its service gave it. */
export interface Report { host: string; at: number; end?: number; no?: string }
export interface Outage { at: number; end?: number }
export interface DownHabit {
  host: string;
  /** the newest first */
  list: Outage[];
}
/** What the owner did about one, and when they were told. */
export type DownMarks = Record<string, { done?: number; told?: number }>;

const H = 3_600_000, DAY = 24 * H;
/** so many in so long is a habit */
const ENOUGH = 3, WITHIN = 7 * DAY;
/** the same outage reported twice: a second service, a second mailbox, a reminder */
const SAME = H / 2;

/**
 * The emails that said a website is down, each with its end: the first all-clear about the same matter, or Daedalus's own
 * look (`over`), whichever was earlier. Without a number, one that came after the next alarm belongs to that one.
 */
export function reportsOf(alarms: (MailMark & { host: string; over?: number })[], marks: OverMark[]): Report[] {
  const clear = marks.filter((o) => !o.amount);
  return alarms
    .filter((x) => !clear.some((o) => !o.looked && sameMail(o, x))) // an all-clear that was listed as an alarm (rule 354)
    .map((x) => {
      const m = matterOf(x.subject), no = /^[a-z]+ [a-z]*-?\d+$/.test(m) ? `${addressOf(x.from)} ${m}` : undefined;
      const next = no ? Infinity : Math.min(...alarms.filter((y) => y.at > x.at && y.host === x.host && sameMatter(x, y)).map((y) => y.at));
      const ends = [...clear.filter((o) => settles(o, x)).map((o) => o.at), x.over ?? 0].filter((t) => t >= x.at && t <= next);
      return { host: x.host, at: x.at, ...(ends.length ? { end: Math.min(...ends) } : {}), ...(no ? { no } : {}) };
    });
}

/**
 * The reports of one website as outages. One number is one outage, and so are reports that touch. A service without
 * numbers that writes again while nothing said it was over only reminds: that is no second outage, for a day.
 */
export function outagesOf(reports: Report[]): Outage[] {
  const out: (Outage & { nos: Set<string>; last: number })[] = [];
  for (const r of [...reports].sort((a, b) => a.at - b.at)) {
    const end = r.end && r.end >= r.at ? r.end : undefined;
    const joins = (x: (typeof out)[number]) => (r.no && x.nos.size ? r.at - x.at < SAME : x.end ? r.at - x.end < SAME : r.at - x.last < DAY);
    const o = out.find((x) => !!r.no && x.nos.has(r.no)) ?? out.findLast(joins);
    if (!o) {
      out.push({ at: r.at, end, nos: new Set(r.no ? [r.no] : []), last: r.at });
      continue;
    }
    o.last = r.at;
    if (r.no) o.nos.add(r.no);
    if (end) o.end = Math.max(end, o.end ?? 0);
  }
  return out.map(({ at, end }) => ({ at, ...(end ? { end } : {}) })).reverse();
}

/** The websites that keep going down: three times within the last seven days, and as often again since the owner said Done. */
export function downHabits(reports: Report[], marks: DownMarks, now: number): DownHabit[] {
  return [...new Set(reports.map((r) => r.host))]
    .map((host) => ({ host, list: outagesOf(reports.filter((r) => r.host === host && r.at <= now && now - r.at < 30 * DAY)) }))
    .flatMap(({ host, list }) => {
      const fresh = list.filter((o) => now - o.at < WITHIN && o.at > (marks[host]?.done ?? 0));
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

/** Told once: a website the owner heard about is not told again while it goes on, nor within a week of that. */
export const toTell = (list: DownHabit[], marks: DownMarks, now: number): DownHabit[] =>
  list.filter((h) => now - (marks[h.host]?.told ?? 0) >= WITHIN);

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
  return [long && unsaid ? `${long}, as far as it was said` : long, `The last report came ${when}`].filter(Boolean).map((s) => `${s}.`).join(" ");
}
/** One outage in the list: "Fri, Jan 1, 6:03 AM to 6:18 AM (15 min)" */
export function outageLine(o: Outage): string {
  const from = new Date(o.at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  if (!o.end) return `${from}, ${clock(o.at)}, no word on when it was back`;
  return `${from}, ${clock(o.at)} to ${sameDay(o.at, o.end) ? "" : `${day(o.end)}, `}${clock(o.end)} (${span(o.end - o.at)})`;
}
/** To send to whoever hosts the website: every time, the oldest first, in the time zone of who copies it. */
export function habitText(h: DownHabit, zone: string): string {
  return [
    `${habitTitle(h)}.`,
    `The times are those of the monitoring emails${zone ? ` (time zone: ${zone})` : ""}:`,
    ...[...h.list].reverse().map((o) => `- ${outageLine(o)}`),
    "",
    "What does the server's log say about these times?",
  ].join("\n");
}
