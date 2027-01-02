import fsp from "fs/promises";
import path from "path";
import { readStored, replaceFile } from "./safeWrite";
import { didntFinish } from "./plainAlertRules";
import { toolLabel } from "./sessionTools";
import { isAuthExpired } from "./signInRules";

/**
 * Telegram notifications for the owner (rule 47, step 4): what needs them or finished, as it happens,
 * plus a morning digest; quiet hours hold the alerts for the digest. Sent by the MASTER (the machine
 * that sends Mission Control's Telegram messages), from the fleet snapshot, every two minutes. Each event
 * is sent once (data/talos-notify-state.json); on the first pass everything already there is only
 * remembered, so switching it on doesn't flood the chat. Approvals and health problems are left out
 * because Mission Control already sends those.
 *
 * Settings (data/talos.json, this machine): notifications, quiet hours, digest time, Telegram failover.
 */

type Any = any;
const DATA = path.join(process.cwd(), "data");
const SETTINGS = path.join(DATA, "talos.json");
const STATE = path.join(DATA, "talos-notify-state.json");

export interface TalosSettings {
  notify: boolean;
  quietFrom: string;
  quietTo: string;
  digest: boolean;
  digestAt: string;
  events: { results: boolean; failures: boolean; permissions: boolean; levelup: boolean; offline: boolean; limits: boolean };
  /** step 5: this machine takes over the Telegram gateway if the primary goes quiet (lib/telegramFailover.ts) */
  failover: { enabled: boolean; primaryHost: string; minutes: number };
}
const DEFAULTS: TalosSettings = {
  notify: true,
  quietFrom: "22:00",
  quietTo: "07:00",
  digest: true,
  digestAt: "08:00",
  events: { results: true, failures: true, permissions: true, levelup: true, offline: true, limits: true },
  failover: { enabled: false, primaryHost: "", minutes: 10 },
};
const hhmm = (v: unknown, d: string) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);

export async function readTalosSettings(): Promise<TalosSettings> {
  try {
    const j = await readStored(SETTINGS);
    return {
      notify: j.notify !== false,
      quietFrom: hhmm(j.quietFrom, DEFAULTS.quietFrom),
      quietTo: hhmm(j.quietTo, DEFAULTS.quietTo),
      digest: j.digest !== false,
      digestAt: hhmm(j.digestAt, DEFAULTS.digestAt),
      events: { ...DEFAULTS.events, ...Object.fromEntries(Object.entries(j.events ?? {}).filter(([k, v]) => k in DEFAULTS.events && typeof v === "boolean")) },
      failover: { enabled: j.failover?.enabled === true, primaryHost: typeof j.failover?.primaryHost === "string" ? j.failover.primaryHost.slice(0, 80) : "", minutes: Math.min(60, Math.max(3, Number(j.failover?.minutes) || 10)) },
    };
  } catch {
    return JSON.parse(JSON.stringify(DEFAULTS));
  }
}
export async function saveTalosSettings(patch: Any): Promise<TalosSettings> {
  const cur = await readTalosSettings();
  const next: TalosSettings = {
    notify: typeof patch.notify === "boolean" ? patch.notify : cur.notify,
    quietFrom: hhmm(patch.quietFrom, cur.quietFrom),
    quietTo: hhmm(patch.quietTo, cur.quietTo),
    digest: typeof patch.digest === "boolean" ? patch.digest : cur.digest,
    digestAt: hhmm(patch.digestAt, cur.digestAt),
    events: { ...cur.events, ...Object.fromEntries(Object.entries(patch.events ?? {}).filter(([k, v]) => k in DEFAULTS.events && typeof v === "boolean")) },
    failover: {
      enabled: typeof patch.failover?.enabled === "boolean" ? patch.failover.enabled : cur.failover.enabled,
      primaryHost: typeof patch.failover?.primaryHost === "string" ? patch.failover.primaryHost.slice(0, 80) : cur.failover.primaryHost,
      minutes: patch.failover?.minutes !== undefined ? Math.min(60, Math.max(3, Number(patch.failover.minutes) || 10)) : cur.failover.minutes,
    },
  };
  await fsp.mkdir(DATA, { recursive: true });
  await replaceFile(SETTINGS, JSON.stringify(next, null, 2));
  return next;
}

// ─── pure parts (tested by scripts/test-talos.mjs) ───

const mins = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
/** Is local time `now` inside quiet hours (which may wrap past midnight)? */
export function inQuiet(now: Date, from: string, to: string): boolean {
  const m = now.getHours() * 60 + now.getMinutes(), a = mins(from), b = mins(to);
  return a === b ? false : a < b ? m >= a && m < b : m >= a || m < b;
}

/** This machine's local date, YYYY-MM-DD: the digest's day is the owner's day, not UTC's (rule 176). */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/**
 * Rule 176: the day a state file written before the fix sent its digest. It kept the UTC date, which made the
 * "morning" digest go out at 19:00 Eastern (00:00 UTC) every day; such a send belongs to the local day of
 * that UTC midnight, so the next morning's digest is neither skipped nor sent twice.
 */
export function migratedDay(utcDay: string | undefined): string | undefined {
  if (!utcDay || !/^\d{4}-\d{2}-\d{2}$/.test(utcDay)) return undefined;
  const t = Date.parse(`${utcDay}T00:00:00Z`);
  return Number.isFinite(t) ? localDay(new Date(t)) : undefined;
}
/** Rule 176: a digest Telegram refused is tried again after this long, at most DIGEST_TRIES times a day. */
export const DIGEST_RETRY_MS = 30 * 60_000;
export const DIGEST_TRIES = 4;
export interface DigestTries { day: string; n: number; at: number }
/**
 * Is the morning digest due now? Not twice a day, not in quiet hours, not before its time, never from a
 * snapshot that read no machines ("0 of 0 up" means this machine couldn't read the group: SabineDELL7740
 * tried 104 times on 15 Dec), and after a refusal only every DIGEST_RETRY_MS, DIGEST_TRIES times a day.
 */
export function digestDue(o: { now: Date; lastDigest?: string; digestAt: string; quiet: boolean; machines: number; tries?: DigestTries }): boolean {
  const today = localDay(o.now);
  if (o.lastDigest === today || o.quiet || o.machines < 1) return false;
  if (o.now.getHours() * 60 + o.now.getMinutes() < mins(o.digestAt)) return false;
  const t = o.tries?.day === today ? o.tries : null;
  return !(t && (t.n >= DIGEST_TRIES || o.now.getTime() - t.at < DIGEST_RETRY_MS));
}

export interface TalosEvent { key: string; text: string }
/** OneDrive often runs a few minutes late on a busy machine and catches up by itself: tell the owner only past this. */
export const SYNC_ALERT_MIN = 30;
/**
 * Rule 237: where self-healing looks after OneDrive (rule 173: a restart after 20 minutes, judged 30 minutes later, and
 * the owner is told when that didn't help), "start OneDrive there" half-way through is a job nobody has to do. Said only
 * when it is this late and self-healing itself has said nothing (it couldn't restart it there).
 */
export const SYNC_HEAL_MIN = 120;
/**
 * Rule 280: a machine that was off comes back with an old heartbeat file, and its OneDrive needs a moment to bring a new
 * one. The time it was off is not time without sync: on 28, 29 and 30 December each "hasn't synced for 5616 minutes" was a
 * machine that had just been switched on. So the lateness counts from when this machine first saw it on AND late, without
 * a break in looking (LATE_GAP_MS).
 */
export type LateSeen = Record<string, { since: number; at: number }>;
const LATE_GAP_MS = 15 * 60_000;
export function lateSeen(machines: Any[], prev: LateSeen, now: number): { late: LateSeen; machines: Any[] } {
  const late: LateSeen = {};
  const out = machines.map((m) => {
    if (!m.oneDriveNotSyncing || !m.host) return m;
    const p = prev[m.host];
    const since = p && now - p.at < LATE_GAP_MS ? p.since : now;
    late[m.host] = { since, at: now };
    return typeof m.syncLagMinutes === "number" ? { ...m, syncLagMinutes: Math.min(m.syncLagMinutes, Math.round((now - since) / 60_000)) } : m;
  });
  return { late, machines: out };
}
/** Events that are waiting items on the Board as well: the Inbox's alert (lib/push.ts inboxPushTick) tells a phone. */
export const inInbox = (key: string) => /^(perm|review|lu):/.test(key);

/** The events a snapshot holds (each with a stable key, so it is sent once). */
export function eventsFrom(snap: Any, s: TalosSettings, now = Date.now(), healing: { on: boolean; told: string[] } = { on: false, told: [] }): TalosEvent[] {
  const out: TalosEvent[] = [];
  const e = s.events;
  for (const w of snap.work ?? []) {
    if (e.results) for (const t of w.review ?? []) out.push({ key: `review:${t.id}`, text: `✅ Ready for your review: ${t.title} (${t.who}${t.repo && t.repo !== "levelup" ? ` · ${t.repo}` : ""})` });
    if (e.levelup) for (const t of w.levelupWaitingApproval ?? []) out.push({ key: `lu:${t.id}`, text: `🗂 LevelUp hand-off waiting for your approval: ${t.title}${t.who && t.who !== "nobody" ? ` (plan: ${t.who})` : ""}. Reply "approve it" or open LevelUp → Fleet.` });
  }
  if (e.failures) for (const j of snap.jobs?.failedLast24h ?? []) out.push({ key: `fail:${j.id}`, text: `⚠️ ${didntFinish({ ...j, ...(isAuthExpired(j.error) ? { signedOut: toolLabel(j.tool) } : {}) })}` });
  if (e.permissions) for (const p of snap.permissionPrompts ?? []) out.push({ key: `perm:${p.host}:${p.id}`, text: `🔐 ${p.session ? `“${p.session}”` : "An AI"} on ${p.machine} asks permission${p.project ? ` in ${p.project}` : ""}: ${p.what}. Reply allow or deny.` });
  if (e.offline)
    for (const m of snap.machines ?? []) {
      if (m.oneDriveNotSyncing) {
        // rule 189: only a real stop (its file SYNC_ALERT_MIN+ late), with the real time; a lag of a few minutes is not news
        if ((m.syncLagMinutes ?? 0) >= (healing.on ? SYNC_HEAL_MIN : SYNC_ALERT_MIN) && !(healing.on && healing.told.includes(m.host))) out.push({ key: `sync:${m.host}:${new Date(now).toISOString().slice(0, 10)}`, text: `☁️ ${m.label} is on, but its OneDrive hasn't synced for ${m.syncLagMinutes} minutes. Start or resume OneDrive there.` });
      }
      else if (!m.online && (m.lastSeenMinutesAgo ?? 0) >= 10) out.push({ key: `off:${m.host}:${Math.floor((now - (m.lastSeenMinutesAgo ?? 0) * 60000) / 3600000)}`, text: `📴 ${m.label} has been offline for ${m.lastSeenMinutesAgo} minutes.${m.whyOffline ? ` ${m.whyOffline}` : ""}` });
    }
  if (e.limits)
    for (const m of snap.machines ?? [])
      for (const sub of m.subscriptions ?? [])
        if (sub.status === "limited") out.push({ key: `limit:${m.host}:${sub.tool}:${sub.resetsAt ?? ""}`, text: `⏳ ${sub.tool} hit its limit on ${m.label}${sub.resetsAt ? `; resets ${new Date(sub.resetsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}.` });
  return out;
}

// ─── the tick (master only, scheduler instance) ───

interface NotifyState { seeded: boolean; seen: Record<string, number>; held: string[]; lastDigest?: string; localDays?: boolean; digestTries?: DigestTries; /** rule 280: machines seen on with a late OneDrive, since when */ late?: LateSeen }
async function readState(): Promise<NotifyState> {
  try {
    const j = await readStored(STATE);
    const tries = j.digestTries && typeof j.digestTries.day === "string" ? { day: j.digestTries.day, n: Number(j.digestTries.n) || 0, at: Number(j.digestTries.at) || 0 } : undefined;
    // rule 176: a state written before local days kept a UTC date; read it as the local day it stood for
    return { seeded: !!j.seeded, seen: j.seen ?? {}, held: Array.isArray(j.held) ? j.held : [], lastDigest: j.localDays ? j.lastDigest : migratedDay(j.lastDigest), localDays: true, digestTries: tries, late: j.late && typeof j.late === "object" ? j.late : {} };
  } catch {
    return { seeded: false, seen: {}, held: [], localDays: true };
  }
}
async function writeState(s: NotifyState) {
  const cut = Date.now() - 14 * 24 * 3600e3;
  s.seen = Object.fromEntries(Object.entries(s.seen).filter(([, t]) => t > cut));
  s.held = s.held.slice(-40);
  s.localDays = true; // rule 176: lastDigest is a LOCAL day from now on
  await fsp.mkdir(DATA, { recursive: true });
  await replaceFile(STATE, JSON.stringify(s));
}

/** Does self-healing look after OneDrive, and about which machines has it told the owner in the last day? */
async function healingOneDrive(now: number): Promise<{ on: boolean; told: string[] }> {
  try {
    const [{ readHealSettings, readHeal }, { healAllowed }] = await Promise.all([import("./selfHeal"), import("./selfHealRules")]);
    const told = Object.entries(readHeal().track.told).filter(([k, t]) => k.startsWith("onedrive:") && now - t < 24 * 3_600_000).map(([k]) => k.slice(9));
    return { on: healAllowed(readHealSettings(), "onedrive"), told };
  } catch {
    return { on: false, told: [] };
  }
}

/**
 * Rule 238: the morning message. The phone's copy is the Inbox's own brief note (lib/push.ts, the same minute), so this
 * is the Telegram one; with alerts on a phone there is no Telegram copy, and the whole text is in the Inbox.
 */
async function sendMorning(snap: Any, held: string[]): Promise<boolean> {
  const [{ telegramTakes, sendTelegram }, morning, { morningMessage }, { readMorning }] = await Promise.all([import("./telegram"), import("./morning"), import("./morningRules"), import("./morningOnce")]);
  // what was held through the quiet hours isn't in the Inbox's brief: it still has to be said
  if (!(await telegramTakes({ pushed: true }))) return held.length ? sendTelegram(`While it was quiet:\n${held.slice(-10).join("\n")}`) : true;
  const { facts, yours } = await morning.morningNow(morning.sinceLast((await readMorning()).digest?.at, Date.now()), snap);
  const agents = (await import("./agentWaiting").then((m) => m.agentDayView()).catch(() => null))?.lines ?? [];
  const elsewhere = await Promise.all([import("./netWaits"), import("./netWaitsRules")])
    .then(async ([n, r]) => (await n.waitsElsewhere()).map((w) => `${w.name}: ${r.waitsSay(w)}`))
    .catch(() => []);
  return sendTelegram(morningMessage({ ...facts, written: (await morning.todaysBrief())?.text, agents, yours, held, elsewhere }), { pushed: true });
}

let busy = false;
let lastRun = 0;
export async function talosNotifyTick(): Promise<void> {
  if (busy || Date.now() - lastRun < 110_000) return;
  busy = true;
  lastRun = Date.now();
  try {
    // the master sends (it holds the bot token). Rule 176: the same test as every other master duty, and a
    // machine that can't tell is not the master: a failed read here let a workstation send all afternoon.
    const { isMasterNow, readConfig } = await import("./cluster");
    if (!(await isMasterNow().catch(() => false))) return;
    const grouped = (await readConfig()).enabled; // a lone machine's snapshot lists no machines, by design
    const settings = await readTalosSettings();
    if (!settings.notify && !settings.digest) return;
    const { buildSnapshot } = await import("./fleetSnapshot");
    const { sendTelegram } = await import("./telegram");
    const snap = await buildSnapshot();
    const state = await readState();
    const now = new Date();
    const quiet = inQuiet(now, settings.quietFrom, settings.quietTo);
    // rule 215: cut off (or just back) this machine sees everyone as offline, so it says nothing about that; a machine
    // that keeps dropping off is said once as a pattern instead of every hour
    const [{ mayJudgeOthers }, { foldDrops }, { sentToday, noteSent }] = await Promise.all([import("./steady"), import("./steadyRules"), import("./morningOnce")]);
    const steady = !grouped || (await mayJudgeOthers());
    const seen = lateSeen(snap.machines ?? [], state.late ?? {}, now.getTime());
    state.late = seen.late;
    const names = Object.fromEntries((snap.machines ?? []).map((m: Any) => [m.host, m.label]));
    // an update that a rollout sent: the rollout's end says who didn't update (one failure rang the phone twice in 12 seconds,
    // 2026-12-31). Counted as told for good, or it would ring when the next rollout takes this one's place
    const sent = await Promise.all([import("./rollout"), import("./rolloutRules")]).then(([a, b]) => b.rolloutJobs(a.readRollout()), () => []);
    for (const id of sent) state.seen[`fail:${id}`] ??= now.getTime();
    const fresh = foldDrops(eventsFrom({ ...snap, machines: seen.machines }, settings, now.getTime(), await healingOneDrive(now.getTime())).filter((ev) => steady || !ev.key.startsWith("off:")), state.seen, names, localDay(now), now.getTime()).filter((ev) => !state.seen[ev.key]);
    for (const ev of fresh) state.seen[ev.key] = Date.now();
    if (state.seeded && settings.notify && fresh.length) {
      if (quiet) state.held.push(...fresh.map((f) => f.text));
      else {
        const say = (evs: TalosEvent[]) => (evs.length > 6 ? `${evs.slice(0, 6).map((f) => f.text).join("\n")}\n…and ${evs.length - 6} more. Ask me for the rest.` : evs.map((f) => f.text).join("\n"));
        // rule 219: what the Inbox's own alert says too gets no second phone copy (each permission prompt came twice)
        const [inbox, rest] = [fresh.filter((f) => inInbox(f.key)), fresh.filter((f) => !inInbox(f.key))];
        if (rest.length) await sendTelegram(say(rest));
        if (inbox.length) await sendTelegram(say(inbox), { pushed: true, exact: inbox.some((f) => f.key.startsWith("perm:")) });
      }
    }
    state.seeded = true;
    const today = localDay(now);
    // rule 215: another machine was master this morning and sent it (WINAI5 sent a second one at 11:19 on 25 Dec)
    if (grouped && state.lastDigest !== today && (await sentToday("digest", today))) state.lastDigest = today;
    // rule 216: with no phone or Telegram here, the owner reads their own network's morning summary; don't try four times
    if (settings.digest && state.lastDigest !== today && (await import("./netAlerts").then((m) => m.onlyHomeTells()).catch(() => false))) {
      state.lastDigest = today;
      state.held = [];
    }
    const morning = await import("./morning");
    if (settings.digest && digestDue({ now, lastDigest: state.lastDigest, digestAt: settings.digestAt, quiet, machines: grouped ? (snap.machines ?? []).length : 1, tries: state.digestTries })) {
      // rule 238: one message, with the brief a schedule is writing at this very moment at its top
      if (await morning.briefComing(now, settings.digestAt)) return void (await writeState(state));
      if (await sendMorning(snap, state.held)) {
        state.lastDigest = today;
        state.held = [];
        state.digestTries = undefined;
        await noteSent("digest", today); // a lone machine too: a brief written later must not wait for it (lib/schedules.ts handOver)
      } else {
        const n = state.digestTries?.day === today ? state.digestTries.n + 1 : 1;
        state.digestTries = { day: today, n, at: Date.now() };
        if (n >= DIGEST_TRIES) console.warn(`[talos] Telegram refused the morning digest ${n} times today; it is tried again tomorrow`);
      }
    } else if (!quiet && state.held.length && settings.notify && state.lastDigest === today) {
      await sendTelegram(`While it was quiet:\n${state.held.slice(-10).join("\n")}`);
      state.held = [];
    }
    await writeState(state);
  } catch (e) {
    console.warn("[talos] notify:", (e as Error).message);
  } finally {
    busy = false;
  }
}
