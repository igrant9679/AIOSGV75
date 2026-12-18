/**
 * Rule 184: keep the machines that must stay up from going to sleep (pure, client-safe; scripts/test-keep-awake.mjs).
 *
 * Legion7 (master, Work home) slept from 7:14 to 7:52 PM on 2026-12-17; OneDrive jammed on lease.json as it went
 * down and uploaded nothing for 4.5 hours after it woke. While Daedalus runs on a machine that should stay up it holds
 * a "system required" request with Windows (SetThreadExecutionState, the way a video player stops sleep): only while
 * plugged in, never the screen, no Windows setting changed, gone the moment Daedalus or its helper stops.
 */

export type KeepAwakeMode = "auto" | "on" | "off";
export const KEEP_AWAKE_MODES: KeepAwakeMode[] = ["auto", "on", "off"];

export const cleanMode = (v: unknown): KeepAwakeMode => (KEEP_AWAKE_MODES.includes(v as KeepAwakeMode) ? (v as KeepAwakeMode) : "auto");

/**
 * Auto keeps awake the machines the fleet depends on: the Work home and, with the machine group on, the primary and
 * the backup (the ones that hold or take over the master's duties). Workstations sleep as Windows says.
 */
export function wantKeepAwake(mode: KeepAwakeMode, ctx: { groupOn: boolean; role?: string; workHome: boolean }): { want: boolean; why: string } {
  if (mode === "on") return { want: true, why: "switched on for this machine" };
  if (mode === "off") return { want: false, why: "switched off for this machine" };
  if (ctx.workHome) return { want: true, why: "it is the Work home" };
  if (ctx.groupOn && ctx.role === "primary") return { want: true, why: "it is the primary machine" };
  if (ctx.groupOn && ctx.role === "backup") return { want: true, why: "it is the backup machine" };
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
  };
}

/** One line for Fleet → Wake & power cuts and Health. */
export function keepAwakeText(s: KeepAwakeState | null, platform = "win32"): { level: "ok" | "info" | "warn"; text: string } {
  if (!s) return { level: "info", text: "Sleep: not reported yet (this machine runs an older version)." };
  if (platform !== "win32") return { level: "info", text: "Sleep: Daedalus keeps only Windows machines awake." };
  if (!s.want) return { level: "info", text: `Sleep: allowed (${s.why}).` };
  if (!s.holding) return { level: "warn", text: `Sleep: should be kept awake (${s.why}), but the helper isn't running; it is started again within a minute.` };
  if (s.ac === false) return { level: "info", text: `Sleep: on battery, so Windows may put it to sleep; kept awake again once it is plugged in (${s.why}).` };
  return { level: "ok", text: `Sleep: kept awake while plugged in (${s.why}); the screen can still turn off.` };
}
