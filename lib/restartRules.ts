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

export type StopKind = "crash" | "memory" | "ended" | "closed" | "left" | "unknown";
/** Rule 298: one time Daedalus's own server stopped without anybody meaning it to, while the computer ran on (lib/stopRules.ts). */
export interface ServerStop {
  kind: StopKind;
  /** when it stopped; missing when only its last sign of life is known */
  at?: number;
  /** its last sign of life (one every 10 minutes) */
  last: number;
  /** when it was running again */
  back: number;
  /** the number it ended with ("0xc0000409", "1") */
  code?: string;
  /** how full the computer's memory was at its last sign of life, in percent */
  memPct?: number;
  /** its own memory then, in MB */
  rssMb?: number;
  /** it ran without a window (rule 315), so nobody closed one or pressed a key in it: another program's Ctrl+C / Ctrl+Break, or Windows closing it */
  hidden?: "key" | "window";
}
export const MAX_STOPS = 10;

export interface PowerInfo {
  /** when the machine last read its log */
  readAt: number;
  /** when Windows last started */
  bootAt?: number;
  /** newest last, at most MAX_DOWNS, over the last DOWN_DAYS days */
  downs: Down[];
  /** rule 298: Daedalus's own server, newest last; missing = this machine (or its version) can't tell */
  stops?: ServerStop[];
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

const STOPS: StopKind[] = ["crash", "memory", "ended", "closed", "left", "unknown"];
function cleanStops(raw: unknown): ServerStop[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const out: ServerStop[] = [];
  for (const x of raw.slice(-MAX_STOPS)) {
    const d = x as Record<string, unknown>;
    if (!d || !STOPS.includes(d.kind as StopKind) || !num(d.last) || !num(d.back) || d.last > d.back) continue;
    const s: ServerStop = { kind: d.kind as StopKind, last: d.last, back: d.back };
    if (num(d.at) && d.at <= d.back) s.at = d.at;
    if (typeof d.code === "string" && /^(0x[0-9a-f]{1,8}|-?\d{1,10})$/i.test(d.code)) s.code = d.code;
    if (num(d.memPct) && d.memPct >= 0 && d.memPct <= 100) s.memPct = Math.round(d.memPct);
    if (num(d.rssMb) && d.rssMb >= 0 && d.rssMb < 1_000_000) s.rssMb = Math.round(d.rssMb);
    if (d.hidden === "key" || d.hidden === "window") s.hidden = d.hidden;
    out.push(s);
  }
  return out;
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
  const stops = cleanStops(r.stops);
  return { readAt: r.readAt, ...(typeof r.bootAt === "number" && Number.isFinite(r.bootAt) ? { bootAt: r.bootAt } : {}), downs, ...(stops ? { stops } : {}) };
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
/** The same as part of a sentence: "at 7:46 PM", "yesterday at 7:46 PM", "on 25 Dec at 12:11 PM". */
const atWhen = (ms: number, now: number) => {
  const d = day(ms, now).trim();
  return `${d ? `${d === "yesterday" ? d : `on ${d}`} ` : ""}at ${clock(ms)}`;
};
/** A second moment in the same sentence: the day is said again only when it is another one. */
const sameDay = (a: number | undefined, b: number) => a !== undefined && new Date(a).toDateString() === new Date(b).toDateString();
const atThen = (ms: number, first: number | undefined, now: number) => (sameDay(first, ms) ? `at ${clock(ms)}` : atWhen(ms, now));
const thenWhen = (ms: number, first: number | undefined, now: number) => (sameDay(first, ms) ? clock(ms) : when(ms, now));

/** One down in a sentence, without the machine's name: "restarted at 9:58 AM (Windows Update) and was back at 10:01 AM". */
export function downText(d: Down, now = Date.now()): string {
  const back = thenWhen(d.back, d.at, now);
  const backAt = atThen(d.back, d.at, now);
  switch (d.kind) {
    case "sleep":
      if (d.unpluggedS !== undefined && d.at)
        return `went to sleep ${d.unpluggedS} s after losing mains power ${atWhen(d.at, now)} (a power cut or an unplug${d.why === "idle" ? ": its battery sleep timer had already run out" : ""})${d.powerBack ? `, and slept on ${Math.max(1, Math.round((d.back - d.powerBack) / 60_000))} min after power came back` : ""}, until ${back}`;
      return d.at ? `was asleep from ${when(d.at, now)} to ${back}` : `was asleep until ${back}`;
    case "crash":
      return `crashed (a blue screen, stop code ${d.code}) and started again ${atWhen(d.back, now)}`;
    case "unexpected":
      return d.button
        ? `was switched off with the power button held, without shutting down, and started again ${atWhen(d.back, now)}`
        : `stopped without shutting down (a power cut, or a freeze that needed the power button) and started again ${atWhen(d.back, now)}`;
    default: {
      const cause = causeOf(d);
      const why = [cause, d.reason && !/^windows update$/i.test(cause ?? "") ? d.reason : ""].filter(Boolean).join(": ");
      const verb = d.kind === "restart" ? "restarted" : "was shut down";
      return `${verb}${d.at ? ` ${atWhen(d.at, now)}` : ""}${why ? ` (${why})` : ""}${d.kind === "shutdown" || (d.at && d.back - d.at > 5 * 60_000) ? ` and started again ${backAt}` : ""}`;
    }
  }
}

const gb = (mb: number) => `${Math.round(mb / 102.4) / 10} GB`;
/** Ended with one of Git Bash's own numbers (rule 309): a time limit or a kill command in a coding session, not Task Manager. */
const byBash = (s: ServerStop) => s.kind === "ended" && /^(129|131|137|143)$/.test(s.code ?? "");
/** Stopped by a Ctrl+C or Ctrl+Break that nobody can have pressed (rule 315): another program sent it. */
const passedOn = (s: ServerStop) => s.kind === "closed" && s.hidden === "key";
/** One stop of Daedalus's own server, without a subject: "stopped at 7:46 PM and was back at 7:50 PM: it crashed". */
export function stopText(s: ServerStop, now = Date.now()): string {
  const secs = Math.round((s.back - (s.at ?? s.last)) / 1000);
  const time = s.at === undefined ? `stopped some time after ${when(s.last, now)} and was back ${atThen(s.back, s.last, now)}` : `stopped ${atWhen(s.at, now)} and was back ${secs < 90 ? `${Math.max(1, secs)} seconds later` : atThen(s.back, s.at, now)}`;
  const why: Record<StopKind, string> = {
    crash: `it crashed${s.code ? ` (code ${s.code})` : ""}`,
    memory: `it ran out of memory${s.rssMb && s.rssMb >= 1500 ? ` (it had grown to ${gb(s.rssMb)})` : ""}`,
    ended: byBash(s)
      ? `a time limit or a “kill” in a coding session's Git Bash took it along (code ${s.code})`
      : "something outside ended it (another program, Task Manager or stop.cmd)",
    closed: passedOn(s)
      ? "another program's Ctrl+C reached it (it has no window where somebody could have pressed it)"
      : s.hidden
        ? "Windows closed the hidden window it runs in, as it does when somebody signs out"
        : "its window was closed, or Ctrl+C was pressed in it",
    left: `it ended by itself${s.code ? ` (code ${s.code})` : ""}`,
    unknown: "why wasn't recorded",
  };
  return `${time}: ${why[s.kind]}${s.memPct !== undefined && s.memPct >= 90 ? `. The computer's memory was ${s.memPct}% full shortly before` : ""}`;
}

/** What to do about it, by what it was. */
const STOP_FIX: Record<StopKind, string> = {
  crash: "Nothing to do when it happens once: it starts again by itself. If it keeps happening, ask on the Hub for this machine's crashes to be looked into: the details are in data\\server-events.log and data\\reports there.",
  memory: "Close idle coding sessions on this machine, or restart it. It starts again by itself each time.",
  ended: "If nobody stopped it on purpose: a coding session's clean-up command that ends every Node program can do this, and so can an antivirus. Ask the session that was at work there at that time, and look at the antivirus's history.",
  closed: "Close a window called Mission Control Server only to stop Daedalus. Started by the watchdog, it has no window.",
  left: "Nothing to do when it happens once. If it keeps happening, data\\server.log on this machine has the last thing it said.",
  unknown: "Nothing to do when it happens once. If it keeps happening, look at the antivirus's history on this machine: ending a program together with the one that started it leaves no reason behind.",
};
const BASH_FIX =
  "Nothing to do when it happens once. Git Bash ends programs by their number, and Windows gives a number out again, so a time limit in a coding session can hit Daedalus by mistake. Daedalus now runs in a Windows task of its own, which makes that far less likely, not impossible. If it keeps happening: run install-watchdog.cmd in its folder on this machine, then restart Daedalus (Settings → This network → Restart now).";
const PASSED_FIX =
  "Nothing to do. Ollama stops its own server this way when it updates itself, and Daedalus went down with it when it had started that Ollama. From this version on it keeps itself apart from the programs it starts.";
const SIGNED_OUT_FIX = "Nothing to do if somebody signed out of Windows there: Daedalus starts again when they sign in.";
/** Health's watchdog line: does the server run in its own task (rule 309)? `state` is Windows' word for that task, "" when there is none. */
export function serverTaskSay(state: string | undefined, name: string): string {
  if (state === "Running") return ` ${name} runs in a task of its own.`;
  if (state === "Disabled") return ` ${name}'s own task, “Mission Control Server”, is switched off in Task Scheduler, so it runs without it.`;
  if (state === "Ready") return ` ${name} was started without its own task this time; the next start puts that right.`;
  return ` ${name} gets a task of its own at its next start.`;
}
/** Three stops within a day are worth a message; one is only shown. */
export const STOPS_TELL = 3;

/** Health's line about Daedalus's own server on one machine. Undefined: it can't tell (an older version). */
export function serverSummary(info: PowerInfo | undefined, now = Date.now()): { level: "ok" | "warn" | "fail"; text: string; fix?: string } | undefined {
  if (!info?.stops) return undefined;
  const last = info.stops[info.stops.length - 1];
  if (!last) return { level: "ok", text: "It hasn't stopped by itself in the last two weeks." };
  const day = info.stops.filter((s) => now - s.back < 86_400_000).length;
  const more = day > 1 ? ` That makes ${day} times in the last 24 hours.` : info.stops.length > 1 ? ` ${info.stops.length} times in the last two weeks.` : "";
  const text = `It ${stopText(last, now)}.${more}`;
  if (!day) return { level: "ok", text };
  return { level: day >= STOPS_TELL ? "fail" : "warn", text, fix: byBash(last) ? BASH_FIX : passedOn(last) ? PASSED_FIX : last.kind === "closed" && last.hidden ? SIGNED_OUT_FIX : STOP_FIX[last.kind] };
}

/** Was this read after the silence began, so it can speak for the whole of it? */
export function coversSince(info: PowerInfo | undefined, since: number): boolean {
  return !!info && info.readAt > since + 60_000;
}

/**
 * Why a machine was silent from `since` (last heard) to `until` (heard again): the down that falls in that time, or,
 * when the machine's own read covers it and there was none, that Windows kept running. Undefined: not known yet.
 */
export function explainGap(info: PowerInfo | undefined, since: number, until: number, now = Date.now()): { kind: DownKind | "stopped" | "running"; text: string } | undefined {
  if (!info) return undefined;
  const slack = 3 * 60_000;
  const hit = info.downs.filter((d) => d.back >= since - slack && d.back <= until + slack && (d.at ?? d.back) <= until + slack).pop();
  if (hit) return { kind: hit.kind, text: `It ${downText(hit, now)}.` };
  const stop = info.stops?.filter((s) => s.back >= since - slack && (s.at ?? s.last) <= until + slack).pop();
  if (stop) return { kind: "stopped", text: `Daedalus itself ${stopText(stop, now)}. Windows kept running.` };
  if (!coversSince(info, since)) return undefined;
  if (info.bootAt && info.bootAt > since - slack) return { kind: "restart", text: `It restarted ${atWhen(info.bootAt, now)} (Windows didn't record why).` };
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
