/**
 * A Hermes Bot picks each project-run task's worker and model (rule 161). Pure: tested by scripts/test-run-picks.mjs.
 *
 * The picker is offered only what the fleet can run: Claude (opus / sonnet / haiku), Codex, Hermes on a free Nous model,
 * and each Hermes Bot on a machine that is on, with its plan's models. Its answer is checked against that list; a pick
 * the task can't use (Hermes answer-only can't read files: its file toolset also writes) is dropped. A pick is used for
 * the task's FIRST attempt at the tier the planner gave it; after a failure the usual ladder takes over.
 */
// kept import-free so the test runs it directly; these two match lib/repoTaskRules.ts (MODEL_NAME_RE, modelMenu's Hermes branch)
const MODEL_NAME_RE = /^[a-z0-9][a-z0-9._:-]{0,79}$/i;
const ULTRA = ["gemini-4-neon", "gemini-4-hydrogen", "gemini-4-carbon", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"];
const botModels = (b: { model?: string; provider?: string }): string[] => ((b.provider ? b.provider === "google-ai-ultra" : /^gemini-4/i.test(b.model ?? "")) ? ULTRA : b.model ? [b.model] : []);

export interface PickOption {
  id: string;
  tool: "claude" | "codex" | "hermes";
  model?: string;
  bot?: string;
  label: string;
}

export interface RunPick {
  tool: "claude" | "codex" | "hermes";
  model?: string;
  bot?: string;
  why: string;
}

/** What the picker may choose from: Claude's three models, Codex, free Hermes, and each Bot on each of its models. */
export function pickOptions(bots: { name: string; model?: string; provider?: string }[]): PickOption[] {
  const out: PickOption[] = [
    { id: "claude:opus", tool: "claude", model: "opus", label: "Claude Opus: strongest, for design, many files, risky changes" },
    { id: "claude:sonnet", tool: "claude", model: "sonnet", label: "Claude Sonnet: solid everyday coding" },
    { id: "claude:haiku", tool: "claude", model: "haiku", label: "Claude Haiku: small, clear tasks; uses little of the plan" },
    { id: "codex", tool: "codex", label: "Codex: everyday coding on the ChatGPT plan" },
    { id: "hermes", tool: "hermes", label: "Hermes on a free Nous model: short text answers and web lookups; can't read the project's files unless the task may edit" },
  ];
  const seen = new Set<string>();
  for (const b of bots) {
    if (!b.name || b.name === "default" || seen.has(b.name)) continue;
    seen.add(b.name);
    for (const m of botModels(b)) out.push({ id: `bot:${b.name}:${m}`, tool: "hermes", bot: b.name, model: m, label: `Hermes · ${b.name} on ${m}` });
  }
  return out;
}

export interface PickTask {
  id: string;
  title: string;
  brief: string;
  tier: string;
  access: "answer" | "edit";
  needsWeb: boolean;
  readsFolder?: boolean;
  checks?: string[];
}

export function runPickPrompt(run: { title: string; brief: string }, tasks: PickTask[], options: PickOption[]): string {
  return [
    "You choose which AI worker and model does each task of a software project run. You only choose: you do not do the tasks.",
    "Match the worker to the work: the strongest model only for hard or risky work, lighter and cheaper ones for small clear tasks, so the owner's plans last. A task that must read the project's files but may not edit them can't go to a Hermes option.",
    `The run: ${run.title}`,
    `<brief>\n${run.brief.slice(0, 1500)}\n</brief>`,
    "<options>",
    JSON.stringify(options.map((o) => ({ id: o.id, what: o.label }))),
    "</options>",
    "<tasks>",
    JSON.stringify(tasks.map((t) => ({ id: t.id, title: t.title, brief: t.brief.slice(0, 500), planned_tier: t.tier, may_edit_files: t.access === "edit", needs_web: t.needsWeb, must_read_files: !!t.readsFolder, must_pass_checks: t.checks ?? [] }))),
    "</tasks>",
    'Answer with ONLY JSON: {"tasks":[{"id":"t1","choice":"<an option id>","why":"short reason"}]}',
  ].join("\n");
}

/** Can this task use this option at all? */
export function pickFits(o: PickOption, t: Pick<PickTask, "access" | "readsFolder">): boolean {
  return !(o.tool === "hermes" && t.access === "answer" && t.readsFolder);
}

/** The picker's answer, checked: only offered options, only for tasks that can use them. */
export function readRunPicks(answer: unknown, tasks: PickTask[], options: PickOption[]): Map<string, RunPick> {
  const out = new Map<string, RunPick>();
  const list = answer && typeof answer === "object" && Array.isArray((answer as { tasks?: unknown }).tasks) ? (answer as { tasks: unknown[] }).tasks : [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const x = raw as { id?: unknown; choice?: unknown; why?: unknown };
    const t = tasks.find((y) => y.id === x.id);
    const o = options.find((y) => y.id === x.choice);
    if (!t || !o || out.has(t.id) || !pickFits(o, t)) continue;
    const why = typeof x.why === "string" ? x.why.replace(/\s+/g, " ").trim().slice(0, 160) : "";
    out.set(t.id, { tool: o.tool, ...(o.model && MODEL_NAME_RE.test(o.model) ? { model: o.model } : {}), ...(o.bot ? { bot: o.bot } : {}), why });
  }
  return out;
}

/** "Hermes · neon (gemini-4-carbon)" / "Claude (opus)" / "Codex" */
export function pickLabel(p: Pick<RunPick, "tool" | "model" | "bot">): string {
  const name = p.tool === "hermes" ? (p.bot ? `Hermes · ${p.bot}` : "Hermes") : p.tool === "claude" ? "Claude" : "Codex";
  return `${name}${p.model ? ` (${p.model})` : ""}`;
}

/** The tool order for a task: the pick first, then the tier's usual order without it. */
export function orderWithPick<T extends string>(usual: T[], pick?: { tool: T }): T[] {
  if (!pick) return usual;
  return [pick.tool, ...usual.filter((x) => x !== pick.tool)];
}

/** Is the pick still the one to use? Only on the first attempt at the tier the planner gave. */
export function pickApplies(t: { pick?: unknown; tier: string; workTier: string; attemptsAtTier: number }): boolean {
  return !!t.pick && t.workTier === t.tier && t.attemptsAtTier === 0;
}
