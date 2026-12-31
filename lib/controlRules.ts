/**
 * Settings changed from Daedalus instead of a command line (rule 204): pure and client-safe, tested by
 * scripts/test-controls.mjs. Two kinds live here: what Hermes and its Bots are set to on each machine (read from
 * config.yaml, changed only by Hermes's own CLI there: rule 33), and which Claude model Daedalus's own work uses.
 *
 * HERMES_SETTINGS is a whitelist. Keys, sign-ins, and anything that switches a protection off are not in it, and a
 * request can name nothing else: a Bot, one of these keys, and a value this file accepts.
 */

/** 3: rule 236 (the AI tools at one version: a proof with each new Claude Code, "busy" as an answer); 4: rule 256; 5: rule 261; 6: rule 267 */
export const CONTROLS = 6;
/** From this number on, a machine can start a Google AI Ultra sign-in when asked (setup action "hermes-signin", rule 222). */
export const SIGNIN_CONTROLS = 2;
/** From this number on, a machine can sign Claude Code in again when asked (setup action "claude-signin", rule 256). */
export const CLAUDE_SIGNIN_CONTROLS = 4;
/** From this number on, a machine can sign Codex in again when asked (setup action "codex-signin", rule 267). */
export const CODEX_SIGNIN_CONTROLS = 6;
/** From this number on, a machine writes Daedalus's own texts for one whose Claude is signed out (lib/standIn.ts, rule 261). */
export const STAND_IN_CONTROLS = 5;

export type HermesKind = "model" | "fallback" | "choice" | "bool" | "number";
export interface HermesSetting {
  key: string;
  /** where it is in Hermes's config.yaml, as `hermes config set` names it */
  path: string;
  label: string;
  help: string;
  kind: HermesKind;
  options?: { value: string; label: string }[];
  /** what Hermes does when the file doesn't say; undefined = it depends (shown as "not set") */
  def?: string;
  min?: number;
  max?: number;
  /** Hermes itself only (a Bot has no say in it) */
  defaultBotOnly?: boolean;
}

const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

export const HERMES_SETTINGS: HermesSetting[] = [
  { key: "model", path: "model.default", label: "Model", kind: "model", help: "What it thinks with. Only providers this machine's Hermes is signed in to are offered." },
  { key: "fallback", path: "fallback_providers", label: "If that model fails", kind: "fallback", help: "The model Hermes tries when its own is unreachable or out of allowance." },
  { key: "effort", path: "agent.reasoning_effort", label: "Thinking effort", kind: "choice", def: "", options: [{ value: "", label: "The model's own" }, ...EFFORTS.map((e) => ({ value: e, label: e === "xhigh" ? "very high" : e }))], help: "How long it thinks before answering. Higher is slower and uses more of your allowance." },
  { key: "turns", path: "agent.max_turns", label: "Steps per request", kind: "number", def: "0", min: 0, max: 1000, help: "The most steps it may take on one request. 0 = no limit." },
  { key: "memory", path: "memory.memory_enabled", label: "Remembers notes of its own", kind: "bool", def: "true", help: "Hermes's own memory, next to what Daedalus shares with it." },
  { key: "profile", path: "memory.user_profile_enabled", label: "Remembers things about you", kind: "bool", def: "true", help: "Hermes's own notes on how you like to work." },
  { key: "compression", path: "compression.enabled", label: "Shortens long conversations", kind: "bool", def: "true", help: "Sums up the older part of a long conversation so it can carry on." },
  { key: "reasoning", path: "display.show_reasoning", label: "Shows its thinking", kind: "bool", def: "true", help: "Shows the model's thinking in Hermes's own window." },
  { key: "approvals", path: "approvals.mode", label: "Asks before risky commands", kind: "choice", def: "smart", options: [{ value: "smart", label: "Only when a command looks risky" }, { value: "manual", label: "For every flagged command" }], help: "Changed on a machine of that network, not through the web front. Switching it off is not offered here." },
  { key: "telegram", path: "platforms.telegram.enabled", label: "Answers on Telegram", kind: "bool", defaultBotOnly: true, help: "Hermes's own Telegram channel. Two programs answering the same Telegram bot take each other's messages, so keep it on in one place at most." },
];

export const hermesSetting = (key: unknown): HermesSetting | undefined => HERMES_SETTINGS.find((s) => s.key === key);

export const CONTROL_BOT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const PROVIDER = /^[a-z0-9][a-z0-9_.-]{0,63}$/i;
const MODEL = /^[A-Za-z0-9][\w.:/+-]{0,119}$/;

/** "<provider>:<model id>": the provider is up to the first colon; the model id may hold more of them. */
export function splitModel(v: string): { provider: string; model: string } | null {
  const i = v.indexOf(":");
  if (i < 1) return null;
  const provider = v.slice(0, i);
  const model = v.slice(i + 1);
  return PROVIDER.test(provider) && provider.toLowerCase() !== "auto" && MODEL.test(model) ? { provider, model } : null;
}

/** Is this a value the setting takes? Returns it in the form Hermes's CLI is given, or null. */
export function cleanValue(s: HermesSetting, v: unknown): string | null {
  const t = typeof v === "boolean" || typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : null;
  if (t === null || t.length > 200) return null;
  if (s.kind === "bool") return t === "true" || t === "false" ? t : null;
  if (s.kind === "choice") return s.options!.some((o) => o.value === t) ? t : null;
  if (s.kind === "number") return /^\d{1,4}$/.test(t) && Number(t) >= s.min! && Number(t) <= s.max! ? String(Number(t)) : null;
  if (s.kind === "fallback" && t === "off") return t;
  return splitModel(t) ? t : null;
}

export interface HermesChange {
  bot: string;
  setting: HermesSetting;
  value: string;
}
/** The setup job's target, "<bot>/<key>=<value>", checked the same way where it is asked for and where it is done. */
export function parseChange(target: unknown): HermesChange | null {
  if (typeof target !== "string" || target.length > 300) return null;
  const m = target.match(/^([a-z0-9][a-z0-9_-]{0,63})\/([a-z]{2,20})=(.*)$/);
  const setting = m && hermesSetting(m[2]);
  if (!m || !setting || (setting.defaultBotOnly && m[1] !== "default")) return null;
  const value = cleanValue(setting, m[3]);
  return value === null ? null : { bot: m[1], setting, value };
}
export const changeTarget = (bot: string, key: string, value: string): string => `${bot}/${key}=${value}`;

/** What a control job is called in Flow, the job list and the log. */
export function controlTitle(action: string, target: string): string | null {
  if (action === "hermes-restart") return "Restart Hermes";
  if (action === "hermes-door") return `Connect Hermes${target === "default" ? "" : ` · ${target}`} to Daedalus`;
  if (action === "hermes-signin") return `Google sign-in for Hermes · ${target.replace(/\/here$/, "")}`;
  if (action === "claude-signin") return "Claude sign-in";
  if (action === "codex-signin") return "Codex sign-in";
  if (action === "cli-update") return `Update ${/^codex/.test(target) ? "Codex" : /^hermes/.test(target) ? "Hermes" : "Claude Code"}`;
  const c = action === "hermes-set" ? parseChange(target) : null;
  return c ? `Hermes${c.bot === "default" ? "" : ` · ${c.bot}`}: ${c.setting.label.toLowerCase()} → ${c.setting.kind === "model" ? splitModel(c.value)!.model : valueText(c.setting, c.value)}` : null;
}

/** What to hand `hermes config set`, in order. Setting the provider first makes Hermes drop the old one's address. */
export function configSteps(c: HermesChange): [string, string][] {
  if (c.setting.kind === "model") {
    const m = splitModel(c.value)!;
    return [["model.provider", m.provider], ["model.default", m.model]];
  }
  if (c.setting.kind === "fallback") {
    const m = c.value === "off" ? null : splitModel(c.value)!;
    return [["fallback_providers", JSON.stringify(m ? [{ provider: m.provider, model: m.model }] : [])]];
  }
  return [[c.setting.path, c.setting.key === "turns" && c.value === "0" ? "null" : c.value]];
}

/** "medium" → the words shown for it; a value the table doesn't know is shown as it is. */
export function valueText(s: HermesSetting, v: string | undefined): string {
  if (v === undefined) return s.def === undefined ? "not set" : `${valueText(s, s.def)}`;
  if (s.kind === "bool") return v === "true" ? "on" : "off";
  if (s.kind === "number") return v === "0" ? "no limit" : v;
  if (s.kind === "fallback") return v === "off" ? "nothing" : (splitModel(v)?.model ?? v);
  return s.options?.find((o) => o.value === v)?.label ?? v;
}

const unquote = (v: string) => v.replace(/\s+#.*$/, "").trim().replace(/^(['"])([\s\S]*)\1$/, "$2");

/** The scalar at a path in Hermes's own block-style YAML (`a:` → `  b:` → `    c: value`); undefined when it isn't there. */
export function yamlAt(yaml: string, keys: string[]): string | undefined {
  let lines = yaml.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").split("\n");
  let indent = 0;
  for (let i = 0; i < keys.length; i++) {
    const at = lines.findIndex((l) => l.startsWith(`${" ".repeat(indent)}${keys[i]}:`) && /^(\s|$)/.test(l.slice(indent + keys[i].length + 1)));
    if (at < 0) return undefined;
    const rest = unquote(lines[at].slice(indent + keys[i].length + 1));
    if (i === keys.length - 1) return rest;
    if (rest) return undefined;
    const body: string[] = [];
    for (const l of lines.slice(at + 1)) {
      if (!l.trim() || /^\s*#/.test(l)) continue;
      if ((l.match(/^ */)?.[0].length ?? 0) <= indent) break;
      body.push(l);
    }
    if (!body.length) return undefined;
    indent = body[0].match(/^ */)![0].length;
    lines = body;
  }
  return undefined;
}

/** A provider and a model are both chosen in a Hermes config.yaml ("auto" is Hermes still looking for one). */
export function modelChosen(yaml: string): boolean {
  const provider = yamlAt(yaml, ["model", "provider"]);
  return !!provider && provider !== "auto" && provider !== "null" && !!yamlAt(yaml, ["model", "default"]);
}

/** What a Bot is set to, for the settings above: only what its file says (names, numbers and on / off, never a key). */
export function settingsFromConfig(yaml: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of HERMES_SETTINGS) {
    if (s.kind === "model") continue; // shown from the Bot's own model and provider (rule 202)
    if (s.kind === "fallback") {
      const t = yaml.replace(/\r\n/g, "\n");
      if (/^fallback_providers:[ \t]*\[[ \t]*\][ \t]*$/m.test(t)) out[s.key] = "off";
      const block = t.match(/^fallback_providers:[ \t]*\n((?:[ \t]*-[^\n]*\n?(?:[ \t]+[^-\s][^\n]*\n?)*))/m)?.[1];
      const provider = block?.match(/(?:^|\n|-)[ \t]*provider:[ \t]*([^\n]+)/)?.[1];
      const model = block?.match(/(?:^|\n|-)[ \t]*model:[ \t]*([^\n]+)/)?.[1];
      const v = provider && model ? `${unquote(provider)}:${unquote(model)}` : null;
      if (v && splitModel(v)) out[s.key] = v;
      continue;
    }
    const raw = yamlAt(yaml, s.path.split("."));
    if (raw === undefined) continue;
    const v = s.kind === "bool" ? raw.toLowerCase().replace(/^(yes|on)$/, "true").replace(/^(no|off)$/, "false") : s.key === "turns" && /^(null|none|~|unlimited|inf|-1|)$/i.test(raw) ? "0" : raw;
    if (cleanValue(s, v) !== null) out[s.key] = v;
    else if (s.key === "approvals" && /^(off|false)$/i.test(v)) out[s.key] = "off"; // shown, never offered
  }
  return out;
}

/** The same values arriving in another machine's summary: known keys with values this file accepts, nothing else. */
export function cleanSettings(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const s of HERMES_SETTINGS) {
    const x = (v as Record<string, unknown>)[s.key];
    if (typeof x !== "string") continue;
    if (cleanValue(s, x) !== null || (s.key === "approvals" && x === "off")) out[s.key] = x;
  }
  return out;
}

// ─── which Claude model Daedalus's own work uses ───

export type ClaudeModel = "haiku" | "sonnet" | "opus";
export const CLAUDE_CHOICES: { value: ClaudeModel; label: string }[] = [
  { value: "haiku", label: "Haiku (fast, uses least)" },
  { value: "sonnet", label: "Sonnet (balanced)" },
  { value: "opus", label: "Opus (best, uses most)" },
];
export const isClaudeModel = (v: unknown): v is ClaudeModel => v === "haiku" || v === "sonnet" || v === "opus";

export interface OwnUse {
  id: string;
  label: string;
  what: string;
  def: ClaudeModel;
}
/** Daedalus's own writing and judging, each a call with Claude's tools switched off, on the owner's Claude plan. */
export const OWN_USES: OwnUse[] = [
  { id: "hub", label: "The Hub, Telegram and JARVIS", def: "sonnet", what: "Answers from the fleet, and the cards that propose a change (when Hermes isn't the one answering)." },
  { id: "help", label: "Help answers", def: "haiku", what: "Questions asked in the Help panel." },
  { id: "session-notes", label: "Session notes", def: "haiku", what: "The note written about each finished session, and the summary that keeps a long chat going." },
  { id: "session-names", label: "Session titles", def: "haiku", what: "Short titles for sessions that have none." },
  { id: "project-pages", label: "Project pages", def: "sonnet", what: "The living page kept for each project." },
  { id: "project-reports", label: "Project reports", def: "sonnet", what: "Reports on a project." },
  { id: "insights", label: "Report insights", def: "sonnet", what: "The written part of Sessions & Work reports." },
  { id: "github", label: "GitHub: each repository", def: "haiku", what: "The summary per repository in the daily GitHub report." },
  { id: "github-overview", label: "GitHub: the overview", def: "sonnet", what: "The report over all repositories." },
  { id: "work", label: "Work: who does a task", def: "haiku", what: "Smart assign, when no Hermes Bot picks." },
  { id: "email", label: "Email sorting", def: "haiku", what: "Decides what matters in your mail." },
  { id: "meetings", label: "Meetings", def: "sonnet", what: "Briefs before, follow-ups after." },
  { id: "brief-check", label: "Morning brief: what is done", def: "sonnet", what: "Ticks off the brief's points during the day." },
  { id: "agents", label: "Questions to your agents", def: "sonnet", what: "Answers from an agent's own records." },
  { id: "watch", label: "Website watcher", def: "haiku", what: "Decides whether a change on a page matters." },
  { id: "updates", label: "Teams and site updates", def: "sonnet", what: "Drafts, answers, and placing the post you approved." },
  { id: "community", label: "MeYouSocial community", def: "sonnet", what: "Sorting posts, drafting replies and plans." },
  { id: "clients", label: "Client updates", def: "sonnet", what: "The weekly note per client." },
  { id: "incidents", label: "Incidents", def: "sonnet", what: "The note to the people an incident hit." },
  { id: "runs-routine", label: "Project runs: routine work", def: "haiku", what: "Claude's routine tasks in a project run." },
  { id: "runs-standard", label: "Project runs: standard work", def: "sonnet", what: "Claude's standard tasks in a project run; hard ones use Claude's own default." },
];
export const ownUse = (id: unknown): OwnUse | undefined => OWN_USES.find((u) => u.id === id);

export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const CODEX_EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra"];
export const CODEX_MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,59}$/i;

export interface AiSettings {
  /** what each of Daedalus's own jobs runs on, where it isn't the default */
  own: Partial<Record<string, ClaudeModel>>;
  /** sessions and jobs that name no model of their own */
  claude: { model?: ClaudeModel; effort?: string };
  codex: { model?: string; effort?: string };
}

export function cleanAiSettings(v: unknown): AiSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const own: AiSettings["own"] = {};
  const raw = (o.own && typeof o.own === "object" ? o.own : {}) as Record<string, unknown>;
  for (const u of OWN_USES) if (isClaudeModel(raw[u.id]) && raw[u.id] !== u.def) own[u.id] = raw[u.id] as ClaudeModel;
  const c = (o.claude && typeof o.claude === "object" ? o.claude : {}) as Record<string, unknown>;
  const x = (o.codex && typeof o.codex === "object" ? o.codex : {}) as Record<string, unknown>;
  return {
    own,
    claude: { ...(isClaudeModel(c.model) ? { model: c.model } : {}), ...(CLAUDE_EFFORTS.includes(c.effort as string) ? { effort: c.effort as string } : {}) },
    codex: { ...(typeof x.model === "string" && CODEX_MODEL_RE.test(x.model) ? { model: x.model } : {}), ...(CODEX_EFFORTS.includes(x.effort as string) ? { effort: x.effort as string } : {}) },
  };
}

/** The models Codex offers here, from its own list (~/.codex/models_cache.json); hidden ones are Codex's to hide. */
export function codexModels(v: unknown): { id: string; name: string; efforts: string[] }[] {
  const list = (v as { models?: unknown })?.models;
  if (!Array.isArray(list)) return [];
  return list
    .filter((m) => m && typeof m === "object" && m.visibility === "list" && typeof m.slug === "string" && CODEX_MODEL_RE.test(m.slug))
    .slice(0, 20)
    .map((m) => ({
      id: m.slug,
      name: typeof m.display_name === "string" ? m.display_name.slice(0, 60) : m.slug,
      efforts: (Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : []).map((e: unknown) => (typeof e === "string" ? e : (e as { effort?: unknown })?.effort)).filter((e: unknown): e is string => CODEX_EFFORTS.includes(e as string)),
    }));
}
