/**
 * Rule 188: how much optional background work a machine does, and when. Pure (no imports): scripts/test-background.mjs.
 *
 * The owner (2026-12-18), after Idris-2 (16 GB) sat at 98% processor and missed an update: "Can there be a less
 * disruptive setting for Daedalus background services beside OFF. Are there processes that can be scheduled for the
 * middle of the night or CPU throttling?" Three levels, per machine:
 *   full   - as before.
 *   gentle - the optional heavy work (session notes, the transcript index, web-chat import, building the meaning-search
 *            index) runs in a night window, and outside it only while the processor is quiet (the last load sample under
 *            `quietCpu`%). Load checks and session sharing are slower outside the window. Searches still answer here.
 *   light  - rule 130: that work is off.
 * Never deferred at any level: heartbeats, replies, jobs, updates, Health, backups, the master's duties. The server's own
 * priority is never lowered (rule 121: below normal made a busy machine answer too slowly).
 */

export type BgLevel = "full" | "gentle" | "light";

export interface BgSettings {
  level: BgLevel;
  /** the night window, local whole hours: from (inclusive) to (exclusive); may wrap midnight */
  from: number;
  to: number;
  /** outside the window, heavy work runs only below this processor use (%) */
  quietCpu: number;
}

export const BG_DEFAULT: BgSettings = { level: "full", from: 1, to: 6, quietCpu: 40 };

const hour = (v: unknown, d: number) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 23 ? v : d);

/** A stored file, old (rule 130's {on}) or new, made safe. */
export function cleanBg(x: unknown): BgSettings {
  const o = (x ?? {}) as Record<string, unknown>;
  const level: BgLevel = o.level === "gentle" || o.level === "light" || o.level === "full" ? o.level : o.on === true ? "light" : "full";
  const from = hour(o.from, BG_DEFAULT.from);
  let to = hour(o.to, BG_DEFAULT.to);
  if (to === from) to = (from + 5) % 24;
  const q = typeof o.quietCpu === "number" && Number.isFinite(o.quietCpu) ? Math.round(o.quietCpu) : BG_DEFAULT.quietCpu;
  return { level, from, to, quietCpu: Math.min(90, Math.max(10, q)) };
}

/** Is this local hour inside the window? */
export function inWindow(s: Pick<BgSettings, "from" | "to">, localHour: number): boolean {
  return s.from < s.to ? localHour >= s.from && localHour < s.to : localHour >= s.from || localHour < s.to;
}

/**
 * May optional heavy work run now? `cpu` is this machine's last load sample (undefined when it is older than 5 minutes
 * or unknown: then only the window counts, because "unknown" is not "quiet").
 */
export function heavyAllowed(s: BgSettings, localHour: number, cpu?: number): { ok: boolean; why: string } {
  if (s.level === "full") return { ok: true, why: "full" };
  if (s.level === "light") return { ok: false, why: "light mode" };
  if (inWindow(s, localHour)) return { ok: true, why: "night window" };
  if (typeof cpu === "number" && cpu < s.quietCpu) return { ok: true, why: `processor quiet (${cpu}%)` };
  return { ok: false, why: typeof cpu === "number" ? `processor busy (${cpu}%)` : "outside the night window" };
}

/** Sample load and share sessions at the slower pace now? */
export function slowNow(s: BgSettings, localHour: number): boolean {
  return s.level === "light" || (s.level === "gentle" && !inWindow(s, localHour));
}

const hh = (h: number) => `${h === 0 ? 12 : h > 12 ? h - 12 : h} ${h < 12 ? "AM" : "PM"}`;

/** "1 AM to 6 AM" */
export function windowText(s: Pick<BgSettings, "from" | "to">): string {
  return `${hh(s.from)} to ${hh(s.to)}`;
}

/** The setup target for Gentle with its window: "night-01-06-40" (rule 33's name pattern holds). */
export function gentleTarget(s: Pick<BgSettings, "from" | "to" | "quietCpu">): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `night-${p(s.from)}-${p(s.to)}-${p(s.quietCpu)}`;
}

/** The other way: null when it isn't one ("daedalus" = the defaults). */
export function parseGentleTarget(t: string): BgSettings | null {
  if (t === "daedalus") return { ...BG_DEFAULT, level: "gentle" };
  const m = /^night-(\d{2})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return null;
  const [from, to, q] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (from > 23 || to > 23 || from === to || q < 10 || q > 90) return null;
  return cleanBg({ level: "gentle", from, to, quietCpu: q });
}

/** The setup job's reply. */
export function bgReply(s: BgSettings): string {
  if (s.level === "light") return "Light mode is on here: session notes, the transcript index, web-chat import and building the meaning-search index are off (searches ask another machine), load is checked every 2 minutes instead of every minute, and sessions are shared every 10 minutes instead of 5. Updates, replies, jobs, Health and backups carry on as before.";
  if (s.level === "gentle")
    return `Gentle is on here: session notes, the transcript index, web-chat import and building the meaning-search index run from ${windowText(s)}, and during the day only while the processor is under ${s.quietCpu}%. Outside those hours load is checked every 2 minutes and sessions are shared every 10. Replies, jobs, updates, Health and backups never wait.`;
  return "Background work is back to full here: session notes, the transcript index, web-chat import and meaning search run whenever there is work, load is checked every minute and sessions are shared every 5 minutes.";
}
