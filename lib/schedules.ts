import fs from "fs/promises";
import path from "path";
import { startMissionAwaited, type MissionStrategy } from "./missions";
import { lastTelegramError, sendTelegram } from "./telegram";
import { recentNotesDigest, todayStamp } from "./vault";
import { readStored, readToChange, replaceFile } from "./safeWrite";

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
}

const FILE = path.join(process.cwd(), "data", "schedules.json");

/**
 * No in-memory cache: the scheduler tick (instrumentation bundle) and the API
 * route (route bundle) are separate module instances, so the JSON file is the
 * single source of truth. Every operation is read-modify-write.
 */
const inFlight = new Set<string>();

async function load(): Promise<Schedule[]> {
  try {
    return (await readStored(FILE)) as Schedule[];
  } catch {
    return [];
  }
}

const loadToChange = async (): Promise<Schedule[]> => (await readToChange(FILE)) ?? [];

async function save(schedules: Schedule[]): Promise<void> {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await replaceFile(FILE, JSON.stringify(schedules, null, 2));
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
  const next = new Date(base);
  next.setHours(hh, mm, 0, 0);
  if (s.freq === "daily") {
    if (next.getTime() <= from) next.setDate(next.getDate() + 1);
    return next.getTime();
  }
  if (s.freq === "weekdays") {
    // Mon–Fri. Roll forward a day at a time rather than computing an offset:
    // it handles "it's Friday evening" and "it's Saturday" identically and is
    // obviously correct at a glance.
    if (next.getTime() <= from) next.setDate(next.getDate() + 1);
    while (next.getDay() === 0 || next.getDay() === 6) next.setDate(next.getDate() + 1);
    return next.getTime();
  }
  // weekly
  const wd = s.weekday ?? 1;
  let delta = (wd - next.getDay() + 7) % 7;
  if (delta === 0 && next.getTime() <= from) delta = 7;
  next.setDate(next.getDate() + delta);
  return next.getTime();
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
  const schedules = await loadToChange();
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
  schedules.push(schedule);
  await save(schedules);
  return schedule;
}

export async function renameSchedule(id: string, title: string): Promise<boolean> {
  const t = title.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!t) return false;
  const schedules = await loadToChange();
  const s = schedules.find((x) => x.id === id);
  if (!s) return false;
  s.title = t;
  await save(schedules);
  return true;
}

export async function setEnabled(id: string, enabled: boolean): Promise<boolean> {
  const schedules = await loadToChange();
  const s = schedules.find((x) => x.id === id);
  if (!s) return false;
  s.enabled = enabled;
  if (enabled) s.nextRun = computeNextRun(s);
  await save(schedules);
  return true;
}

export async function deleteSchedule(id: string): Promise<void> {
  await save((await loadToChange()).filter((s) => s.id !== id));
}

export async function runScheduleNow(id: string): Promise<boolean> {
  const s = (await loadToChange()).find((x) => x.id === id);
  if (!s || inFlight.has(id)) return false;
  void executeSchedule(s);
  return true;
}

async function patchSchedule(id: string, patch: Partial<Schedule>): Promise<void> {
  const schedules = await load();
  const s = schedules.find((x) => x.id === id);
  if (!s) return;
  Object.assign(s, patch);
  await save(schedules);
}

/** a scheduled report may take 10 minutes, not the usual 5: one Monday status went from 19 s to over 5 minutes in a week */
const SCHEDULE_TIMEOUT_MS = 10 * 60_000;

/** `due`: at its own time, not by Run now (which always answers by itself). */
async function executeSchedule(s: Schedule, due = false): Promise<void> {
  if (inFlight.has(s.id)) return;
  inFlight.add(s.id);
  try {
    const brief = await import("./morning").then((m) => m.writesBrief(s)).catch(() => false);
    const mission = await startMissionAwaited({
      title: `⏰ ${s.title}`,
      prompt: await expandPromptVars(s.prompt, brief),
      strategy: s.strategy,
      agentIds: s.agentIds,
      synthesizerId: s.synthesizerId,
      timeoutMs: SCHEDULE_TIMEOUT_MS,
    });

    const finalText =
      mission.synthesis?.trim() ||
      mission.results.find((r) => r.status === "done" && r.text.trim())?.text.trim() ||
      "";

    let lastStatus: string;
    if (mission.status !== "done" || !finalText) {
      // keep the reason — "mission failed" alone hid an expired CLI login for days
      const why = mission.synthesisError ?? mission.results.find((r) => r.error)?.error;
      lastStatus = why ? `mission failed: ${why.replace(/\s+/g, " ").slice(0, 140)}` : "mission failed";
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
    await patchSchedule(s.id, { lastRun: Date.now(), lastStatus });
  } catch (e) {
    await patchSchedule(s.id, { lastRun: Date.now(), lastStatus: `error: ${(e as Error).message.slice(0, 120)}` });
  } finally {
    inFlight.delete(s.id);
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

/** Called by the background tick. Fires every enabled schedule that is due. */
export async function checkDueSchedules(): Promise<void> {
  const schedules = await load();
  const now = Date.now();
  let changed = false;
  const due: { s: Schedule; slot: number }[] = [];
  for (const s of schedules) {
    if (!s.enabled || s.nextRun > now || inFlight.has(s.id)) continue;
    const slot = s.nextRun;
    s.nextRun = computeNextRun(s, now); // advance first so a slow run can't double-fire
    changed = true;
    due.push({ s, slot });
  }
  if (changed) await save(schedules);
  // rule 95: a slot a backup already ran while this machine was off isn't run again
  const { claimSlot } = await import("./masterWatch");
  for (const { s, slot } of due) {
    const claim = await claimSlot(s.id, slot, s.title).catch(() => ({ ok: true as boolean, by: undefined as string | undefined }));
    if (claim.ok) void executeSchedule(s, true);
    else await patchSchedule(s.id, { lastRun: Date.now(), lastStatus: (await import("./bridgeRules")).backupRanText(claim.by) });
  }
}
