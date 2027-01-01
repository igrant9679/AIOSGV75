import os from "os";
import path from "path";
import { parseClaudeLimit } from "./accountUsage";
import { isLimitError } from "./fallbackPlan";
import { startMissionAwaited, type MissionStrategy } from "./missions";
import { isOnlyHere, putOff, stepFor, tookTooLong, tooLateText, waitsText, whyLater, type OwedRun, type RunMark } from "./owedRunRules";
import { mustRead, readStored, readStoredSync, replaceFileSync } from "./safeWrite";
import { pointless, retimes, type ScheduleChange, type Timing } from "./scheduleChangeRules";
import { isAuthExpired } from "./signInRules";
import { lastTelegramError, sendTelegram } from "./telegram";
import { recentNotesDigest, todayStamp } from "./vault";

/**
 * Prompt variables, expanded at run time:
 *   {{today}}        → YYYY-MM-DD
 *   {{recent_notes}} → the week's sessions and the notes changed in the last 7 days
 *   {{ops_digest}}   → usage/arena/evals/schedules/watchers operations summary
 * In a morning brief (`brief`, rule 238) the last two are how things stand this minute and what was worked on since the
 * last brief: a week's usage and the notes saved last told it nothing about today.
 */
export async function expandPromptVars(prompt: string, brief = false): Promise<string> {
  let out = prompt.replace(/\{\{today\}\}/g, todayStamp());
  if (brief && /\{\{(?:recent_notes|ops_digest)\}\}/.test(out)) {
    const facts = await import("./morning").then((m) => m.briefFacts()).catch((e: Error) => (console.warn(`[schedules] morning facts: ${e.message}`), null));
    if (facts) out = out.replace("{{ops_digest}}", () => facts.ops).replace("{{recent_notes}}", () => facts.notes);
  }
  if (out.includes("{{recent_notes}}")) {
    const digest = await recentNotesDigest();
    out = out.replace("{{recent_notes}}", () => digest);
  }
  if (out.includes("{{ops_digest}}")) {
    const { opsDigest } = await import("./ops");
    const digest = await opsDigest();
    out = out.replace("{{ops_digest}}", () => digest);
  }
  return out;
}

/**
 * Scheduled missions: recurring multi-agent runs that fire from the server's
 * background tick (see lib/scheduler.ts + instrumentation.ts). Results are
 * archived to the vault like any mission and can additionally be delivered to
 * Telegram through OpenClaw's message bridge.
 */
export type Frequency = "hourly" | "daily" | "weekdays" | "weekly";
export type Delivery = "vault" | "telegram";

export interface Schedule {
  id: string;
  title: string;
  prompt: string;
  strategy: MissionStrategy;
  agentIds: string[];
  synthesizerId?: string;
  freq: Frequency;
  /** "HH:MM" local time — used by daily and weekly */
  time: string;
  /** 0 (Sunday) … 6 — used by weekly */
  weekday?: number;
  deliver: Delivery;
  enabled: boolean;
  createdAt: number;
  lastRun?: number;
  lastStatus?: string;
  nextRun: number;
  /** a run that couldn't be done at its time and still will be (rule 323) */
  owed?: OwedRun;
  /** a run on its way, so that one a restart cut off is known for one */
  running?: RunMark;
}

const FILE = path.join(process.cwd(), "data", "schedules.json");

/**
 * No in-memory cache: the scheduler tick (instrumentation bundle) and the API
 * route (route bundle) are separate module instances, so the JSON file is the
 * single source of truth. What is being run right now they share (rule 1).
 */
const inFlight = ((globalThis as { __mcScheduleRuns?: Set<string> }).__mcScheduleRuns ??= new Set<string>());
/** this run of the server: a mark left by another one means that run was cut off */
const ME = `${process.pid}.${Math.round(performance.timeOrigin)}`;

async function load(): Promise<Schedule[]> {
  try {
    return (await readStored(FILE)) as Schedule[];
  } catch {
    return [];
  }
}

/**
 * Every change of the list: read, changed and saved in one go, with nothing in between. Two runs that ended together, the page, and
 * a backup's changes (lib/masterWatch.ts) could each write back a list without what the other had just saved.
 */
function change<T>(fn: (list: Schedule[]) => T): T {
  let list: Schedule[] = [];
  try {
    const raw: unknown = readStoredSync(FILE);
    if (Array.isArray(raw)) list = raw as Schedule[];
  } catch {
    mustRead(FILE); // none is an empty list; one that can't be read just now is told
  }
  const was = JSON.stringify(list, null, 2);
  const out = fn(list);
  const now = JSON.stringify(list, null, 2);
  if (now !== was) replaceFileSync(FILE, now);
  return out;
}
const changeOne = (id: string, fn: (s: Schedule) => void): boolean =>
  change((list) => {
    const s = list.find((x) => x.id === id);
    if (s) fn(s);
    return !!s;
  });

/** What came of a run: said even when the file is busy for a moment, or a run would seem to be on its way for ever. */
async function note(id: string, fn: (s: Schedule) => void): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      changeOne(id, fn);
      return;
    } catch (e) {
      if (i >= 5) return console.warn(`[schedules] what came of a run couldn't be noted: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, 2_000 * (i + 1)));
    }
  }
}

export function computeNextRun(s: Pick<Schedule, "freq" | "time" | "weekday">, from = Date.now()): number {
  const base = new Date(from);
  if (s.freq === "hourly") {
    const next = new Date(base);
    next.setMinutes(0, 0, 0);
    next.setHours(next.getHours() + 1);
    return next.getTime();
  }
  const [hh, mm] = (s.time || "09:00").split(":").map((n) => parseInt(n, 10));
  // Each day is asked for its own HH:MM. On the night the clocks go forward 2:30 doesn't exist and becomes 3:30; moving that on by a
  // day kept the 3:30, and the next day's run came an hour late.
  const on = (days: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, hh, mm);
  const fits = (d: Date) => s.freq === "daily" || (s.freq === "weekdays" ? d.getDay() > 0 && d.getDay() < 6 : d.getDay() === (s.weekday ?? 1));
  let days = 0;
  while (days < 8 && (!fits(on(days)) || on(days).getTime() <= from)) days++;
  return on(days).getTime();
}

export async function listSchedules(): Promise<Schedule[]> {
  return load();
}

let seq = 0;

export async function createSchedule(input: {
  title?: string;
  prompt: string;
  strategy: MissionStrategy;
  agentIds: string[];
  synthesizerId?: string;
  freq: Frequency;
  time: string;
  weekday?: number;
  deliver: Delivery;
}): Promise<Schedule> {
  const schedule: Schedule = {
    id: `sch-${Date.now().toString(36)}-${seq++}`,
    title: input.title?.trim() || input.prompt.slice(0, 60),
    prompt: input.prompt,
    strategy: input.strategy,
    agentIds: input.agentIds,
    synthesizerId: input.synthesizerId,
    freq: input.freq,
    time: input.time,
    weekday: input.weekday,
    deliver: input.deliver,
    enabled: true,
    createdAt: Date.now(),
    nextRun: computeNextRun(input),
  };
  change((list) => void list.push(schedule));
  return schedule;
}

export async function renameSchedule(id: string, title: string): Promise<boolean> {
  const t = title.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!t) return false;
  return changeOne(id, (s) => void (s.title = t));
}

/**
 * Rule 359: another time, day, place for its result or text. What it did so far, who runs it and whether it is on stay. Null: there is none of
 * that id. It answers with how the schedule stands now: somebody else may have changed another part of it a moment ago.
 */
export async function changeSchedule(id: string, c: ScheduleChange): Promise<({ nextRun: number } & Timing) | null> {
  let out: ({ nextRun: number } & Timing) | null = null;
  changeOne(id, (s) => {
    const no = pointless(s, c);
    if (no) throw Object.assign(new Error(no), { status: 400 });
    const other = retimes(s, c);
    Object.assign(s, c);
    if (s.freq === "weekly") s.weekday ??= 1; // as computeNextRun takes it
    if (other) {
      s.nextRun = computeNextRun(s);
      if (s.owed && s.owed.until > s.nextRun) {
        s.owed.until = s.nextRun; // what still waits never comes after the next one
        s.lastStatus = waitsText(s.owed, Date.now()); // it says until when
      }
    }
    out = { nextRun: s.nextRun, freq: s.freq, time: s.time, ...(s.weekday === undefined ? {} : { weekday: s.weekday }) };
  });
  return out;
}

export async function setEnabled(id: string, enabled: boolean): Promise<boolean> {
  return changeOne(id, (s) => {
    s.enabled = enabled;
    if (enabled) {
      s.nextRun = computeNextRun(s);
      if (!inFlight.has(id)) delete s.running; // left from before it was switched off
    } else if (s.owed) {
      delete s.owed; // switched off: what still waited doesn't come after all
      s.lastStatus = "switched off before it ran";
    }
  });
}

export async function deleteSchedule(id: string): Promise<void> {
  change((list) => {
    const i = list.findIndex((s) => s.id === id);
    if (i >= 0) list.splice(i, 1);
  });
}

export async function runScheduleNow(id: string): Promise<boolean> {
  const s = change((list) => list.find((x) => x.id === id));
  if (!s || inFlight.has(id)) return false;
  inFlight.add(id);
  void executeSchedule(s).finally(() => inFlight.delete(id));
  return true;
}

/** a scheduled report may take 10 minutes, not the usual 5: one Monday status went from 19 s to over 5 minutes in a week */
const SCHEDULE_TIMEOUT_MS = 10 * 60_000;

const usesClaude = (s: Schedule) => [...s.agentIds, s.synthesizerId].some((id) => id === "claude" || id === "auto");
const onlyClaude = (s: Schedule) => s.agentIds.length > 0 && s.agentIds.every((id) => id === "claude");
const thisMachine = async () => (await import("./cluster").then((m) => m.readConfig()).catch(() => null))?.label || os.hostname();

/** `due`: at its own time (or later, when it couldn't be then), not by Run now, which always answers by itself. */
interface Due {
  slot: number;
  owed?: OwedRun;
}
async function executeSchedule(s: Schedule, due?: Due): Promise<void> {
  const began = Date.now();
  const tries = (due?.owed?.tries ?? 0) + 1;
  const since = due?.owed?.since ?? began;
  /** put off (rule 323), or null: nothing to wait for, or it would come too late */
  const later = async (error: string): Promise<{ owed: OwedRun; lastStatus: string } | null> => {
    const signedOut = isAuthExpired(error);
    const kind = due && whyLater({ error, claude: usesClaude(s), signedOut, limit: isLimitError(error) });
    if (!kind) return null;
    const now = Date.now();
    const here = isOnlyHere(error) || due.owed?.here;
    const owed = putOff({ kind, now, slot: due.slot, since, tries, freq: s.freq, nextRun: computeNextRun(s, now), long: tookTooLong(error), ...(kind === "limit" ? { resetsAt: parseClaudeLimit(error, now).resetsAt } : {}), ...(kind === "signin" ? { where: await thisMachine(), here } : {}) });
    return owed && { owed, lastStatus: waitsText(owed, now) };
  };
  /** the brief's own time has passed for whoever waits for it, unless it is tried again in a moment (lib/morningRules.ts waitForBrief) */
  const settle = (r: { owed?: OwedRun; lastStatus: string }) =>
    note(s.id, (x) => {
      delete x.running;
      if (due || !/^mission failed|^error/.test(r.lastStatus)) delete x.owed;
      if (r.owed) x.owed = r.owed;
      if (r.owed?.kind !== "moment") x.lastRun = Date.now();
      // Run now didn't work either, and what waits still waits
      x.lastStatus = x.owed && !r.owed ? waitsText(x.owed, Date.now()) : r.lastStatus;
    });
  try {
    await note(s.id, (x) => {
      x.running = { by: ME, at: began, ...(due ? { slot: due.slot, since, tries } : {}) };
      if (due) delete x.owed;
    });
    const brief = await import("./morning").then((m) => m.writesBrief(s)).catch(() => false);
    const mission = await startMissionAwaited({
      title: `⏰ ${s.title}`,
      prompt: await expandPromptVars(s.prompt, brief),
      strategy: s.strategy,
      agentIds: s.agentIds,
      synthesizerId: s.synthesizerId,
      timeoutMs: SCHEDULE_TIMEOUT_MS,
      // what needs this machine isn't tried on another again
      ...(due?.owed?.here ? {} : { standIn: s.prompt }),
    });

    const finalText =
      mission.synthesis?.trim() ||
      mission.results.find((r) => r.status === "done" && r.text.trim())?.text.trim() ||
      "";

    let lastStatus: string;
    if (mission.status !== "done" || !finalText) {
      const errors = [mission.synthesisError, ...mission.results.map((r) => r.error)].filter((e): e is string => !!e);
      for (const e of errors) {
        const put = await later(e);
        if (put) return await settle(put);
      }
      // keep the reason — "mission failed" alone hid an expired CLI login for days
      lastStatus = errors[0] ? `mission failed: ${errors[0].replace(/\s+/g, " ").slice(0, 140)}` : "mission failed";
    } else if (brief && due && (await handOver(finalText))) {
      lastStatus = "in the morning message";
    } else if (s.deliver === "telegram") {
      const header = `🛰 Scheduled mission: ${s.title}\n\n`;
      const body = finalText.length > 3500 ? finalText.slice(0, 3500) + "\n…(full result in your vault)" : finalText;
      const sent = await sendTelegram(header + body, { url: "/schedule" });
      // the reason, so Health can say what went wrong (the console log is on that machine only)
      lastStatus = sent ? "delivered to Telegram" : `ran, but Telegram delivery failed: ${lastTelegramError() || "no reason given"}`;
    } else {
      lastStatus = "saved to vault";
    }
    const by = mission.results.find((r) => r.by)?.by;
    await settle({ lastStatus: by && finalText ? `${lastStatus} · written on ${by}` : lastStatus });
  } catch (e) {
    await settle({ lastStatus: `error: ${(e as Error).message.slice(0, 120)}` });
  }
}

/** Rule 238: today's brief goes out as the top of the morning message, unless that has gone out already. */
async function handOver(text: string): Promise<boolean> {
  try {
    const [{ noteWritten, readMorning }, { localDay }] = await Promise.all([import("./morningOnce"), import("./talosNotify")]);
    const today = localDay(new Date());
    const sent = (await readMorning()).digest?.day === today;
    await noteWritten(today, text); // the Inbox shows it either way
    return !sent;
  } catch {
    return false; // it can't be kept (no vault): the ordinary way
  }
}

/** Called by the background tick. Runs every enabled schedule that is due, and what couldn't be done at its time and can be now (rule 323). */
export async function checkDueSchedules(): Promise<void> {
  const now = Date.now();
  const step = (s: Schedule) => stepFor(s, { now, me: ME, busy: inFlight.has(s.id) });
  if (!(await load()).some(step)) return;
  const due = change((list) => {
    const out: { s: Schedule; due: Due }[] = [];
    for (const s of list) {
      const d = step(s);
      if (d?.do === "run") {
        if (!d.owed) {
          s.nextRun = computeNextRun(s, now); // advance first so a slow run can't double-fire
          delete s.owed;
          delete s.running;
        }
        out.push({ s: { ...s }, due: { slot: d.slot, ...(d.owed ? { owed: d.owed } : {}) } });
      } else if (d?.do === "clear") delete s[d.what];
      else if (d) {
        // cut off by a restart: once more; or it has waited for too long
        const m = s.running;
        const cut = d.do === "cut" && m?.slot ? putOff({ kind: "cut", now, slot: m.slot, since: m.since, tries: m.tries ?? 1, freq: s.freq, nextRun: s.nextRun }) : null;
        const gone = d.do === "late" ? s.owed! : { slot: m?.slot ?? now, since: m?.since ?? now, tries: m?.tries ?? 1, kind: "cut" as const, next: 0, until: now };
        delete s.running;
        delete s.owed;
        if (cut) s.owed = cut;
        else s.lastRun = now;
        s.lastStatus = cut ? waitsText(cut, now) : tooLateText(gone, now);
      }
    }
    return out;
  });
  for (const { s } of due) inFlight.add(s.id);
  await Promise.all(due.map(({ s, due }) => startDue(s, due).catch((e: Error) => console.warn(`[schedules] ${e.message}`)).finally(() => inFlight.delete(s.id))));
}

async function startDue(s: Schedule, due: Due): Promise<void> {
  if (!due.owed) {
    // rule 95: a slot a backup already ran while this machine was off isn't run again
    const { claimSlot } = await import("./masterWatch");
    const claim = await claimSlot(s.id, due.slot, s.title).catch(() => ({ ok: true as boolean, by: undefined as string | undefined }));
    if (!claim.ok) {
      const { backupRanText } = await import("./bridgeRules");
      return note(s.id, (x) => Object.assign(x, { lastRun: Date.now(), lastStatus: backupRanText(claim.by) }));
    }
  }
  // Claude is signed out and nobody else can write it: nothing is started in vain, it waits for the sign-in
  if (due.owed?.kind === "signin" || onlyClaude(s)) {
    const ready = await import("./standIn").then((m) => m.claudeReady(due.owed?.here)).catch(() => true);
    if (!ready) {
      if (due.owed?.kind === "signin") return; // as it says already
      const now = Date.now();
      const where = await thisMachine();
      const owed = putOff({ kind: "signin", now, slot: due.slot, since: due.owed?.since, tries: due.owed?.tries ?? 1, freq: s.freq, nextRun: s.nextRun, where });
      return note(s.id, (x) => {
        delete x.owed;
        if (owed) x.owed = { ...owed, next: 0 };
        Object.assign(x, { lastRun: now, lastStatus: owed ? waitsText(owed, now) : `mission failed: Claude is signed out on ${where}` });
      });
    }
  }
  await executeSchedule(s, due);
}
