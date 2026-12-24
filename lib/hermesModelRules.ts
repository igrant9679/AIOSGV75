/**
 * Which model each machine's Hermes runs (rule 202): pure and client-safe, tested by scripts/test-hermes-models.mjs.
 * Read from Hermes's config.yaml (`model:` → `default:` and `provider:`), names only, and shown in Fleet → Setup.
 */

/** A value from a simple YAML text: `key: value` at the given indent, quotes removed. */
export function yamlValue(text: string, key: string, indent = 0): string | undefined {
  const m = text.match(new RegExp(`^${" ".repeat(indent)}${key}:\\s*(.+?)\\s*$`, "m"));
  if (!m) return undefined;
  const v = m[1].replace(/^(['"])(.*)\1$/, "$2").trim();
  return v && v !== "''" && v !== '""' && v !== "null" && !v.startsWith("|") && !v.startsWith(">") ? v.slice(0, 200) : undefined;
}

export const PROVIDER_RE = /^[a-z0-9][a-z0-9_.-]{0,63}$/i;

/**
 * The profile's default model and its provider's name. Hermes writes this file with Windows line endings on Windows,
 * and `.` stops at a \r: read as it is, the `model:` block ended after its first line and the provider was never seen.
 */
export function modelFromConfig(yaml: string): { model?: string; provider?: string } {
  const t = yaml.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const block = t.match(/^model:[ \t]*\n((?:[ \t]+.*\n?)+)/m)?.[1];
  if (!block) {
    const model = yamlValue(t, "model");
    return model ? { model } : {};
  }
  const ind = block.match(/^([ \t]+)/)?.[1].length ?? 2;
  const model = yamlValue(block, "default", ind) ?? yamlValue(block, "model", ind);
  const provider = yamlValue(block, "provider", ind);
  return { ...(model ? { model } : {}), ...(provider && PROVIDER_RE.test(provider) ? { provider } : {}) };
}

const PROVIDER_NAMES: Record<string, string> = {
  nous: "Nous",
  "google-ai-ultra": "Google AI Ultra",
  zai: "Z.ai",
  openrouter: "OpenRouter",
  "openai-codex": "ChatGPT plan",
  anthropic: "Anthropic",
  llamacpp: "llama.cpp",
  custom: "own server",
};
export const providerName = (p?: string): string | undefined => (p ? (PROVIDER_NAMES[p.toLowerCase()] ?? p) : undefined);

/** Hermes's "auto": no provider picked. It is left like this after signing out, and before the first sign-in. */
export const noProviderPicked = (p?: string): boolean => (p ?? "").toLowerCase() === "auto";

export interface HermesModel {
  /** the Bot's (profile's) name; "default" is Hermes itself */
  bot: string;
  title?: string;
  model?: string;
  provider?: string;
}

/** A machine's Hermes and its Bots, Hermes itself first. undefined = that machine doesn't say (an older version). */
export function hermesModels(bots?: { name: string; title?: string; model?: string; provider?: string }[]): HermesModel[] | undefined {
  if (!bots) return undefined;
  return bots
    .map((b) => ({ bot: b.name, ...(b.title ? { title: b.title } : {}), ...(b.model ? { model: b.model } : {}), ...(b.provider ? { provider: b.provider } : {}) }))
    .sort((a, b) => Number(b.bot === "default") - Number(a.bot === "default") || a.bot.localeCompare(b.bot));
}

/** "anthropic/claude-sonnet-5.6 · Nous". A missing provider is left out: an older version doesn't report it. */
export function modelText(m: HermesModel): string {
  const model = m.model ?? "no model set";
  if (noProviderPicked(m.provider)) return `${model} · no provider picked`;
  const p = providerName(m.provider);
  return p ? `${model} · ${p}` : model;
}

/** Hermes itself across the machines, one entry per model, most machines first: "what is everyone set to?" in a line. */
export function modelGroups(machines: { label: string; hermes?: HermesModel[] }[]): { text: string; on: string[]; attention: boolean }[] {
  const out = new Map<string, { text: string; on: string[]; attention: boolean }>();
  for (const m of machines) {
    const own = m.hermes?.find((h) => h.bot === "default");
    if (!own) continue;
    // machines on an older version don't report the provider: group by the model, and say the provider in the card
    const attention = !own.model || noProviderPicked(own.provider);
    const text = noProviderPicked(own.provider) ? modelText(own) : (own.model ?? "no model set");
    const g = out.get(text) ?? { text, on: [], attention };
    g.on.push(m.label);
    out.set(text, g);
  }
  return [...out.values()].map((g) => ({ ...g, on: g.on.sort((a, b) => a.localeCompare(b)) })).sort((a, b) => b.on.length - a.on.length || a.text.localeCompare(b.text));
}

/** A command the owner can paste into PowerShell on that machine: its full path, because `hermes` often isn't known there. */
export function hermesCommand(bin: string, args: string): string {
  if (/^[a-z]:[\\/]/i.test(bin)) return `& "${bin}" ${args}`;
  return bin.startsWith("/") ? `"${bin}" ${args}` : `hermes ${args}`;
}
