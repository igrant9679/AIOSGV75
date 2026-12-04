import fs from "fs";
import path from "path";
import { HERMES_PROFILE_RE, hermesInstalled, hermesProfiles } from "./hermesSessions";

/**
 * Hermes's Bots, as Daedalus sees them (rule 72). In Hermes's Bot Mode a Bot IS a profile: its own model,
 * persona (SOUL.md), memory, skills and sign-ins under <hermes home>/profiles/<name>/, run with
 * `hermes -p <name> …`. Daedalus lists them by name, title and description only (profile.yaml), plus the
 * model name from config.yaml: never .env, auth.json or anything that holds a key (rule 33's "names only").
 * A request names a Bot; the machine that runs it checks the name against this list (rule 21's reasoning).
 */
export interface HermesBot {
  /** the profile name Hermes knows it by (`-p <name>`); "default" is Hermes's own profile */
  name: string;
  /** Bot Mode's title, else the profile's display name */
  title?: string;
  description?: string;
  model?: string;
  isDefault?: boolean;
}

/** A value from a simple YAML file: `key: value` at the given indent, quotes removed. Enough for profile.yaml. */
function yamlValue(text: string, key: string, indent = 0): string | undefined {
  const re = new RegExp(`^${" ".repeat(indent)}${key}:\\s*(.+?)\\s*$`, "m");
  const m = text.match(re);
  if (!m) return undefined;
  const v = m[1].replace(/^(['"])(.*)\1$/, "$2").trim();
  return v && v !== "''" && v !== '""' && v !== "null" && !v.startsWith("|") && !v.startsWith(">") ? v.slice(0, 200) : undefined;
}

/** `model:` → `default:` in a Hermes config.yaml (the profile's default model). */
function modelOf(home: string): string | undefined {
  try {
    const t = fs.readFileSync(path.join(home, "config.yaml"), "utf8");
    const block = t.match(/^model:\s*\n((?:[ \t]+.*\n?)+)/m)?.[1];
    if (block) return yamlValue(block, "default", block.match(/^([ \t]+)/)?.[1].length ?? 2);
    return yamlValue(t, "model");
  } catch {
    return undefined;
  }
}

function metaOf(home: string): { title?: string; description?: string } {
  try {
    const t = fs.readFileSync(path.join(home, "profile.yaml"), "utf8");
    // ui_meta: { hermes-bots: { title: … } } — Bot Mode's title, nested two levels
    const bots = t.match(/^\s+hermes-bots:\s*\n((?:\s{4,}.*\n?)+)/m)?.[1];
    const title = (bots && bots.match(/^\s+title:\s*(.+?)\s*$/m)?.[1]?.replace(/^(['"])(.*)\1$/, "$2")) || yamlValue(t, "display_name");
    return { title: title?.slice(0, 80), description: yamlValue(t, "description")?.slice(0, 200) };
  } catch {
    return {};
  }
}

let memo: { at: number; bots: HermesBot[] } | null = null;

/** This machine's Hermes Bots (profiles). Empty when Hermes isn't installed. Cached for 30 s. */
export function hermesBots(): HermesBot[] {
  if (memo && Date.now() - memo.at < 30_000) return memo.bots;
  const bots: HermesBot[] = !hermesInstalled() && !fs.existsSync(path.join(hermesProfiles()[0].home, "config.yaml"))
    ? []
    : hermesProfiles().map((p) => ({ name: p.name, ...metaOf(p.home), model: modelOf(p.home), ...(p.isDefault ? { isDefault: true } : {}) }));
  memo = { at: Date.now(), bots };
  return bots;
}

/** The Bot of that name on this machine, if there is one. */
export function findHermesBot(name: unknown): HermesBot | undefined {
  if (typeof name !== "string" || !HERMES_PROFILE_RE.test(name)) return undefined;
  return hermesBots().find((b) => b.name === name);
}

/** What another machine's summary may carry (cleaned on arrival, like acpAgents). */
export function cleanBots(v: unknown): HermesBot[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v
    .filter((b): b is HermesBot => !!b && typeof b === "object" && typeof (b as HermesBot).name === "string" && HERMES_PROFILE_RE.test((b as HermesBot).name))
    .map((b) => ({
      name: b.name,
      ...(typeof b.title === "string" && b.title ? { title: b.title.slice(0, 80) } : {}),
      ...(typeof b.description === "string" && b.description ? { description: b.description.slice(0, 200) } : {}),
      ...(typeof b.model === "string" && b.model ? { model: b.model.slice(0, 80) } : {}),
      ...(b.isDefault ? { isDefault: true } : {}),
    }))
    .slice(0, 40);
}

/** How a Bot is shown: "Hermes · Researcher" (its title, else its name); the default profile is plain "Hermes". */
export function botLabel(b?: { name: string; title?: string } | null): string {
  if (!b || b.name === "default") return "Hermes";
  return `Hermes · ${b.title || b.name}`;
}
