/**
 * Rule 184: keep the machines that must stay up from going to sleep (pure, client-safe; scripts/test-keep-awake.mjs).
 *
 * Legion7 (master, Work home) slept from 7:14 to 7:52 PM on 2026-12-17; OneDrive jammed on lease.json as it went
 * down and uploaded nothing for 4.5 hours after it woke. While Daedalus runs on a machine that should stay up it holds
 * a "system required" request with Windows (SetThreadExecutionState, the way a video player stops sleep): only while
 * plugged in, never the screen, no Windows setting changed, gone the moment Daedalus or its helper stops.
 * And through a power cut (2026-12-18): plugged in it never sleeps, so Windows counts it idle for hours, and the moment it
 * switches to battery its battery sleep timer has long run out: SabineDell and Legion7 slept 8-28 s after the power went
 * ("System Idle"), and SabineDell slept on 35 minutes after the power was back. So on battery the request is kept until
 * the charge is below KEEP_BATTERY_FLOOR; Windows' critical-battery action (hibernate) applies whatever we hold.
 */

export type KeepAwakeMode = "auto" | "on" | "off";
export const KEEP_AWAKE_MODES: KeepAwakeMode[] = ["auto", "on", "off"];

export const cleanMode = (v: unknown): KeepAwakeMode => (KEEP_AWAKE_MODES.includes(v as KeepAwakeMode) ? (v as KeepAwakeMode) : "auto");

/**
 * Auto keeps awake the machines the fleet depends on: the Work home and, with the machine group on, the primary and
 * the backup (the ones that hold or take over the master's duties). Workstations sleep as Windows says, but not while a
 * session is at work on Autopilot there (rule 276): its owner started it to go on without them.
 */
export function wantKeepAwake(mode: KeepAwakeMode, ctx: { groupOn: boolean; role?: string; workHome: boolean; /** rule 276: a session here is on Autopilot */ pilot?: boolean }): { want: boolean; why: string } {
  if (mode === "on") return { want: true, why: "switched on for this machine" };
  if (mode === "off") return { want: false, why: "switched off for this machine" };
  if (ctx.workHome) return { want: true, why: "it is the Work home" };
  if (ctx.groupOn && ctx.role === "primary") return { want: true, why: "it is the primary machine" };
  if (ctx.groupOn && ctx.role === "backup") return { want: true, why: "it is the backup machine" };
  if (ctx.pilot) return { want: true, why: "a session here is on Autopilot" };
  return { want: false, why: "a workstation sleeps as Windows says" };
}

/** What a machine says about itself in its heartbeat. */
export interface KeepAwakeState {
  mode: KeepAwakeMode;
  want: boolean;
  why: string;
  /** the helper that holds the request is running */
  holding: boolean;
  /** on mains power (null: not known yet) */
  ac: boolean | null;
  /** battery charge in percent while on battery (null: not known, or no battery) */
  battery?: number | null;
}

/** On battery a kept-awake machine holds on down to this charge (a power cut), then Windows' own settings apply.
 *  lib/restartRules.ts BATTERY_FLOOR says the same number (a pure file can't import its sibling: the test runs it in Node). */
export const KEEP_BATTERY_FLOOR = 30;

/** The helper's line for one minute: "AC", or "BATTERY <percent>" (255 / unknown: "BATTERY"). */
export function parseHelperLine(l: string): { ac: boolean; battery: number | null } | null {
  const t = l.trim();
  if (t === "AC") return { ac: true, battery: null };
  const m = t.match(/^BATTERY(?:\s+(\d{1,3}))?$/);
  if (!m) return null;
  const n = m[1] === undefined ? null : Number(m[1]);
  return { ac: false, battery: n !== null && n >= 0 && n <= 100 ? n : null };
}

/** A heartbeat's copy, cleaned field by field (it comes from another machine through the vault or the front). */
export function cleanKeepAwake(raw: unknown): KeepAwakeState | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  return {
    mode: cleanMode(o.mode),
    want: o.want === true,
    why: typeof o.why === "string" ? o.why.replace(/[\u0000-\u001f]/g, " ").slice(0, 80) : "",
    holding: o.holding === true,
    ac: o.ac === true ? true : o.ac === false ? false : null,
    battery: typeof o.battery === "number" && o.battery >= 0 && o.battery <= 100 ? Math.round(o.battery) : null,
  };
}

/** One line for Fleet → Wake & power cuts and Health. */
export function keepAwakeText(s: KeepAwakeState | null, platform = "win32"): { level: "ok" | "info" | "warn"; text: string } {
  if (!s) return { level: "info", text: "Sleep: not reported yet (this machine runs an older version)." };
  if (platform !== "win32") return { level: "info", text: "Sleep: Daedalus keeps only Windows machines awake." };
  if (!s.want) return { level: "info", text: `Sleep: allowed (${s.why}).` };
  if (!s.holding) return { level: "warn", text: `Sleep: should be kept awake (${s.why}), but the helper isn't running; it is started again within a minute.` };
  if (s.ac === false) {
    const pct = typeof s.battery === "number" ? s.battery : null;
    if (pct !== null && pct < KEEP_BATTERY_FLOOR) return { level: "info", text: `Sleep: on battery at ${pct}% (a power cut or unplugged), below ${KEEP_BATTERY_FLOOR}%, so Windows may put it to sleep to keep what's left; kept awake again once it is plugged in (${s.why}).` };
    return { level: "info", text: `Sleep: on battery${pct !== null ? ` at ${pct}%` : ""} (a power cut or unplugged): still kept awake until the battery is down to ${KEEP_BATTERY_FLOOR}% (${s.why}).` };
  }
  return { level: "ok", text: `Sleep: kept awake while plugged in, and through a power cut on battery down to ${KEEP_BATTERY_FLOOR}% (${s.why}); the screen can still turn off.` };
}
