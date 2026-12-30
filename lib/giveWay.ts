import fs from "fs";
import os from "os";
import path from "path";
import { givesWay, giveWayReply, type GwProg } from "./giveWayRules";

/**
 * Rule 273: this machine's coding sessions run one step below normal priority, so tests that fill the processor never
 * hold up Daedalus, remote control or the owner's programs (lib/giveWayRules.ts says which programs). On unless
 * switched off in Fleet → Setup (data/give-way.json). Windows only: elsewhere a lowered program can't be raised again
 * without an administrator.
 */
const FILE = () => path.join(process.cwd(), "data", "give-way.json");
const { PRIORITY_NORMAL, PRIORITY_BELOW_NORMAL } = os.constants.priority;

export const giveWayHere = (): boolean => process.platform === "win32";
export function giveWayOn(): boolean {
  if (!giveWayHere()) return false;
  try {
    return (JSON.parse(fs.readFileSync(FILE(), "utf8")) as { off?: boolean }).off !== true;
  } catch {
    return true;
  }
}

function step(pids: number[], from: number, to: number): number {
  let n = 0;
  for (const pid of pids) {
    try {
      if (os.getPriority(pid) !== from) continue; // the owner's own choice (Task Manager), or done already
      os.setPriority(pid, to);
      n++;
    } catch {
      /* it has ended, or isn't ours to change */
    }
  }
  return n;
}

/** the programs of the last sample; the switch may run in another copy of this module (rule 1) */
const g = globalThis as { __mcGiveWay?: GwProg[] };
/** After each sample, with the programs it saw (none when Windows didn't answer in time: the sessions alone then). */
export async function giveWayTick(progs: GwProg[], now = Date.now()): Promise<number> {
  if (progs.length) g.__mcGiveWay = progs.map(({ pid, parent, name, born }) => ({ pid, parent, name, born }));
  if (!giveWayOn()) return 0;
  const live = await import("./sessions").then((m) => m.liveClaudeProcesses()).catch(() => new Map());
  return step(givesWay(progs, [...live.values()].flatMap((s) => (s.pid ? [{ pid: s.pid, startedAt: s.startedAt }] : [])), now, process.pid), PRIORITY_NORMAL, PRIORITY_BELOW_NORMAL);
}

export async function setGiveWay(on: boolean, label: string): Promise<string> {
  if (!giveWayHere()) throw new Error(`${label} isn't a Windows machine: programs keep their priority there.`);
  await fs.promises.mkdir(path.dirname(FILE()), { recursive: true });
  await (await import("./safeWrite")).replaceFile(FILE(), JSON.stringify(on ? {} : { off: true }));
  const live = await import("./sessions").then((m) => m.liveClaudeProcesses()).catch(() => new Map());
  const pids = givesWay(g.__mcGiveWay ?? [], [...live.values()].flatMap((s) => (s.pid ? [{ pid: s.pid, startedAt: s.startedAt }] : [])), Date.now(), process.pid);
  step(pids, on ? PRIORITY_NORMAL : PRIORITY_BELOW_NORMAL, on ? PRIORITY_BELOW_NORMAL : PRIORITY_NORMAL);
  return giveWayReply(on, label);
}
