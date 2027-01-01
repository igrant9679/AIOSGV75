/**
 * Rule 272: every program counts. Pure, no imports: scripts/test-cpu-look.mjs.
 *
 * 2026-12-30: WINAI5 was often at 100% and Daedalus could name 7 of the 57% in use at one moment. Two blind spots:
 * `Get-Process` shows no processor time for protected programs (212 of 501 on Raider18: Windows' services, drivers, the
 * antivirus), which counted as zero; and a program that starts and ends between two readings a minute apart was never
 * seen, which is what a test run is made of (a fresh program per test file). The minute's sample now takes everybody's
 * times from Windows' own list; for the second there is a short look (scripts/cpu-look.ps1: four readings a second for
 * 20 seconds, exact totals for programs that ended meanwhile) when a good part of the processor stays unexplained.
 */

/** One program as Windows lists it. */
export interface Prog {
  pid: number;
  parent?: number;
  name: string;
  cmd?: string;
  /** when it started, ms */
  born?: number;
}
/** What the look saw of one program. */
export interface LookProg extends Prog {
  /** processor time during the look, ms */
  used: number;
  /** it started during the look */
  fresh?: boolean;
}
export interface LookSeen {
  ms: number;
  cores: number;
  progs: LookProg[];
}

export interface LookPart {
  /** "session" = a coding session and everything it started */
  kind: "session" | "own" | "program";
  who: string;
  /** % of the whole machine */
  pct: number;
  /** programs that started during the look */
  starts?: number;
  /** what it was mostly made of: "vitest ×34" */
  what?: string;
}
/** A look, as the heartbeat carries it. */
export interface CpuLook {
  at: number;
  seconds: number;
  /** % of the processor in use during the look */
  busy: number;
  parts: LookPart[];
  /** programs that started during the look */
  starts: number;
}

const WINDOWS: [RegExp, string][] = [
  [/^wmiprvse$/i, "Windows' information service (WMI)"],
  [/^(msmpeng|nissrv|mpdefendercoreservice)$/i, "Windows Defender"],
  [/^(norton\w*|nll\w*)$/i, "Norton"],
  [/^(asw\w*|avast\w*|afwserv)$/i, "the antivirus"],
  [/^search(indexer|protocolhost|filterhost)$/i, "Windows Search"],
  [/^workloadssessionhost$/i, "Windows' AI features"],
  [/^(tiworker|trustedinstaller|mousocoreworker|usoclient|wuauclt)$/i, "Windows Update"],
  [/^compattelrunner$/i, "Windows' own telemetry"],
  [/^dwm$/i, "Windows' screen drawing"],
  [/^wudfhost$/i, "a device driver (WUDFHost)"],
  [/^(system|registry|memcompression|memory compression|secure system|interrupts)$/i, "Windows itself"],
  [/^svchost$/i, "Windows' services"],
  [/^conhost$/i, "console windows"],
];
/** A Windows program by what it is for; anything else keeps its name. */
export function plainName(name: string): string {
  const base = name.replace(/\.exe$/i, "");
  return WINDOWS.find(([re]) => re.test(base))?.[1] ?? base;
}

/** Rule 340: the helpers a Next.js build starts. "processChild.js 2.7 GB" (2026-12-31) told nobody that it was a build. */
export const NEXT_HELPER = /[\\/]next[\\/]dist[\\/]compiled[\\/]jest-worker[\\/]/i;

const TOOLS: [RegExp, string][] = [
  [/\bvitest\b|[\\/]tinypool[\\/]/i, "vitest"],
  [NEXT_HELPER, "next build"], // before jest: Next's helpers run through its copy of "jest-worker"
  [/\bjest\b/i, "jest"],
  [/\bplaywright\b/i, "Playwright"],
  [/[\\/]typescript[\\/]|\btsc(\.js)?\b/i, "tsc"],
  [/[\\/]next[\\/]dist[\\/].*\bbuild\b/i, "next build"],
  [/\beslint\b/i, "eslint"],
  [/[\\/]vite[\\/]/i, "vite"],
  [/[\\/]esbuild[\\/]/i, "esbuild"],
  [/\bpytest\b/i, "pytest"],
];
/** The tool a script runner runs, from its command line: "vitest" says more than the worker's file name. */
export function toolName(cmd: string | undefined): string | null {
  return cmd ? (TOOLS.find(([re]) => re.test(cmd))?.[1] ?? null) : null;
}

/**
 * The pid's line of parents, nearest first. A parent that started after its child is another program that got the same
 * number, so the line ends there.
 */
export function parentsOf<T extends Prog>(p: T, by: Map<number, T>): T[] {
  const out: T[] = [];
  const seen = new Set([p.pid]);
  let at = p;
  while (out.length < 40 && at.parent && !seen.has(at.parent)) {
    const up = by.get(at.parent);
    if (!up || (up.born && at.born && up.born > at.born + 1000)) break;
    out.push(up);
    seen.add(up.pid);
    at = up;
  }
  return out;
}

/** Who used the processor: each coding session with everything it started, Daedalus with its own, every other program by name. */
export function whoUses(seen: LookSeen, o: { at: number; sessions: { pid: number; name: string }[]; server?: number; app?: string; label?: (p: Prog) => string; show?: number }): CpuLook {
  const span = Math.max(1, seen.ms * seen.cores);
  const by = new Map(seen.progs.map((p) => [p.pid, p]));
  const names = new Map(o.sessions.map((s) => [s.pid, s.name]));
  const label = o.label ?? ((p: Prog) => plainName(p.name));
  type Sum = LookPart & { used: number; made: Map<string, { n: number; used: number }> };
  const parts = new Map<string, Sum>();
  let used = 0;
  let starts = 0;
  for (const p of seen.progs) {
    if (p.pid === 0) continue; // "idle" is what nobody used
    used += p.used;
    if (p.fresh) starts++;
    const line = [p, ...parentsOf(p, by)];
    // the nearest one says whose it is: a session Daedalus started is that session's work
    const owner = line.find((x) => names.has(x.pid) || x.pid === o.server);
    const what = toolName(p.cmd) ?? label(p);
    const kind = !owner ? "program" : owner.pid === o.server ? "own" : "session";
    const who = kind === "program" ? what : kind === "own" ? (o.app ?? "Daedalus") : names.get(owner!.pid)!;
    const key = `${kind}|${who}`;
    const g: Sum = parts.get(key) ?? { kind, who, pct: 0, used: 0, made: new Map() };
    g.used += p.used;
    if (p.fresh) g.starts = (g.starts ?? 0) + 1;
    const m = g.made.get(what) ?? { n: 0, used: 0 };
    m.n++;
    m.used += p.used;
    g.made.set(what, m);
    parts.set(key, g);
  }
  const list = [...parts.values()]
    .map(({ used: u, made, ...g }): LookPart => {
      const top = [...made].filter(([, m]) => m.used >= u * 0.15).sort((a, b) => b[1].used - a[1].used).slice(0, 2);
      return { ...g, pct: Math.round((100 * u) / span), ...(g.kind !== "program" && top.length ? { what: top.map(([n, m]) => `${n}${m.n > 1 ? ` ×${m.n}` : ""}`).join(", ") } : {}) };
    })
    .filter((g) => g.pct >= 1)
    .sort((a, b) => b.pct - a.pct)
    .slice(0, o.show ?? 6);
  return { at: o.at, seconds: Math.round(seen.ms / 1000), busy: Math.min(100, Math.round((100 * used) / span)), parts: list, starts };
}

const quote = (s: string) => `“${s.length > 44 ? `${s.slice(0, 43).trimEnd()}…` : s}”`;
/** "the session “Blog” 41% (vitest ×34), Windows Search 8%" */
export function lookText(l: Pick<CpuLook, "parts">, n = 4): string {
  return l.parts
    .slice(0, n)
    .map((p) => `${p.kind === "session" ? `the session ${quote(p.who)}` : p.who} ${p.pct}%${p.what && p.what !== p.who ? ` (${p.what})` : ""}`)
    .join(", ");
}

/** The share of what was in use that coding sessions and what they started took, 0 to 1. */
export function sessionShare(l: Pick<CpuLook, "busy" | "parts">): number {
  return l.busy > 0 ? l.parts.filter((p) => p.kind === "session").reduce((a, p) => a + p.pct, 0) / l.busy : 0;
}

/** Look again at most this often, and only after two samples in a row asked for it. */
export const LOOK_EVERY = 15 * 60_000;
/** A look says something about now for this long. */
export const LOOK_FRESH = 30 * 60_000;
/** Does this sample ask for a look: very busy, or busy with a fifth of the machine that no name explains? */
export const wantsLook = (l: { cpu?: number; rest?: number }): boolean => typeof l.cpu === "number" && (l.cpu >= 85 || (l.cpu >= 40 && (l.rest ?? 0) >= 20));
export const lookDue = (o: { now: number; lastAt?: number; asked: number }): boolean => o.asked >= 2 && o.now - (o.lastAt ?? 0) >= LOOK_EVERY;

const word = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : 0);
/** What another machine's report (or this one's file) says, trusted for showing only. */
export function cleanLook(raw: unknown): CpuLook | undefined {
  const r = raw as Partial<CpuLook> | null;
  if (!r || typeof r !== "object" || typeof r.at !== "number" || !Array.isArray(r.parts)) return undefined;
  const parts = r.parts.slice(0, 8).flatMap((p): LookPart[] => {
    const who = word(p?.who, 80);
    const kind = p?.kind === "session" || p?.kind === "own" ? p.kind : "program";
    return who ? [{ kind, who, pct: Math.round(num(p.pct, 100)), ...(p.starts ? { starts: Math.round(num(p.starts, 1e6)) } : {}), ...(p.what ? { what: word(p.what, 80) } : {}) }] : [];
  });
  return { at: r.at, seconds: Math.round(num(r.seconds, 600)), busy: Math.round(num(r.busy, 100)), parts, starts: Math.round(num(r.starts, 1e6)) };
}
