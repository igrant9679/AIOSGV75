/**
 * Why a machine went quiet (rule 131). Pure, client-safe: tested by scripts/test-restarts.mjs.
 *
 * Idris-2 and Sabine-1 both went silent at 09:58 on 2026-12-09; Idris-2 turned out to have restarted, found only by
 * asking it for its uptime by hand, and nothing said why. Windows writes the reason in its System log: a planned
 * restart or shutdown (User32 1074: the program that asked, the reason, the user), a clean stop and start
 * (Kernel-General 13 / 12), a stop without shutting down (no 13 before the next 12; Kernel-Power 41 at the next
 * start, with the stop code of a crash or the time the power button was held), a crash (WER 1001), sleep and wake
 * (Kernel-Power 42 / Power-Troubleshooter 1). Each machine reads its own (lib/restarts.ts) and carries the result
 * in its heartbeat, so a machine that comes back says why it was gone.
 */

/** One event as lib/restarts.ts reads it: time (ms), id, short provider, the event's own fields as strings. */
export interface RawEvent {
  t: number;
  id: number;
  p: string;
  a?: string[];
}

export type DownKind = "restart" | "shutdown" | "unexpected" | "crash" | "sleep";

/** One time the machine was down (or asleep). */
export interface Down {
  kind: DownKind;
  /** when it went down: known for planned stops and sleep, not for a stop without shutting down */
  at?: number;
  /** when it was running again */
  back: number;
  /** the program that asked for a planned restart / shutdown (file name only) */
  by?: string;
  /** the account that asked (name only, no domain); left out for the system */
  user?: string;
  /** Windows' reason line for a planned one, when it says something */
  reason?: string;
  /** a crash's stop code, "0x0000009f" */
  code?: string;
  /** a stop without shutting down while the power button was held */
  button?: boolean;
  /** a sleep that began this many seconds after the machine lost mains power (a power cut or an unplug) */
  unpluggedS?: number;
  /** Windows' own reason for a sleep: "idle" (its sleep timer), "app" (a program asked), "button" (power button or lid) */
  why?: SleepWhy;
  /** mains power came back while it slept: when (it slept on until `back`) */
  powerBack?: number;
}

export type SleepWhy = "idle" | "app" | "button";
/** Kernel-Power 42's Reason field (its third), as Windows numbers it. */
const SLEEP_WHY: Record<string, SleepWhy> = { "0": "button", "4": "app", "7": "idle" };
/** A sleep this soon after losing mains power is the power loss's doing. */
export const UNPLUG_SLEEP_S = 120;

export interface PowerInfo {
  /** when the machine last read its log */
  readAt: number;
  /** when Windows last started */
  bootAt?: number;
  /** newest last, at most MAX_DOWNS, over the last DOWN_DAYS days */
  downs: Down[];
}

export const MAX_DOWNS = 20;
export const DOWN_DAYS = 14;

const short = (s: unknown, n = 120) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : "");
const fileName = (p: string) => {
  const noHost = p.replace(/\s*\([^)]*\)\s*$/, ""); // "...\StartMenuExperienceHost.exe (MSI)"
  return noHost.split(/[\\/]/).pop()?.slice(0, 80) || undefined;
};
const userName = (u: string) => {
  const n = u.split("\\").pop()?.trim() ?? "";
  return !n || /^(system|local service|network service)$/i.test(n) || /^NT AUTHORITY/i.test(u) || n.endsWith("$") ? undefined : n.slice(0, 40);
};
/** "Other (Unplanned)" and friends say nothing */
const usefulReason = (r: string) => (r && !/^other\b|no title for this reason|^\s*$/i.test(r) ? r.slice(0, 100) : undefined);
const hexCode = (s: unknown) => {
  const m = typeof s === "string" ? s.match(/0x[0-9a-f]+/i) : null;
  if (!m) return undefined;
  const n = parseInt(m[0], 16);
  return Number.isFinite(n) && n > 0 ? `0x${n.toString(16).padStart(8, "0")}` : undefined;
};

/** The times the machine went down and came back, from its System log events (any order). */
export function downsFrom(events: RawEvent[], now = Date.now()): Down[] {
  const ev = events.filter((e) => e && Number.isFinite(e.t) && Number.isFinite(e.id) && typeof e.p === "string").sort((x, y) => x.t - y.t);
  const out: Down[] = [];
  let segStart = 0; // index of the first event after the previous start
  let sleepAt: number | undefined;
  let sleepEv: RawEvent | undefined;
  let batteryAt: number | undefined; // when it last moved to battery (Kernel-Power 105, AcOnline false)
  let sleepBattery: number | undefined;
  let powerBack: number | undefined;
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.p === "Kernel-Power" && e.id === 105) {
      const ac = short(e.a?.[0]).toLowerCase();
      if (ac === "false") batteryAt = e.t;
      else if (ac === "true") {
        batteryAt = undefined;
        if (sleepAt !== undefined && powerBack === undefined) powerBack = e.t;
      }
      continue;
    }
    if (e.p === "Kernel-Power" && e.id === 42) {
      sleepAt = e.t;
      sleepEv = e;
      sleepBattery = batteryAt;
      powerBack = undefined;
    }
    if (e.p === "Power-Troubleshooter" && e.id === 1) {
      const d: Down = { kind: "sleep", ...(sleepAt ? { at: sleepAt } : {}), back: e.t };
      const why = sleepEv ? SLEEP_WHY[short(sleepEv.a?.[2])] : undefined;
      if (why) d.why = why;
      if (sleepAt !== undefined && sleepBattery !== undefined && sleepAt - sleepBattery >= 0 && sleepAt - sleepBattery <= UNPLUG_SLEEP_S * 1000) {
        d.unpluggedS = Math.round((sleepAt - sleepBattery) / 1000);
        // power back in the same second as the sleep (SabineDell, 2026-12-17 19:14:52) counts too
        if (powerBack !== undefined && powerBack < e.t - 60_000) d.powerBack = powerBack;
      }
      out.push(d);
      sleepAt = undefined;
      sleepEv = undefined;
      powerBack = undefined;
    }
    if (!(e.p === "Kernel-General" && e.id === 12)) continue;
    // Windows started: what ended the run before it?
    const seg = ev.slice(segStart, i);
    segStart = i + 1;
    sleepAt = undefined;
    const stop = [...seg].reverse().find((x) => x.p === "Kernel-General" && x.id === 13);
    if (stop) {
      const asked = [...seg].reverse().find((x) => x.p === "User32" && x.id === 1074 && x.t <= stop.t && stop.t - x.t < 30 * 60_000);
      const a = asked?.a ?? [];
      const type = short(a[4]).toLowerCase();
      // "restart" / "power off" from the request; without one, a quick start again reads as a restart
      const kind: DownKind = type ? (type.includes("restart") ? "restart" : "shutdown") : e.t - stop.t < 5 * 60_000 ? "restart" : "shutdown";
      const d: Down = { kind, at: asked?.t ?? stop.t, back: e.t };
      const by = a[0] ? fileName(short(a[0], 300)) : undefined;
      const user = a[6] ? userName(short(a[6], 80)) : undefined;
      const reason = usefulReason(short(a[2]));
      if (by) d.by = by;
      if (user) d.user = user;
      if (reason) d.reason = reason;
      out.push(d);
      continue;
    }
    // no clean stop: a crash, a power cut or the power button. Windows says which at this start.
    const after = ev.slice(i + 1).filter((x) => x.t - e.t < 10 * 60_000);
    const kp = after.find((x) => x.p === "Kernel-Power" && x.id === 41);
    const wer = after.find((x) => x.p === "WER" && x.id === 1001);
    const code = hexCode(wer?.a?.[0]) ?? hexCode(kp?.a?.[0]);
    const pb = short(kp?.a?.[6] ?? ""); // PowerButtonTimestamp: non-zero when the button was held
    const button = /^(0x[0-9a-f]+|\d+)$/i.test(pb) && (pb.toLowerCase().startsWith("0x") ? parseInt(pb, 16) : Number(pb)) > 0;
    if (!seg.length && !kp && !wer) continue; // the window starts at this start: nothing known about before it
    out.push({ kind: code ? "crash" : "unexpected", back: e.t, ...(code ? { code } : {}), ...(button && !code ? { button: true } : {}) });
  }
  const from = now - DOWN_DAYS * 86_400_000;
  return out.filter((d) => d.back >= from && d.back <= now + 60_000).sort((x, y) => x.back - y.back).slice(-MAX_DOWNS);
}

const KINDS: DownKind[] = ["restart", "shutdown", "unexpected", "crash", "sleep"];

/** A heartbeat's `power`, checked field by field (it comes from another machine through the vault or the front). */
export function cleanPower(raw: unknown): PowerInfo | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.readAt !== "number" || !Number.isFinite(r.readAt)) return undefined;
  const downs: Down[] = [];
  for (const x of Array.isArray(r.downs) ? r.downs.slice(-MAX_DOWNS) : []) {
    const d = x as Record<string, unknown>;
    if (!d || !KINDS.includes(d.kind as DownKind) || typeof d.back !== "number" || !Number.isFinite(d.back)) continue;
    const c: Down = { kind: d.kind as DownKind, back: d.back };
    if (typeof d.at === "number" && Number.isFinite(d.at) && d.at <= d.back) c.at = d.at;
    if (typeof d.by === "string" && /^[\w .()+-]{1,80}$/.test(d.by)) c.by = d.by;
    if (typeof d.user === "string" && /^[\w .-]{1,40}$/.test(d.user)) c.user = d.user;
    if (typeof d.reason === "string" && d.reason.trim()) c.reason = short(d.reason, 100);
    if (typeof d.code === "string" && /^0x[0-9a-f]{1,16}$/i.test(d.code)) c.code = d.code;
    if (d.button === true) c.button = true;
    if (typeof d.unpluggedS === "number" && d.unpluggedS >= 0 && d.unpluggedS <= UNPLUG_SLEEP_S) c.unpluggedS = Math.round(d.unpluggedS);
    if (d.why === "idle" || d.why === "app" || d.why === "button") c.why = d.why;
    if (typeof d.powerBack === "number" && Number.isFinite(d.powerBack) && d.powerBack <= d.back) c.powerBack = d.powerBack;
    downs.push(c);
  }
  return { readAt: r.readAt, ...(typeof r.bootAt === "number" && Number.isFinite(r.bootAt) ? { bootAt: r.bootAt } : {}), downs };
}

const UPDATE_PROGRAMS = /^(trustedinstaller|mousocoreworker|usoclient|wuauclt|musnotification\w*|updateorchestrator\w*|sihclient|setuphost)\.exe$/i;

/** Who asked for a planned stop, in words: "Windows Update", "idris from the Start menu", "a shutdown command"… */
export function causeOf(d: Down): string | undefined {
  const by = d.by ?? "";
  if (UPDATE_PROGRAMS.test(by)) return "Windows Update";
  if (/^(startmenuexperiencehost|explorer|shellexperiencehost)\.exe$/i.test(by)) return `${d.user ?? "someone"} from the Start menu`;
  if (/^shutdown\.exe$/i.test(by)) return `a shutdown command${d.user ? ` (${d.user})` : ""}`;
  if (/^winlogon\.exe$/i.test(by)) return `the sign-in screen or Ctrl+Alt+Del${d.user ? ` (${d.user})` : ""}`;
  if (/^(wininit|csrss)\.exe$/i.test(by)) return "Windows itself";
  if (by) return `${by}${d.user ? ` (${d.user})` : ""}`;
  return undefined;
}

const clock = (ms: number) => {
  const d = new Date(ms);
  let h = d.getHours();
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${String(d.getMinutes()).padStart(2, "0")} ${ap}`;
};
const day = (ms: number, now: number) => {
  const d = new Date(ms);
  const n = new Date(now);
  if (d.toDateString() === n.toDateString()) return "";
  const y = new Date(now - 86_400_000);
  if (d.toDateString() === y.toDateString()) return "yesterday ";
  return `${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} `;
};
const when = (ms: number, now: number) => `${day(ms, now)}${clock(ms)}`;

/** One down in a sentence, without the machine's name: "restarted at 9:58 AM (Windows Update) and was back at 10:01 AM". */
export function downText(d: Down, now = Date.now()): string {
  const back = when(d.back, now);
  switch (d.kind) {
    case "sleep":
      if (d.unpluggedS !== undefined && d.at)
        return `went to sleep ${d.unpluggedS} s after losing mains power at ${when(d.at, now)} (a power cut or an unplug${d.why === "idle" ? ": its battery sleep timer had already run out" : ""})${d.powerBack ? `, and slept on ${Math.max(1, Math.round((d.back - d.powerBack) / 60_000))} min after power came back` : ""}, until ${back}`;
      return d.at ? `was asleep from ${when(d.at, now)} to ${back}` : `was asleep until ${back}`;
    case "crash":
      return `crashed (a blue screen, stop code ${d.code}) and started again at ${back}`;
    case "unexpected":
      return d.button
        ? `was switched off with the power button held, without shutting down, and started again at ${back}`
        : `stopped without shutting down (a power cut, or a freeze that needed the power button) and started again at ${back}`;
    default: {
      const cause = causeOf(d);
      const why = [cause, d.reason && !/^windows update$/i.test(cause ?? "") ? d.reason : ""].filter(Boolean).join(": ");
      const verb = d.kind === "restart" ? "restarted" : "was shut down";
      return `${verb}${d.at ? ` at ${when(d.at, now)}` : ""}${why ? ` (${why})` : ""}${d.kind === "shutdown" || (d.at && d.back - d.at > 5 * 60_000) ? ` and started again at ${back}` : ""}`;
    }
  }
}

/** Was this read after the silence began, so it can speak for the whole of it? */
export function coversSince(info: PowerInfo | undefined, since: number): boolean {
  return !!info && info.readAt > since + 60_000;
}

/**
 * Why a machine was silent from `since` (last heard) to `until` (heard again): the down that falls in that time, or,
 * when the machine's own read covers it and there was none, that Windows kept running. Undefined: not known yet.
 */
export function explainGap(info: PowerInfo | undefined, since: number, until: number, now = Date.now()): { kind: DownKind | "running"; text: string } | undefined {
  if (!info) return undefined;
  const slack = 3 * 60_000;
  const hit = info.downs.filter((d) => d.back >= since - slack && d.back <= until + slack && (d.at ?? d.back) <= until + slack).pop();
  if (hit) return { kind: hit.kind, text: `It ${downText(hit, now)}.` };
  if (!coversSince(info, since)) return undefined;
  if (info.bootAt && info.bootAt > since - slack) return { kind: "restart", text: `It restarted at ${when(info.bootAt, now)} (Windows didn't record why).` };
  return { kind: "running", text: "Windows kept running the whole time (no restart or sleep), so its network or Daedalus stopped answering." };
}

/** Health's "Restarts" line for one machine: the last down, and how many of each kind in a week. */
export function powerSummary(info: PowerInfo | undefined, now = Date.now()): { level: "ok" | "info" | "warn"; text: string } | undefined {
  if (!info) return undefined;
  const week = info.downs.filter((d) => now - d.back < 7 * 86_400_000);
  const bad = week.filter((d) => d.kind === "crash" || d.kind === "unexpected");
  const last = info.downs[info.downs.length - 1];
  const lastBit = last ? `Last: ${downText(last, now)}.` : "No restart, shutdown or sleep in the last two weeks.";
  const counts = KINDS.map((k) => [k, week.filter((d) => d.kind === k).length] as const)
    .filter(([, n]) => n)
    .map(([k, n]) => `${n} ${k === "unexpected" ? "stop" : k}${n === 1 ? "" : k === "crash" ? "es" : "s"}${k === "unexpected" ? " without shutting down" : ""}`);
  const weekBit = counts.length ? ` This week: ${counts.join(", ")}.` : "";
  const bootBit = info.bootAt ? ` Running since ${when(info.bootAt, now)}.` : "";
  return { level: bad.length ? "warn" : "ok", text: `${lastBit}${weekBit}${bootBit}` };
}

/**
 * A sleep that a power cut caused (rule 184): the newest in the last `days` days. Plugged in, a machine that never
 * sleeps has been "idle" for hours, so when the power goes and Windows switches to its battery settings, the battery
 * sleep timer has long run out and it sleeps within seconds (SabineDell and Legion7, 2026-12-17, both "System Idle").
 * Undefined: none.
 */
export function powerCutSleep(info: PowerInfo | undefined, ctx: { keptOnBattery: boolean }, now = Date.now(), days = 7): { level: "info" | "warn"; text: string } | undefined {
  const d = info?.downs.filter((x) => x.kind === "sleep" && x.unpluggedS !== undefined && now - x.back < days * 86_400_000).pop();
  if (!d) return undefined;
  const said = `It ${downText(d, now)}.`;
  if (ctx.keptOnBattery) return { level: "info", text: `${said} Daedalus now keeps it awake on battery until the battery is down to ${BATTERY_FLOOR}%, so a short power cut no longer puts it to sleep.` };
  return { level: now - d.back < 2 * 86_400_000 ? "warn" : "info", text: `${said} To ride through power cuts, choose Always awake for it in Fleet → Wake & power cuts (on battery it then stays awake until the battery is down to ${BATTERY_FLOOR}%).` };
}

/** Kept-awake machines hold on through a power cut down to this battery level, then let Windows' own settings apply. */
export const BATTERY_FLOOR = 30;
