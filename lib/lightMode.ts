/**
 * Light mode (rule 130) and Gentle (rule 188): how much optional background work THIS machine does, and when.
 * Fleet → Setup sets it as a setup job ("light-on" / "gentle-on" / "light-off"), so it travels, needs edit access from
 * another machine and is logged. The levels and their rules: lib/backgroundRules.ts (pure, tested).
 *
 * data/light-mode.json is read fresh each time (rule 1: route handlers and the scheduler are separate instances).
 */
import fs from "node:fs";
import path from "node:path";
import { bgReply, cleanBg, heavyAllowed, slowNow, type BgLevel, type BgSettings } from "./backgroundRules";

const FILE = () => path.join(process.cwd(), "data", "light-mode.json");

export interface LightMode extends BgSettings {
  on: boolean;
  at?: number;
  by?: string;
}

export function readLightMode(): LightMode {
  try {
    const j = JSON.parse(fs.readFileSync(FILE(), "utf8")) as Record<string, unknown>;
    const s = cleanBg(j);
    return { ...s, on: s.level === "light", at: typeof j.at === "number" ? j.at : undefined, by: typeof j.by === "string" ? j.by.slice(0, 80) : undefined };
  } catch {
    return { ...cleanBg(null), on: false };
  }
}

/** Is this machine in LIGHT mode (optional work off; no meaning-search index here)? (a missing or broken file = no) */
export function lightMode(): boolean {
  return readLightMode().level === "light";
}

/** This machine's background level and window, for the setup summary. */
export function backgroundSettings(): BgSettings {
  const { level, from, to, quietCpu } = readLightMode();
  return { level, from, to, quietCpu };
}

/**
 * Should a piece of optional heavy background work wait now? (light: always; gentle: outside the night window unless the
 * processor is quiet; full: never). The processor figure is this machine's own last load sample, at most 5 minutes old.
 */
export async function backgroundWaits(): Promise<boolean> {
  const s = readLightMode();
  if (s.level === "full") return false;
  if (s.level === "light") return true;
  const l = await import("./machineLoad").then((m) => m.readLoad()).catch(() => null);
  return !heavyAllowed(s, new Date().getHours(), typeof l?.cpu === "number" ? l.cpu : undefined).ok;
}

/** Load checks and session sharing at the slower pace now? */
export function backgroundSlow(): boolean {
  return slowNow(readLightMode(), new Date().getHours());
}

export function setBackground(level: BgLevel, opts: Partial<BgSettings> = {}, by?: string): BgSettings {
  const s = cleanBg({ ...readLightMode(), ...opts, level });
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  const tmp = FILE() + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ on: s.level === "light", ...s, at: Date.now(), ...(by ? { by } : {}) }, null, 2));
  fs.renameSync(tmp, FILE());
  return s;
}

/** Rule 130's switch, kept for older callers. */
export function setLightMode(on: boolean, by?: string): void {
  setBackground(on ? "light" : "full", {}, by);
}

export const LIGHT_ON_TEXT = bgReply({ level: "light", from: 1, to: 6, quietCpu: 40 });
export const LIGHT_OFF_TEXT = bgReply({ level: "full", from: 1, to: 6, quietCpu: 40 });
