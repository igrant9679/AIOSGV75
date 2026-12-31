/**
 * Rule 175: how the model picker's choices turned out (LevelUp "Daedalus Tasks" #17, the owner's go, 2026-12-15).
 * Pure and client-safe: no imports. Tested by scripts/test-pick-track.mjs.
 *
 * Two pickers choose a worker and model: Work's Smart assign (a Hermes Bot, or Claude when the Bot can't answer) and a
 * project run's picker (rule 161). Neither kept score. A project run already keeps every attempt (`history`), so its
 * records are read from the runs themselves; a Work task now keeps the pick it was given (`pick` on the task, set by
 * Smart assign) and its outcome is read from the task. Nothing new is stored for runs.
 *
 * Outcomes, judged on the pick's own attempt:
 *   done       the picked worker's first attempt was accepted (or, for Work, the job finished without an error)
 *   escalated  its attempt failed and another attempt (another worker or tier) finished the task, or is still trying
 *   failed     its attempt failed and the task failed
 *   changed    the owner gave the Work task to someone else before it ran (the pick wasn't tried)
 *   not used   the run placed the task elsewhere (no machine had the picked Bot), or the Work task was dismissed unrun
 *   waiting / running  not judged yet
 */

export type PickOutcome = "waiting" | "running" | "done" | "escalated" | "failed" | "changed" | "not used";

export interface PickRecord {
  source: "run" | "work";
  /** run:<run id>:<task id> or work:<task id> */
  id: string;
  title: string;
  /** who picked: "Hermes · neon", or "Claude" when Smart assign fell back */
  picker: string;
  /** what was picked: "Claude (sonnet)", "Hermes · neon (gemini-4-neon)", "Codex", "you" */
  choice: string;
  at: number;
  outcome: PickOutcome;
  /** how long the picked worker took, when its attempt ended */
  ms?: number;
  /** the run's title, for run tasks */
  run?: string;
}

/** The pick a Work task keeps (RepoTask.pick). `ruled`: the owner's routing rule chose the place, so it isn't the picker's. */
export interface WorkPick {
  by: string;
  choice: string;
  at: number;
  ruled?: boolean;
}

const TOOL_NAMES: Record<string, string> = { claude: "Claude", codex: "Codex", hermes: "Hermes", glm: "GLM", gemini: "Gemini", acp: "ACP agent", abacus: "Abacus AI", local: "Local model" };

/** One way of naming a worker, for both pickers, so their choices group together. */
export function choiceOf(p: { tool?: string; bot?: string; model?: string }): string {
  const name = p.tool === "hermes" && p.bot ? `Hermes · ${p.bot}` : (TOOL_NAMES[p.tool ?? ""] ?? (p.tool || "?"));
  return `${name}${p.model ? ` (${p.model})` : ""}`;
}

type Note = { at: number; outcome: string; tool?: string; bot?: string };
type RunLike = {
  id: string;
  title: string;
  createdAt: number;
  picker?: { bot: string };
  tasks: {
    id: string;
    title: string;
    status: string;
    pick?: { tool: string; model?: string; bot?: string };
    history?: Note[];
    startedAt?: number;
  }[];
};

const PASSED = ["passed", "unreviewed"];
/** attempts that say nothing about the worker: it was told to carry on, or a machine never picked the task up */
const NEUTRAL = ["continued", "not picked up"];

export function runPickRecords(runs: RunLike[]): PickRecord[] {
  const out: PickRecord[] = [];
  for (const r of runs) {
    if (!r.picker?.bot || !Array.isArray(r.tasks)) continue;
    for (const t of r.tasks) {
      if (!t.pick) continue;
      const rec = { source: "run" as const, id: `run:${r.id}:${t.id}`, title: t.title, picker: `Hermes · ${r.picker.bot}`, choice: choiceOf(t.pick), at: t.startedAt ?? r.createdAt, run: r.title };
      const first = (t.history ?? []).find((h) => !NEUTRAL.includes(h.outcome));
      if (!first) {
        out.push({ ...rec, outcome: t.status === "pending" ? "waiting" : t.status === "failed" ? "not used" : t.status === "done" ? "not used" : "running" });
        continue;
      }
      // the first real attempt must be the picked worker's (an older note has no bot: the tool decides)
      const used = first.tool === t.pick.tool && (!t.pick.bot || !first.bot || first.bot === t.pick.bot);
      if (!used) {
        out.push({ ...rec, outcome: "not used" });
        continue;
      }
      const ms = t.startedAt && first.at >= t.startedAt ? first.at - t.startedAt : undefined;
      if (PASSED.includes(first.outcome)) out.push({ ...rec, outcome: "done", ms });
      else out.push({ ...rec, outcome: t.status === "failed" ? "failed" : "escalated", ms });
    }
  }
  return out;
}

type WorkLike = {
  id: string;
  title: string;
  status: string;
  assignedBy?: string;
  pick?: WorkPick;
  job?: { startedAt: number };
  result?: { at: number; error?: string };
};

export function workPickRecords(tasks: WorkLike[]): PickRecord[] {
  const out: PickRecord[] = [];
  for (const t of tasks) {
    const p = t.pick;
    if (!p || p.ruled || typeof p.by !== "string" || typeof p.choice !== "string") continue;
    const rec = { source: "work" as const, id: `work:${t.id}`, title: t.title, picker: p.by.slice(0, 80), choice: p.choice.slice(0, 120), at: p.at };
    // ran after the pick? Only then is the result the pick's
    const ran = !!t.job && t.job.startedAt >= p.at;
    if (!ran) {
      out.push({ ...rec, outcome: t.assignedBy !== "smart" ? "changed" : t.status === "dismissed" || t.status === "done" ? "not used" : "waiting" });
      continue;
    }
    if (t.status === "doing" || !t.result || t.result.at < t.job!.startedAt) {
      out.push({ ...rec, outcome: t.status === "doing" ? "running" : t.assignedBy !== "smart" ? "changed" : "waiting" });
      continue;
    }
    out.push({ ...rec, outcome: t.result.error ? "failed" : "done", ms: Math.max(0, t.result.at - t.job!.startedAt) });
  }
  return out;
}

export interface PickStat {
  picker: string;
  choice: string;
  total: number;
  done: number;
  escalated: number;
  failed: number;
  changed: number;
  notUsed: number;
  open: number;
  /** done ÷ (done + escalated + failed); null until one was judged */
  rate: number | null;
  /** average time of the picked worker's attempts that ended */
  avgMs: number | null;
}

/** Per picker and choice, most used first; `since` drops older records. */
export function pickStats(records: PickRecord[], since = 0): PickStat[] {
  const m = new Map<string, PickStat & { msSum: number; msN: number }>();
  for (const r of records) {
    if (r.at < since) continue;
    const k = `${r.picker}\u0000${r.choice}`;
    const s = m.get(k) ?? { picker: r.picker, choice: r.choice, total: 0, done: 0, escalated: 0, failed: 0, changed: 0, notUsed: 0, open: 0, rate: null, avgMs: null, msSum: 0, msN: 0 };
    s.total++;
    if (r.outcome === "done") s.done++;
    else if (r.outcome === "escalated") s.escalated++;
    else if (r.outcome === "failed") s.failed++;
    else if (r.outcome === "changed") s.changed++;
    else if (r.outcome === "not used") s.notUsed++;
    else s.open++;
    if (typeof r.ms === "number") {
      s.msSum += r.ms;
      s.msN++;
    }
    m.set(k, s);
  }
  return [...m.values()]
    .map(({ msSum, msN, ...s }) => {
      const judged = s.done + s.escalated + s.failed;
      return { ...s, rate: judged ? s.done / judged : null, avgMs: msN ? Math.round(msSum / msN) : null };
    })
    .sort((a, b) => b.total - a.total || a.picker.localeCompare(b.picker) || a.choice.localeCompare(b.choice));
}

/** One sentence for the page's heading. */
export function pickSummary(stats: PickStat[]): string {
  const judged = stats.reduce((n, s) => n + s.done + s.escalated + s.failed, 0);
  if (!stats.length) return "No picks yet: they appear here once Smart assign or a run's picker has chosen a worker.";
  if (!judged) {
    const all = stats.reduce((n, s) => n + s.total, 0);
    return all === 1 ? "One pick so far; it hasn't finished yet." : `${all} picks so far; none has finished yet.`;
  }
  const done = stats.reduce((n, s) => n + s.done, 0);
  return `${done} of ${judged} picked workers finished their task on the first try (${Math.round((done / judged) * 100)}%).`;
}
