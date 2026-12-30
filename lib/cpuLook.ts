import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { cleanEnv } from "./runners";
import { cleanLook, lookDue, LOOK_FRESH, wantsLook, whoUses, type CpuLook, type LookProg, type LookSeen, type Prog } from "./cpuLookRules";

/**
 * Rule 272: a short, exact look at what uses this machine's processor, when the minute's samples leave much of it
 * without a name (lib/cpuLookRules.ts has the rules, scripts/cpu-look.ps1 the reading). Windows only. The result, who
 * and how much, is kept in data/cpu-look.json and travels in the heartbeat's load; command lines are read to name the
 * tool ("vitest") and dropped.
 */
const FILE = () => path.join(process.cwd(), "data", "cpu-look.json");
const SEP = String.fromCharCode(1);

/** This machine's last look, unless it is older than `maxAge`. */
export function readLook(maxAge = LOOK_FRESH): CpuLook | undefined {
  try {
    const l = cleanLook(JSON.parse(fs.readFileSync(FILE(), "utf8")));
    return l && Date.now() - l.at <= maxAge ? l : undefined;
  } catch {
    return undefined;
  }
}

export function parseLook(out: string): LookSeen | null {
  const [head, ...rows] = out.split(/\r?\n/).filter(Boolean).map((l) => l.split(SEP));
  if (head?.[0] !== "look" || !(Number(head[1]) > 0) || !(Number(head[2]) > 0)) return null;
  const progs = rows.flatMap((r): LookProg[] => (r.length < 7 || !/^\d+$/.test(r[0]) ? [] : [{ pid: Number(r[0]), parent: Number(r[1]) || undefined, born: Number(r[2]) || undefined, used: Math.max(0, Number(r[3]) || 0), fresh: r[4] === "1", name: r[5], cmd: r[6] }]));
  return progs.length ? { ms: Number(head[1]), cores: Number(head[2]), progs } : null;
}

function readRows(seconds: number): Promise<string> {
  const ps = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(ps, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(process.cwd(), "scripts", "cpu-look.ps1"), "-Seconds", String(seconds), "-Rows"], { windowsHide: true, env: cleanEnv() });
    const t = setTimeout(() => child.kill(), (seconds + 60) * 1000); // a full machine takes long to start it
    child.stdout?.on("data", (d) => (out += d));
    child.on("error", () => (clearTimeout(t), resolve("")));
    child.on("close", () => (clearTimeout(t), resolve(out)));
  });
}

export interface LookNeeds {
  label: (p: Prog) => string;
  app: string;
}

export async function takeLook(o: LookNeeds & { seconds?: number }): Promise<CpuLook | null> {
  if (process.platform !== "win32") return null;
  const at = Date.now();
  const seen = parseLook(await readRows(o.seconds ?? 20));
  if (!seen) return null;
  const live = await import("./sessions").then((m) => m.liveClaudeProcesses()).catch(() => new Map());
  const sessions = [...live.values()].flatMap((s) => (s.pid ? [{ pid: s.pid, name: s.name || (s.cwd ? path.basename(s.cwd) : "") || "a Claude session" }] : []));
  const look = whoUses(seen, { at, sessions, server: process.pid, app: o.app, label: o.label });
  await (await import("./safeWrite")).replaceFile(FILE(), JSON.stringify(look));
  return look;
}

const g = globalThis as { __mcLook?: { asked: number; busy?: boolean; tried?: number } };
/** After each sample: look when two in a row asked for it, at most every 15 minutes. Never waits for the look. */
export function lookTick(load: { cpu?: number; rest?: number }, o: LookNeeds, now = Date.now()): boolean {
  const s = (g.__mcLook ??= { asked: 0 });
  s.asked = wantsLook(load) ? s.asked + 1 : 0;
  if (s.busy || !lookDue({ now, lastAt: Math.max(s.tried ?? 0, readLook(24 * 3_600_000)?.at ?? 0), asked: s.asked })) return false;
  s.busy = true;
  s.tried = now;
  void takeLook(o)
    .catch((e: Error) => console.error(`[mission-control] processor look: ${e.message}`))
    .finally(() => (s.busy = false));
  return true;
}
