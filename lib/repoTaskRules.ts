/**
 * The pure rules behind Work (/work, lib/repoTasks.ts): stable task ids, which repository a git
 * remote points at, and who a task should go to when Mission Control assigns it. No I/O, so
 * scripts/test-repo-tasks.mjs tests it directly.
 */

/** FNV-1a, 64-bit as two 32-bit halves: a short, stable id with no imports. */
export function stableId(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `t${h1.toString(36)}${h2.toString(36)}`;
}

/** The same task written slightly differently keeps its id: case, spacing, markdown and trailing punctuation don't count. */
export function normalizeText(t: string): string {
  return t
    .toLowerCase()
    .replace(/[*_`]/g, "")
    .replace(/\[(.*?)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/[.:;,!\s]+$/, "")
    .trim();
}

export const taskId = (repo: string, source: string, text: string) => stableId(`${repo.toLowerCase()}|${source}|${normalizeText(text)}`);

/** "https://github.com/owner/name(.git)" or "git@github.com:owner/name.git" → "owner/name" (lowercase), else null. */
export function repoOfRemote(url: string): string | null {
  const m = String(url).trim().match(/github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/**
 * Things only the owner can do. An instruction that STARTS with one of these verbs is addressed to a
 * person ("Sign in to Gemini", "Paste the three app secrets", "Merge #100"); anywhere else the same word
 * is usually a feature ("Add weekly digest email", "Merge variable resolution"), so it doesn't count.
 * Secrets, passwords and the owner's own accounts count wherever they appear.
 */
const OWNER_START =
  /^(?:\d+\s*[—–.-]\s*)?(sign ?in|log ?in|approve|decide|confirm|reply|respond|paste|enter your|add your|pay|buy|purchase|renew|choose|pick|accept|sign the|upload your|publish (it|the|this|that|your|a|an)|put it live|go live|switch (each|it) on|turn on|run (update|the installer))\b/i;
/**
 * "Merge" / "Review" are the owner's when what follows, within a few words, is a pull request, change,
 * branch, plan or draft ("Merge #100", "Merge Velocity's OpenRouter change", "Review the plan"), not a
 * feature that merely contains the word ("Merge variable live-resolution … job changes").
 */
const OWNER_MERGE = /^(?:\d+\s*[—–.-]\s*)?(merge|review)\s+(?:(?:the|this|that|your|my)\s+)?(?:#\d+|prs?\b|pull requests?\b|(?:[\w'’.#-]+\s+){0,3}(?:changes?|prs?|pull requests?|branch|plan|draft)\b)/i;
/** A secret or account the owner must provide, wherever it's mentioned ("Store the Stripe API key", "add your password"). */
const OWNER_ANYWHERE = /\b(your (account|card|key|login|password|token|api key)|(add|paste|enter|provide|store|set|rotate|create|get) (the |your |a |an )?([\w-]+ ){0,2}(secret|password|credentials?|token|api key)s?|billing|invoice)\b/i;

export type Suggested = { who: "owner"; why: string } | { who: "agent"; why: string } | { who: "nobody"; why: string };

/**
 * Who should do a task, by rules. `owner` = the source addressed it to the owner (a "waiting on you"
 * section, a review asked of them, their PR to merge). Anything else is work an AI in the fleet can
 * take, if some machine has the repository's folder.
 */
export function suggestAssignee(task: { title: string; owner: boolean; sourceKind: string }, hasFolder: boolean): Suggested {
  if (task.owner) return { who: "owner", why: "addressed to you" };
  if (OWNER_START.test(task.title.trim()) || OWNER_MERGE.test(task.title.trim()) || OWNER_ANYWHERE.test(task.title)) return { who: "owner", why: "something only you can do (a sign-in, decision, approval, secret, reply or merge)" };
  if (!hasFolder) return { who: "nobody", why: "no machine in the fleet has this repository's folder" };
  return { who: "agent", why: task.sourceKind === "issue" ? "an open issue: work for an AI in the folder" : "development work: an AI in the repository's folder can take it" };
}

/**
 * Of the places that can take a task, the best: a teammate whose folder is the repository, then this
 * machine, then a LAN machine, then the rest; within each, Claude Code first (it edits safely and can
 * be told answer-only), then Codex.
 */
/**
 * The owner's choice for coding jobs (Work → "Coding jobs go to"): one Hermes Bot, e.g. "neon" (Gemini 4 Neon on the
 * Google AI Ultra plan, 2026-12-12). Hermes Bot names: ^[a-z0-9][a-z0-9_-]{0,63}$ (rule 72).
 */
export interface Coder {
  tool: "hermes";
  bot: string;
}
export function cleanCoder(v: unknown): Coder | undefined {
  const o = v as { tool?: unknown; bot?: unknown } | null;
  return o && typeof o === "object" && o.tool === "hermes" && typeof o.bot === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(o.bot) && o.bot !== "default" ? { tool: "hermes", bot: o.bot } : undefined;
}
/** Places to pick from: only the chosen coder's when some machine with it has the folder, else all of them (the old rules). */
export function preferCoder<T extends { kind: string; tool?: string; bot?: string }>(places: T[], coder?: Coder): T[] {
  if (!coder) return places;
  const mine = places.filter((p) => p.kind === "machine" && p.tool === coder.tool && p.bot === coder.bot);
  return mine.length ? mine : places;
}

export function pickPlace<T extends { kind: "teammate" | "machine"; local?: boolean; lan?: boolean; tool?: string }>(places: T[]): T | null {
  const rank = (p: T) => (p.kind === "teammate" ? 0 : p.local ? 1 : p.lan ? 2 : 3) * 10 + (p.tool === "claude" ? 0 : p.tool === "codex" ? 1 : 2);
  return [...places].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

// ─── the owner's job rules and the picker (Work → Coding jobs) ───

/** A model name a job may carry (Claude "opus", Hermes "gemini-4-neon", Ollama "qwen4:35b"): a name, never a path or address. */
export const MODEL_NAME_RE = /^[a-z0-9][a-z0-9._:-]{0,79}$/i;
const BOT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const TOOLS = ["claude", "codex", "hermes", "glm", "pi", "acp", "abacus"];

/**
 * One of the owner's rules: tasks that match go to that tool / Bot / model / machine. Matching is by repository,
 * area and words (any one word in the title or brief); a rule with none of them matches nothing. Rules are tried in
 * order; the first whose target exists for the task's repository wins, else the next, else the coding Bot / usual rules.
 */
export interface Route {
  id: string;
  on: boolean;
  name?: string;
  /** lowercase owner/name */
  repos?: string[];
  area?: string;
  /** lowercase words or short phrases */
  words?: string[];
  to: { tool?: string; bot?: string; model?: string; host?: string };
}

export function cleanRoutes(v: unknown): Route[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: Route[] = [];
  for (const raw of v.slice(0, 40)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const to = (r.to && typeof r.to === "object" ? r.to : {}) as Record<string, unknown>;
    const tool = typeof to.tool === "string" && TOOLS.includes(to.tool) ? to.tool : undefined;
    const bot = tool === "hermes" && typeof to.bot === "string" && BOT_RE.test(to.bot) && to.bot !== "default" ? to.bot : undefined;
    const model = typeof to.model === "string" && MODEL_NAME_RE.test(to.model) ? to.model : undefined;
    const host = typeof to.host === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(to.host) ? to.host : undefined;
    if (!tool && !host) continue; // a rule must send somewhere
    const repos = Array.isArray(r.repos) ? [...new Set(r.repos.filter((x): x is string => typeof x === "string" && /^\w[\w.-]*\/\w[\w.-]*$/.test(x)).map((x) => x.toLowerCase()))].slice(0, 20) : [];
    const area = typeof r.area === "string" && r.area.trim() ? r.area.trim().slice(0, 60) : undefined;
    const words = Array.isArray(r.words) ? [...new Set(r.words.filter((x): x is string => typeof x === "string").map((x) => x.trim().toLowerCase()).filter((x) => x.length >= 2 && x.length <= 40))].slice(0, 20) : [];
    if (!repos.length && !area && !words.length) continue;
    const id = typeof r.id === "string" && /^[a-z0-9-]{1,40}$/.test(r.id) ? r.id : stableId(JSON.stringify([repos, area, words, tool, bot, model, host])).slice(0, 12);
    out.push({ id, on: r.on !== false, ...(typeof r.name === "string" && r.name.trim() ? { name: r.name.trim().slice(0, 60) } : {}), ...(repos.length ? { repos } : {}), ...(area ? { area } : {}), ...(words.length ? { words } : {}), to: { ...(tool ? { tool } : {}), ...(bot ? { bot } : {}), ...(model ? { model } : {}), ...(host ? { host } : {}) } });
  }
  return out;
}

/** Does a rule apply to this task? Every condition the rule has must hold. */
export function routeMatches(task: { repo?: string | null; title: string; area?: string | null; text?: string }, r: Route): boolean {
  if (!r.on) return false;
  if (!r.repos?.length && !r.area && !r.words?.length) return false;
  if (r.repos?.length && !(task.repo && r.repos.includes(task.repo.toLowerCase()))) return false;
  if (r.area && (task.area ?? "").toLowerCase() !== r.area.toLowerCase()) return false;
  if (r.words?.length) {
    const hay = ` ${normalizeText(`${task.title} ${task.text ?? ""}`)} `;
    if (!r.words.some((w) => hay.includes(` ${normalizeText(w)} `))) return false;
  }
  return true;
}

/** Places that fit a rule's target. */
export function placesForRoute<T extends { kind: string; tool?: string; bot?: string; host?: string }>(places: T[], r: Route): T[] {
  return places.filter((p) => p.kind === "machine" && (!r.to.tool || p.tool === r.to.tool) && (!r.to.bot || p.bot === r.to.bot) && (!r.to.host || p.host === r.to.host));
}

/** The first matching rule that has a place for this task: its places and model. No rule fits = the places as they were. */
export function applyRoutes<T extends { kind: string; tool?: string; bot?: string; host?: string }>(places: T[], task: { repo?: string | null; title: string; area?: string | null; text?: string }, routes?: Route[]): { places: T[]; model?: string; route?: Route } {
  for (const r of routes ?? []) {
    if (!routeMatches(task, r)) continue;
    const ps = placesForRoute(places, r);
    if (ps.length) return { places: ps, ...(r.to.model ? { model: r.to.model } : {}), route: r };
  }
  return { places };
}

/** The Hermes Bots the rules name, so Work offers them as places (besides the coding Bot). */
export function routeBots(routes?: Route[], coder?: Coder): string[] {
  const s = new Set<string>();
  if (coder) s.add(coder.bot);
  for (const r of routes ?? []) if (r.on && r.to.tool === "hermes" && r.to.bot) s.add(r.to.bot);
  return [...s];
}

/**
 * Tools that are places for Work only when one of the owner's job rules names them: GLM (the Coding Plan) and Pi (the
 * machine's own Qwen 4). Work never offered them as places, so a rule naming GLM was always skipped as "no place"
 * (2026-12-17). Rule-only, so the usual rules and Smart assign don't start using them by themselves.
 */
export const RULE_ONLY_TOOLS = ["glm", "pi"] as const;
export function routeTools(routes?: Route[]): string[] {
  const s = new Set<string>();
  for (const r of routes ?? []) if (r.on && r.to.tool && (RULE_ONLY_TOOLS as readonly string[]).includes(r.to.tool)) s.add(r.to.tool);
  return [...s];
}

/** Is a tool's meter ready enough to offer it as a place: set up, and not at its limit. */
export const meterUsable = (status?: string) => !!status && status !== "not_set_up" && status !== "limited";

/** Google AI Ultra plan models (Hermes's Google guide, Hermes 1.0.2). */
export const ULTRA_MODELS = ["gemini-4-neon", "gemini-4-hydrogen", "gemini-4-carbon", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"];
export const CLAUDE_MODELS = ["opus", "sonnet", "haiku"];

/** Models a job on this tool may be given; [] = the tool's own default only. */
export function modelMenu(tool?: string, bot?: { model?: string; provider?: string } | null): string[] {
  if (tool === "claude") return CLAUDE_MODELS;
  if (tool === "hermes") {
    const ultra = bot && (bot.provider ? bot.provider === "google-ai-ultra" : /^gemini-4/i.test(bot.model ?? ""));
    if (ultra) return ULTRA_MODELS;
    return bot?.model ? [bot.model] : [];
  }
  return [];
}

/** Who picks for Smart assign: Claude (default) or a Hermes Bot. */
export interface Picker { tool: "hermes"; bot: string }
export function cleanPicker(v: unknown): Picker | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  return o.tool === "hermes" && typeof o.bot === "string" && BOT_RE.test(o.bot) && o.bot !== "default" ? { tool: "hermes", bot: o.bot } : undefined;
}

/**
 * A picker's answer for one task, checked against what it was offered: the place must be one of THAT task's places,
 * the model one of that place's menu. Anything else is dropped (the usual rules then place the task).
 */
export function checkPick(v: { who?: string; place?: string; model?: string; access?: string; level?: string; why?: string }, offered: { key: string; menu: string[] }[]): { who: "owner" | "agent" | null; place?: string; model?: string; access?: "answer" | "edit"; level?: string; why: string } {
  const who = v.who === "owner" ? "owner" : v.who === "agent" ? "agent" : null;
  const why = typeof v.why === "string" ? v.why.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  const access = v.access === "edit" || v.access === "answer" ? v.access : undefined;
  const level = v.level === "easy" || v.level === "standard" || v.level === "hard" ? v.level : undefined;
  const o = typeof v.place === "string" ? offered.find((x) => x.key === v.place) : undefined;
  const model = o && typeof v.model === "string" && o.menu.includes(v.model) ? v.model : undefined;
  return { who, ...(o ? { place: o.key } : {}), ...(model ? { model } : {}), ...(access ? { access } : {}), ...(level ? { level } : {}), why };
}
