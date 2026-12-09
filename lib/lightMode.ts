/**
 * Light mode (rule 130): a per-machine switch for small PCs (Idris-2 16 GB, Sabine-1 6 GB) that turns off
 * Daedalus's optional background work on THAT machine and samples load less often. Fleet → Setup sets it as a
 * setup job ("light-on" / "light-off"), so it travels, needs edit access from another machine and is logged.
 *
 * Off on a light machine: session notes (and, if it is master, notes of off machines), the transcript word index,
 * the web-chat import, building the meaning-search index. Slower: load sample every 2 minutes, session sharing
 * every 10. Untouched: heartbeats, updates, replies, jobs, Health, backups, schedules if it is master.
 *
 * data/light-mode.json is read fresh each time (rule 1: route handlers and the scheduler are separate instances).
 */
import fs from "node:fs";
import path from "node:path";

const FILE = () => path.join(process.cwd(), "data", "light-mode.json");

export interface LightMode {
  on: boolean;
  at?: number;
  by?: string;
}

export function readLightMode(): LightMode {
  try {
    const j = JSON.parse(fs.readFileSync(FILE(), "utf8")) as Partial<LightMode>;
    return { on: j.on === true, at: typeof j.at === "number" ? j.at : undefined, by: typeof j.by === "string" ? j.by.slice(0, 80) : undefined };
  } catch {
    return { on: false };
  }
}

/** Is this machine in light mode? (a missing or broken file = no) */
export function lightMode(): boolean {
  return readLightMode().on;
}

export function setLightMode(on: boolean, by?: string): void {
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  const tmp = FILE() + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ on, at: Date.now(), ...(by ? { by } : {}) }, null, 2));
  fs.renameSync(tmp, FILE());
}

/** The setup job's reply, in words. */
export const LIGHT_ON_TEXT =
  "Light mode is on here: session notes, the transcript index, web-chat import and building the meaning-search index are off (searches ask another machine), load is checked every 2 minutes instead of every minute, and sessions are shared every 10 minutes instead of 5. Updates, replies, jobs, Health and backups carry on as before.";
export const LIGHT_OFF_TEXT =
  "Light mode is off here: session notes, the transcript index, web-chat import and meaning search are back on, load is checked every minute and sessions are shared every 5 minutes again.";
