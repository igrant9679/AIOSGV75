/**
 * Rule 298: this machine's own account of when Daedalus's server stopped by itself, read from its log files. A stop
 * can only be found by the server that comes after it, so the files are read once per start and kept; lib/restarts.ts
 * puts the answer into the heartbeat. What counts as a stop, and why it happened: lib/stopRules.ts.
 */
import { promises as fsp } from "fs";
import os from "os";
import path from "path";
import { MAX_STOPS, type PowerInfo, type ServerStop } from "./restartRules";
import { stopsFrom } from "./stopRules";

const DATA = () => path.join(process.cwd(), "data");

/** The end of a file (all of it when it is small); "" when it isn't there. */
async function tail(file: string, max: number): Promise<string> {
  let h: fsp.FileHandle | undefined;
  try {
    h = await fsp.open(file, "r");
    const { size } = await h.stat();
    const from = Math.max(0, size - max);
    const buf = Buffer.alloc(size - from);
    const { bytesRead } = await h.read(buf, 0, buf.length, from);
    return buf.toString("utf8", 0, bytesRead);
  } catch {
    return "";
  } finally {
    await h?.close().catch(() => {});
  }
}
const MB = 1024 * 1024;

/** When each file with that ending was written, newest first, the last two weeks. */
async function written(dir: string, ending: string): Promise<{ file: string; at: number }[]> {
  try {
    const names = (await fsp.readdir(dir)).filter((n) => n.toLowerCase().endsWith(ending));
    const all = await Promise.all(names.map(async (n) => ({ file: path.join(dir, n), at: (await fsp.stat(path.join(dir, n)).catch(() => null))?.mtimeMs ?? 0 })));
    return all.filter((x) => Date.now() - x.at < 14 * 86_400_000).sort((a, b) => b.at - a.at).slice(0, 20);
  } catch {
    return [];
  }
}

/** The reason a crash report of Node's names ("Allocation failed - JavaScript heap out of memory"), from its first lines. */
async function reportWhy(file: string): Promise<string> {
  let h: fsp.FileHandle | undefined;
  try {
    h = await fsp.open(file, "r");
    const buf = Buffer.alloc(4096);
    const { bytesRead } = await h.read(buf, 0, buf.length, 0);
    return /"event":\s*"([^"]{0,200})"/.exec(buf.toString("utf8", 0, bytesRead))?.[1] ?? "";
  } catch {
    return "";
  } finally {
    await h?.close().catch(() => {});
  }
}

const G = globalThis as unknown as { __mcServerStops?: Promise<ServerStop[] | undefined> };

async function read(info: PowerInfo): Promise<ServerStop[] | undefined> {
  const d = DATA();
  const [ev1, ev, log1, log, updateLog, watchdogLog, dumps, reports] = await Promise.all([
    tail(path.join(d, "server-events.log.1"), 2 * MB),
    tail(path.join(d, "server-events.log"), 2 * MB),
    tail(path.join(d, "server.log.1"), 6 * MB),
    tail(path.join(d, "server.log"), 6 * MB),
    tail(path.join(d, "update.log"), 4 * MB),
    tail(path.join(d, "watchdog.log"), 2 * MB),
    written(path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "CrashDumps", "node"), ".dmp"),
    written(path.join(d, "reports"), ".json"),
  ]);
  if (!ev) return undefined; // nothing was written down here: it can't say "never"
  const stops = stopsFrom(
    {
      events: `${ev1}\n${ev}`,
      log: `${log1}\n${log}`,
      updateLog,
      watchdogLog,
      downs: info.downs,
      bootAt: info.bootAt,
      dumps: dumps.map((x) => x.at),
      reports: await Promise.all(reports.map(async (r) => ({ at: r.at, why: await reportWhy(r.file) }))),
    },
    Date.now(),
  );
  return stops.slice(-MAX_STOPS);
}

/** Never throws; undefined = it can't tell. */
export async function serverStops(info: PowerInfo): Promise<ServerStop[] | undefined> {
  G.__mcServerStops ??= read(info).catch((e) => {
    console.error(`[mission-control] server stops: ${(e as Error).message}`);
    return undefined;
  });
  return G.__mcServerStops;
}
