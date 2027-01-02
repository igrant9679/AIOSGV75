import { pilotLines } from "./autopilotViewRules";
import { morningCarries, badStatus, isMorningBrief, standing, waitForBrief, weekOfWork, workedOn, workNotes, type BriefSchedule, type MorningNow } from "./morningRules";
import { markedText, type PointMarks } from "./briefPointRules";
import { runWaits } from "./scheduleRules";
import { newBetween } from "./whatsNew";
import { byNeed } from "./snoozeRules";

/**
 * Rule 238: what the morning message and the brief at its top are made from (lib/morningRules.ts has the words). Runs on
 * the master, which sends the message (lib/talosNotify.ts), tells the phone (lib/push.ts) and runs the schedules.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const DAY = 24 * 3_600_000;

/** Since when "since yesterday" counts: the last one sent, at most four days back (a brief on weekdays skips two). */
export const sinceLast = (at: number | undefined, now: number): number => (at && at > now - 4 * DAY && at < now - 3 * 3_600_000 ? at : now - DAY);

/** Everything as it is now: the Board's list, the machines, the sessions with their newest word. */
export async function morningNow(since: number, snapIn?: Any): Promise<{ facts: MorningNow; yours: number }> {
  const now = Date.now();
  const [snap, board, indexes, events] = await Promise.all([
    snapIn ?? import("./fleetSnapshot").then((m) => m.buildSnapshot()),
    import("./boardCache").then((m) => m.rebuildBoard()),
    import("./sessionIndex").then((m) => m.readAllIndexes()).catch(() => []),
    import("./sessionEvents").then((m) => m.eventsBetween(since, now + 60_000)).catch(() => []),
  ]);
  const rows = indexes.flatMap((x) => Object.values(x.rows).filter((r) => r.updatedAt >= since - 7 * DAY).map((r) => ({ ...r, machine: x.label })));
  const machines = (snap.machines ?? []) as Any[];
  return {
    yours: board.yours ?? 0,
    facts: {
      now,
      since,
      waiting: board.items.filter((i) => i.state === "waiting").sort(byNeed), // six of them are named: first what holds something up (rule 380)
      snoozed: board.items.filter((i) => i.state === "snoozed" && i.snooze?.was === "waiting"),
      worked: workedOn(rows, events, since),
      pilots: pilotLines([...new Map(board.items.flatMap((i) => (i.pilot ? [[i.pilot.id, i.pilot] as const] : []))).values()], now),
      news: newBetween(since, now).map((x) => x.title),
      machines: machines.map((m) => ({ host: m.host, label: m.label, online: m.online === true, lastSeenMinutesAgo: m.lastSeenMinutesAgo, whyOffline: m.whyOffline, health: m.health ?? [] })),
      // the Board leaves out a failure that a later try put right (rule 86)
      failed: board.items.filter((i) => i.state === "failed" && !["work", "levelup", "agent"].includes(i.kind)).slice(0, 12).map((i) => ({ machine: i.machine ?? "a machine", what: `${i.kindLabel} "${i.title.replace(/\s+/g, " ").slice(0, 100)}"`, error: i.detail?.replace(/\s+/g, " ").slice(0, 200) })),
      schedules: ((snap.schedules ?? []) as Any[]).filter((s) => s.enabled && (badStatus(s.lastStatus) || runWaits(s))).map((s) => ({ title: s.title, status: String(s.lastStatus).slice(0, 200) })),
      limited: machines.flatMap((m) => ((m.subscriptions ?? []) as Any[]).filter((x) => x.status === "limited").map((x) => `${x.tool} on ${m.label}`)),
      paused: snap.pause?.paused === true,
    },
  };
}

/** The sessions of the last `days` days, for a schedule that looks back over a week (lib/vault.ts recentNotesDigest). */
export async function weekWorked(days: number): Promise<string> {
  const since = Date.now() - days * DAY;
  const [indexes, events] = await Promise.all([import("./sessionIndex").then((m) => m.readAllIndexes()), import("./sessionEvents").then((m) => m.eventsBetween(since, Date.now() + 60_000)).catch(() => [])]);
  return weekOfWork(workedOn(indexes.flatMap((x) => Object.values(x.rows).filter((r) => r.updatedAt >= since - 7 * DAY).map((r) => ({ ...r, machine: x.label }))), events, since), since);
}

/** What a schedule that writes the morning brief gets in place of {{ops_digest}} and {{recent_notes}}. */
export async function briefFacts(): Promise<{ ops: string; notes: string }> {
  const { readMorning } = await import("./morningOnce");
  const { localDay } = await import("./talosNotify");
  const last = (await readMorning()).written;
  const { facts } = await morningNow(sinceLast(last?.at, Date.now()));
  return { ops: standing(facts), notes: workNotes(facts.worked, facts.since, last && last.day !== localDay(new Date()) ? { day: last.day, text: markedText(last.text, last.marks) } : null) };
}

/** The network's morning message: is it on, and does it go anywhere from here (rule 216)? Its time, else null. */
async function messageAt(): Promise<string | null> {
  const s = await (await import("./talosNotify")).readTalosSettings();
  if (!s.digest) return null;
  return (await import("./netAlerts").then((m) => m.onlyHomeTells()).catch(() => false)) ? null : s.digestAt;
}

/** Does this schedule write the brief at the top of the morning message? */
export async function writesBrief(s: BriefSchedule): Promise<boolean> {
  const at = await messageAt().catch(() => null);
  return at !== null && isMorningBrief(s, at);
}

/** Should the morning message (and the phone's note) wait a little longer for the brief? */
export async function briefComing(now: Date, digestAt: string): Promise<boolean> {
  try {
    const { localDay } = await import("./talosNotify");
    const today = localDay(now);
    const [schedules, m] = await Promise.all([import("./schedules").then((x) => x.listSchedules()), import("./morningOnce").then((x) => x.readMorning())]);
    return waitForBrief({ schedules, digestAt, now, today, writtenDay: m.written?.day });
  } catch {
    return false;
  }
}

/** Today's brief, for the message, the phone's note and the Inbox; null when there is none (yet). */
export async function todaysBrief(): Promise<{ text: string; at: number; marks?: PointMarks; looked?: import("./morningOnce").Looked } | null> {
  const [{ readMorning }, { localDay }] = await Promise.all([import("./morningOnce"), import("./talosNotify")]);
  const w = (await readMorning()).written;
  return w && w.day === localDay(new Date()) ? { text: w.text, at: w.at, ...(w.marks ? { marks: w.marks } : {}), ...(w.looked ? { looked: w.looked } : {}) } : null;
}

/**
 * Is a report made now at `atMinutes` said in the morning message instead of by itself? Only on the machine that sends
 * that message, only while today's hasn't gone out, and only when it follows within two hours.
 */
export async function inMorningMessage(atMinutes: number): Promise<boolean> {
  try {
    if (!(await import("./cluster").then((m) => m.isMasterNow()))) return false;
    const at = await messageAt();
    if (at === null || !morningCarries(atMinutes, at)) return false;
    const [{ readMorning }, { localDay }] = await Promise.all([import("./morningOnce"), import("./talosNotify")]);
    return (await readMorning()).digest?.day !== localDay(new Date());
  } catch {
    return false;
  }
}
