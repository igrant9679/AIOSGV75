import fs from "fs";
import path from "path";
import { HERMES_PROFILE_RE, hermesInstalled, hermesProfiles } from "./hermesSessions";
import { cleanSignIn, type BotSignIn } from "./hermesSignInRules";
import { hasDoor } from "./frontDoorRules";
import { modelFromConfig, yamlValue } from "./hermesModelRules";
import { cleanSettings, settingsFromConfig } from "./controlRules";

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
  /** config.yaml model.provider: a provider's NAME, e.g. "google-ai-ultra" */
  provider?: string;
  /** the Google AI Ultra sign-in, as Hermes's own CLI last reported it (lib/hermesSignIn.ts): state and hours only */
  signIn?: BotSignIn;
  isDefault?: boolean;
  /** rule 165: this Bot's Hermes has Daedalus's local door connected (config.yaml lists the MCP server "daedalus") */
  door?: boolean;
  /** rule 204: what it is set to, for the settings Daedalus shows (lib/controlRules.ts): on / off, names, numbers */
  set?: Record<string, string>;
}

const SIGNIN_FILE = path.join(process.cwd(), "data", "hermes-signin.json");

/** data/hermes-signin.json: { bots: { <name>: BotSignIn } }, written by lib/hermesSignIn.ts */
export function readSignIns(): Record<string, BotSignIn> {
  try {
    const raw = JSON.parse(fs.readFileSync(SIGNIN_FILE, "utf8"))?.bots ?? {};
    const out: Record<string, BotSignIn> = {};
    for (const [k, v] of Object.entries(raw)) {
      const c = HERMES_PROFILE_RE.test(k) ? cleanSignIn(v) : undefined;
      if (c) out[k] = c;
    }
    return out;
  } catch {
    return {};
  }
}

/** `model:` → `default:` and `provider:` in a Hermes config.yaml (the profile's default model and its provider's name). */
function modelOf(home: string): { model?: string; provider?: string } {
  try {
    return modelFromConfig(fs.readFileSync(path.join(home, "config.yaml"), "utf8"));
  } catch {
    return {};
  }
}

function doorOf(home: string): { door?: boolean } {
  try {
    return hasDoor(fs.readFileSync(path.join(home, "config.yaml"), "utf8")) ? { door: true } : {};
  } catch {
    return {};
  }
}

function settingsOf(home: string): { set?: Record<string, string> } {
  try {
    return { set: settingsFromConfig(fs.readFileSync(path.join(home, "config.yaml"), "utf8")) };
  } catch {
    return {};
  }
}

function metaOf(home: string): { title?: string; description?: string } {
  try {
    const t = fs.readFileSync(path.join(home, "profile.yaml"), "utf8").replace(/\r\n/g, "\n"); // `.` stops at a \r (rule 202)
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
    : (() => {
        const signIns = readSignIns();
        return hermesProfiles().map((p) => ({ name: p.name, ...metaOf(p.home), ...modelOf(p.home), ...doorOf(p.home), ...settingsOf(p.home), ...(signIns[p.name] ? { signIn: signIns[p.name] } : {}), ...(p.isDefault ? { isDefault: true } : {}) }));
      })();
  memo = { at: Date.now(), bots };
  return bots;
}

/** Read the Bots afresh next time (after a sign-in check or a new Bot). */
export function forgetBots(): void {
  memo = null;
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
      ...(typeof b.provider === "string" && /^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(b.provider) ? { provider: b.provider } : {}),
      ...(cleanSignIn(b.signIn) ? { signIn: cleanSignIn(b.signIn) } : {}),
      ...(b.isDefault ? { isDefault: true } : {}),
      ...(b.door === true ? { door: true } : {}),
      ...(cleanSettings(b.set) ? { set: cleanSettings(b.set) } : {}),
    }))
    .slice(0, 40);
}

/** How a Bot is shown: "Hermes · Researcher" (its title, else its name); the default profile is plain "Hermes". */
export function botLabel(b?: { name: string; title?: string } | null): string {
  if (!b || b.name === "default") return "Hermes";
  return `Hermes · ${b.title || b.name}`;
}
