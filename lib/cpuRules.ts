/**
 * Rule 122: what is using the processor. Pure: scripts/test-cpu.mjs.
 *
 * 2026-12-08: Idris-2 sat at 99-100% CPU for hours. Updates to it expired, questions timed out, and nothing could say
 * why: the load sample listed the biggest processes by MEMORY only, through one slow WMI query that itself timed out
 * on the busy machine, so its list came back empty. Each sample now also reads every process's processor time with a
 * cheap Get-Process and compares it with the previous sample, so it can name what used the processor in between.
 */

export interface ProcCpu {
  pid: number;
  name: string;
  /** total processor seconds since it started */
  cpu: number;
}

export interface CpuShare {
  name: string;
  count: number;
  /** % of the whole machine (all cores) over the last interval */
  pct: number;
}

/**
 * Share of the machine each program used between two readings. Processes are matched by pid AND name, so a reused pid
 * is a new process. A process that is new since the last reading (every process is read each time) counts its whole
 * total, capped at the interval. Grouped by the label `label` gives; top 6, at least 1%.
 */
export function cpuShares(prev: ProcCpu[] | null, cur: ProcCpu[], ms: number, cores: number, label: (p: ProcCpu) => string = (p) => p.name): CpuShare[] {
  if (!prev || ms <= 0 || cores <= 0) return [];
  const before = new Map(prev.map((p) => [`${p.pid}|${p.name}`, p.cpu]));
  const by = new Map<string, CpuShare>();
  const span = (ms / 1000) * cores;
  for (const p of cur) {
    const was = before.get(`${p.pid}|${p.name}`);
    const used = was === undefined ? Math.min(p.cpu, span) : p.cpu - was;
    if (!(used > 0)) continue;
    const name = label(p);
    const g = by.get(name) ?? { name, count: 0, pct: 0 };
    g.count++;
    g.pct += (100 * used) / span;
    by.set(name, g);
  }
  return [...by.values()]
    .map((g) => ({ ...g, pct: Math.min(100, Math.round(g.pct)) }))
    .filter((g) => g.pct >= 1)
    .sort((a, b) => b.pct - a.pct)
    .slice(0, 6);
}

/** Minutes the processor has been at BUSY_AT or more, carried from one sample to the next. */
export const BUSY_AT = 90;
export function busySince(prevSince: number | undefined, cpu: number | undefined, now: number): number | undefined {
  if (typeof cpu !== "number" || cpu < BUSY_AT) return undefined;
  return prevSince ?? now;
}

export const cpuText = (top: CpuShare[] | undefined, n = 4) => (top ?? []).slice(0, n).map((g) => `${g.name}${g.count > 1 ? ` ×${g.count}` : ""} ${g.pct}%`).join(", ");

/** Health's "Processor" verdict: busy for 10 minutes is a warning, and it names what is using it. */
export function cpuVerdict(l: { cpu?: number; cpuTop?: CpuShare[]; busySince?: number }, now: number): { level: "ok" | "info" | "warn"; detail: string; fix?: string } | null {
  if (typeof l.cpu !== "number") return null;
  const what = cpuText(l.cpuTop);
  const using = what ? `: ${what}` : "";
  const mins = l.busySince ? Math.round((now - l.busySince) / 60_000) : 0;
  if (l.busySince && mins >= 10) {
    return {
      level: "warn",
      detail: `The processor has been at ${BUSY_AT}% or more for ${mins} min (now ${l.cpu}%)${using}. Updates, Health and questions to this machine slow down or time out.`,
      fix: /claude/i.test(what) ? "Close Claude sessions you're done with (the Board offers it when sessions have been idle 2 hours), or wait for the work to finish." : /build/i.test(what) ? "An update is building: it finishes by itself." : "Close what you don't need, or wait for it to finish.",
    };
  }
  if (l.cpu >= BUSY_AT) return { level: "info", detail: `Busy right now (${l.cpu}%)${using}.` };
  return { level: "ok", detail: `${l.cpu}%${using}.` };
}
