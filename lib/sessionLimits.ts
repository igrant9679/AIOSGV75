import fsp from "fs/promises";
import path from "path";
import { readSwitchSync, replaceFile } from "./safeWrite";

/**
 * How much unattended work THIS machine takes at once and for how long (rule 81). Before, a reply or new
 * session was stopped after 20 minutes and two ran at a time: fine for questions, too short for building an app.
 *   maxRunning   replies / new sessions running at once (1-6; each Claude run starts its own MCP servers, so
 *                memory is the limit: rule 28)
 *   timeoutMin   minutes before a run is stopped (10-240)
 *   commands     may a job that asks for it run commands by itself (Claude's auto mode, where its own safety
 *                check decides each command)? Off = such a job only edits files, and commands wait for approval.
 * Each machine keeps its own (data/session-limits.json, read fresh: rule 1), changed at the machine or by the
 * owner; the web front can't change them (they are a machine's guard rails).
 */
export interface SessionLimits {
  maxRunning: number;
  timeoutMin: number;
  commands: boolean;
  /** run a project's checks by itself after a turn that changed its files (rule 83) */
  autoChecks: boolean;
}
export const DEFAULT_LIMITS: SessionLimits = { maxRunning: 2, timeoutMin: 60, commands: true, autoChecks: true };
const FILE = path.join(process.cwd(), "data", "session-limits.json");
const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);

export function cleanLimits(j: Partial<SessionLimits> | null | undefined): SessionLimits {
  return {
    maxRunning: clamp(j?.maxRunning, 1, 6, DEFAULT_LIMITS.maxRunning),
    timeoutMin: clamp(j?.timeoutMin, 10, 240, DEFAULT_LIMITS.timeoutMin),
    commands: typeof j?.commands === "boolean" ? j.commands : DEFAULT_LIMITS.commands,
    autoChecks: typeof j?.autoChecks === "boolean" ? j.autoChecks : DEFAULT_LIMITS.autoChecks,
  };
}

export function readLimits(): SessionLimits {
  try {
    return cleanLimits(readSwitchSync(FILE) as Partial<SessionLimits> | undefined);
  } catch {
    return { ...DEFAULT_LIMITS, maxRunning: 1, commands: false, autoChecks: false }; // it is there, but was never read
  }
}

export async function saveLimits(patch: Partial<SessionLimits>): Promise<SessionLimits> {
  const next = cleanLimits({ ...readLimits(), ...patch });
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  await replaceFile(FILE, JSON.stringify(next, null, 1));
  return next;
}
