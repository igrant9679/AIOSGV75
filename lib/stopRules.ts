/**
 * Rule 298: when Daedalus's own server stopped by itself, and why. Pure (no imports that stay in the running code):
 * scripts/test-stops.mjs. lib/serverStops.ts reads the files.
 *
 * WINAI5's server was gone for four and a half minutes (2026-12-30, 7:46 PM) while the computer ran on. Rule 131 could
 * only say "Windows kept running", Health said everything was fine, and the reason was in log files on that machine
 * that nothing showed. Those files say enough: data\server-events.log (each start, a sign of life every 10 minutes, an
 * exit), data\server.log (server.cmd's own line with the exit code), data\update.log and data\watchdog.log (the stops
 * that were meant). A stop that was meant, or that came with Windows, is not listed.
 */
import type { ServerStop, StopKind } from "./restartRules";

/** One run of the server, from data\server-events.log. */
export interface Life {
  pid: number;
  start: number;
  /** its last line */
  last: number;
  /** the app's own exit line, or the signal it was sent */
  exit?: number;
  signal?: string;
  rssMb?: number;
  /** how full the computer's memory was at its last sign of life, in percent */
  memPct?: number;
}

const LINE = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) \[pid (\d+)\] (.*)$/;
const localMs = (d: string, t: string) => new Date(`${d}T${t}`).getTime();

export function livesFrom(events: string): Life[] {
  const out: Life[] = [];
  for (const raw of events.split(/\r?\n/)) {
    const m = LINE.exec(raw);
    if (!m) continue;
    const t = localMs(m[1], m[2]);
    const pid = Number(m[3]);
    if (!Number.isFinite(t)) continue;
    if (m[4].startsWith("started - ")) {
      out.push({ pid, start: t, last: t });
      continue;
    }
    let life: Life | undefined;
    for (let i = out.length - 1; i >= 0 && !life; i--) if (out[i].pid === pid) life = out[i];
    if (!life) continue;
    life.last = Math.max(life.last, t);
    const rss = /\brss (\d+)MB/.exec(m[4]);
    if (rss) life.rssMb = Number(rss[1]);
    const mem = /\bcomputer: memory (\d+)%/.exec(m[4]);
    if (mem) life.memPct = Number(mem[1]);
    const exit = /^exit - code (-?\d+)/.exec(m[4]);
    if (exit) life.exit = Number(exit[1]);
    const sig = /^received (SIG[A-Z]+)/.exec(m[4]);
    if (sig) life.signal = sig[1];
  }
  return out;
}

/** server.cmd's own lines: only the time of day can be read in every language of Windows. */
export interface Mark {
  start: boolean;
  /** seconds since midnight */
  sec: number;
  code?: number;
}

export function marksFrom(log: string): Mark[] {
  const out: Mark[] = [];
  const re = /^===== .*?(\d{1,2})[:.](\d\d)[:.](\d\d)(?:[.,]\d+)? server\.cmd: (starting|server ended, exit code (-?\d+)) =====/;
  for (const raw of log.split(/\r?\n/)) {
    const m = re.exec(raw);
    if (!m) continue;
    out.push({ start: m[4] === "starting", sec: Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]), ...(m[5] !== undefined ? { code: Number(m[5]) } : {}) });
  }
  return out;
}

const DAY = 86_400_000;
/** The newest moment at or before `to` with that time of day. */
function placed(sec: number, to: number): number {
  const d = new Date(to);
  const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const t = midnight + sec * 1000;
  return t > to + 1000 ? t - DAY : t;
}

/** The times a stop was meant: an update's restart, a restart asked for in the app. */
export function meantFrom(updateLog: string, watchdogLog: string): number[] {
  const out: number[] = [];
  for (const m of updateLog.matchAll(/^=== (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) Restarting/gm)) out.push(localMs(m[1], m[2]));
  for (const m of watchdogLog.matchAll(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) \[[^\]]*\] restart requested by the app/gm)) out.push(localMs(m[1], m[2]));
  return out.filter(Number.isFinite);
}

const CTRL_C = 0xc000013a;
/** Windows' own error codes begin with 0xC; cmd.exe prints them as negative numbers. */
const isNt = (code: number) => code >>> 0 >= 0xc0000000 && code >>> 0 < 0xd0000000;
/** Git Bash ends a Windows program with 128 + the signal: SIGHUP, SIGQUIT, SIGKILL, SIGTERM (its Ctrl+C, 130, is "closed"). */
const BASH = new Set([129, 131, 137, 143]);

/** Ctrl+C or Ctrl+Break rather than a window that closed: the signal says so, and without one the number. */
const byKey = (signal: string | undefined, code: number | undefined): boolean => (signal ? /^SIG(?:INT|BREAK)$/.test(signal) : code === 130 || (code !== undefined && code >>> 0 === CTRL_C));
/** What ended it, from its exit code and what it wrote itself. */
export function kindOf(o: { code?: number; exit?: number; signal?: string; dump?: boolean; report?: string }): StopKind {
  if (o.report !== undefined && /memory|heap/i.test(o.report)) return "memory";
  if (o.signal || o.exit === 130 || o.code === 130 || (o.code !== undefined && o.code >>> 0 === CTRL_C)) return "closed";
  if (o.dump || o.report !== undefined) return "crash";
  // 134: Node gave up on an error of its own, nearly always no memory left for it; it has no report to say so
  if (o.code === 134) return "memory";
  if (o.code !== undefined && isNt(o.code)) return "crash";
  if (o.exit !== undefined) return "left";
  if (o.code === 1 || o.code === -1 || (o.code !== undefined && BASH.has(o.code))) return "ended";
  return o.code === undefined ? "unknown" : "left";
}

export interface StopFacts {
  /** data\server-events.log, data\server.log (older parts first), the end of data\update.log, data\watchdog.log */
  events: string;
  log: string;
  updateLog: string;
  watchdogLog: string;
  /** Windows' own restarts and stops (rule 131), and when it last started */
  downs: { kind: string; back: number }[];
  bootAt?: number;
  /** crash dumps and Node's crash reports: when each was written, and what a report names as the reason */
  dumps: number[];
  reports: { at: number; why: string }[];
}

/** A stop ended with -1 and back this soon: update.cmd, or someone who stopped and started it by hand. */
export const BY_HAND_MS = 60_000;

/** Every time the server stopped without anybody meaning it to, oldest first. */
export function stopsFrom(f: StopFacts, now: number, days = 14): ServerStop[] {
  const lives = livesFrom(f.events).sort((a, b) => a.start - b.start);
  const marks = marksFrom(f.log);
  const meant = meantFrom(f.updateLog, f.watchdogLog);
  const out: ServerStop[] = [];
  let mi = marks.length;
  for (let i = lives.length - 1; i > 0; i--) {
    const b = lives[i];
    // the run before it: a second server that was started by mistake and gave up at once is not "the" server
    let a: Life | undefined;
    for (let j = i - 1; j >= 0 && !a; j--) if (!lives.some((x, k) => k !== j && x.start <= lives[j].start && x.last > lives[j].last && x !== b)) a = lives[j];
    if (!a || b.start < a.last || lives.some((x) => x !== b && x.start < b.start && x.last > b.start)) continue;
    // server.cmd's line for this start, and the line just before it: how the one before it ended
    let at: number | undefined;
    let code: number | undefined;
    for (let k = mi - 1; k >= 0; k--) {
      if (!marks[k].start) continue;
      const t = placed(marks[k].sec, b.start);
      if (b.start - t > 20_000) continue;
      mi = k;
      const e = marks[k - 1];
      if (e && !e.start) {
        const te = placed(e.sec, b.start);
        if (te >= a.last - 2_000) {
          at = te;
          code = e.code;
        }
      }
      break;
    }
    if (now - b.start > days * DAY) break;
    const from = a.last - 5_000;
    if (meant.some((t) => t >= from && t <= b.start)) continue;
    if (f.downs.some((d) => d.kind !== "sleep" && d.back >= from && d.back <= b.start + 60_000)) continue;
    if (f.bootAt !== undefined && f.bootAt >= from && f.bootAt <= b.start) continue;
    if (code === -1 && at !== undefined && b.start - at < BY_HAND_MS) continue;
    const near = (t: number) => t >= (at ?? a!.last) - 120_000 && t <= b.start + 60_000;
    const report = f.reports.filter((r) => near(r.at)).pop();
    const kind = kindOf({ code, exit: a.exit, signal: a.signal, dump: f.dumps.some(near), report: report?.why });
    const shown = code ?? a.exit;
    const s: ServerStop = { kind, last: a.last, back: b.start };
    if (at !== undefined) s.at = Math.min(at, b.start);
    else if (a.exit !== undefined) s.at = a.last;
    if (shown !== undefined && shown !== -1) s.code = isNt(shown) ? `0x${(shown >>> 0).toString(16)}` : String(shown);
    if (a.memPct !== undefined) s.memPct = a.memPct;
    if (a.rssMb !== undefined) s.rssMb = a.rssMb;
    // server.cmd writes its lines only when it was started without a window (--log)
    if (kind === "closed" && marks.some((m) => m.start && Math.abs(placed(m.sec, a!.start) - a!.start) <= 20_000)) s.hidden = byKey(a.signal, shown) ? "key" : "window";
    out.unshift(s);
  }
  return out;
}
