import fs from "fs";
import os from "os";
import path from "path";
import type { CodexLogin, CodexPage } from "./codexSignInRules";
import { CLAUDE_SIGNIN_CONTROLS, CODEX_SIGNIN_CONTROLS, SIGNIN_CONTROLS, CONTROL_BOT_RE, CONTROLS, OWN_USES, changeTarget, CLAUDE_CHOICES, cleanAiSettings, codexModels, hermesSetting, isClaudeModel, ownUse, parseChange, CLAUDE_EFFORTS, CODEX_EFFORTS, CODEX_MODEL_RE } from "./controlRules";
import { claudeName, modelFor, readAiSettings, saveAiSettings } from "./aiModels";
import { cleanBots, hermesBots, type HermesBot } from "./hermesBots";
import { cleanModelChoices, type ProviderChoice } from "./hermesGatewayRules";
import { CONTROL_ACTIONS, sharedClis, type SetupAction } from "./machineSetup";
import { LEVEL_CONTROLS, LEVEL_TOOLS, type LevelTool } from "./toolLevelRules";
import { signInTarget, usesUltra } from "./hermesSignInRules";
import type { ClaudeLogin } from "./signInRules";
import { readConfig } from "./cluster";
import { peerFetch } from "./peer";

/**
 * What GET/POST /api/controls does (rule 204): the settings an owner used to need a command line for, for every machine
 * of this network. Hermes's are changed on each machine by its own CLI, as setup jobs (they travel, need edit access
 * there, and are logged); Daedalus's own are one vault file.
 */
export interface ControlMachine {
  host: string;
  label: string;
  self: boolean;
  online: boolean;
  /** changes from here are possible: it is this machine, or it allows edits and is new enough */
  can: boolean;
  why?: string;
  /** the number of its settings contract (CONTROLS); absent = from before rule 204 */
  controls?: number;
  /** rule 222: its Hermes Bots' Google sign-in can be renewed from here */
  signIns?: boolean;
  /** rule 256: Claude Code can be signed in again there from here */
  claudeSignIn?: boolean;
  /** rule 256: its Claude sign-in, as its own Health last said it */
  claude?: ClaudeLogin;
  /** rule 267: the same two for Codex */
  codexSignIn?: boolean;
  codex?: CodexLogin;
  bots: (Pick<HermesBot, "name" | "title" | "model" | "provider" | "door" | "set" | "signIn"> & { ultra?: boolean })[];
  clis: { hermes?: string; claude?: string; codex?: string };
}

const slim = (b: HermesBot) => ({ name: b.name, ...(b.title ? { title: b.title } : {}), ...(b.model ? { model: b.model } : {}), ...(b.provider ? { provider: b.provider } : {}), ...(b.door ? { door: true } : {}), ...(b.set ? { set: b.set } : {}), ...(b.name !== "default" && usesUltra(b) ? { ultra: true, ...(b.signIn ? { signIn: b.signIn } : {}) } : {}) });
const sorted = (l: HermesBot[]) => l.map(slim).sort((a, b) => Number(b.name === "default") - Number(a.name === "default") || a.name.localeCompare(b.name));

export async function controlMachines(): Promise<ControlMachine[]> {
  const { mergeRemoteSessions } = await import("./sessionShare");
  const [cfg, remote, clis, logins] = await Promise.all([readConfig().catch(() => null), mergeRemoteSessions([]).then((r) => r.remote).catch(() => []), sharedClis().catch(() => new Map<string, { name: string; version?: string }[]>()), import("./signIns").then((m) => m.toolLogins()).catch(() => new Map<string, { claude: ClaudeLogin; codex: CodexLogin }>())]);
  const login = (host: string) => logins.get(host.toLowerCase());
  const ver = (host: string) => {
    const l = clis.get(host.toLowerCase()) ?? [];
    const v = (n: string) => l.find((c) => c.name === n)?.version;
    return { hermes: v("Hermes"), claude: v("Claude Code"), codex: v("Codex") };
  };
  return [
    { host: os.hostname(), label: cfg?.label || os.hostname(), self: true, online: true, can: true, controls: CONTROLS, signIns: true, claudeSignIn: true, claude: login(os.hostname())?.claude, codexSignIn: true, codex: login(os.hostname())?.codex, bots: sorted(hermesBots()), clis: ver(os.hostname()) },
    ...remote
      .map((m): ControlMachine => {
        const why = m.stale ? "It is off or can't be heard." : !m.controls ? "It runs an older version: update it in Fleet → Versions." : m.acceptsReplies !== "edit" ? "It doesn't let other machines change its setup (Fleet → Sharing there)." : undefined;
        return { host: m.host, label: m.label, self: false, online: !m.stale, can: !why, ...(why ? { why } : {}), ...(m.controls ? { controls: m.controls } : {}), ...((m.controls ?? 0) >= SIGNIN_CONTROLS ? { signIns: true } : {}), ...((m.controls ?? 0) >= CLAUDE_SIGNIN_CONTROLS ? { claudeSignIn: true } : {}), claude: login(m.host)?.claude, ...((m.controls ?? 0) >= CODEX_SIGNIN_CONTROLS ? { codexSignIn: true } : {}), codex: login(m.host)?.codex, bots: sorted(cleanBots(m.hermesBots) ?? []), clis: ver(m.host) };
      })
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
}

async function codexList() {
  try {
    return codexModels(JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "models_cache.json"), "utf8")));
  } catch {
    return [];
  }
}

export async function controlsView() {
  const { listJobs, refreshLanJobs } = await import("./sessionActions");
  await refreshLanJobs().catch(() => {}); // a change under way on another machine: where it stands now, not at the last tick
  const { frontDoor } = await import("./frontDoor");
  const { readNotesSettings } = await import("./sessionIndex");
  const [machines, jobs, door, codex] = await Promise.all([controlMachines(), listJobs(), frontDoor().catch(() => null), codexList()]);
  const ai = readAiSettings();
  return {
    machines,
    level: (await import("./toolLevel")).levelView(),
    door: door ? { ready: door.ready, host: door.host, bot: door.bot, name: door.name, label: door.label } : null,
    own: OWN_USES.map((u) => ({ ...u, model: u.id === "session-notes" ? readNotesSettings().model : modelFor(u.id) })),
    claude: ai.claude,
    codex: ai.codex,
    choices: { claude: CLAUDE_CHOICES, claudeEfforts: CLAUDE_EFFORTS, codex, codexEfforts: CODEX_EFFORTS },
    jobs: jobs
      .filter((j) => j.mode === "setup" && !j.requestedBy && (CONTROL_ACTIONS.includes(j.setupAction as SetupAction) || j.setupAction === "hermes-update"))
      .slice(0, 40)
      .map((j) => ({ id: j.id, host: j.host, hostLabel: j.hostLabel, action: j.setupAction, target: j.setupTarget, title: j.title, status: j.status, reply: j.reply, error: j.error, at: j.createdAt, finishedAt: j.finishedAt })),
  };
}

/** The models one Bot can use where it runs: asked of that machine's own Hermes (providers it is signed in to). */
export async function controlModels(host: string | null, bot: string, local: boolean, fresh: boolean): Promise<ProviderChoice[]> {
  if (!CONTROL_BOT_RE.test(bot)) throw new Error("bad Bot name");
  if (!host || local || host.toLowerCase() === os.hostname().toLowerCase()) return (await import("./hermesGateway")).modelChoices(bot, fresh);
  const r = (await peerFetch(host, `/peer/talos-get?path=${encodeURIComponent(`/api/controls?models=1&local=1&bot=${bot}${fresh ? "&fresh=1" : ""}`)}`, { timeoutMs: 75_000, force: true })) as { providers?: unknown; error?: string };
  if (r?.error) throw new Error(r.error);
  // names and prices only, whatever arrives (its own list has no "authenticated" flag left: it was filtered there)
  return cleanModelChoices({ providers: (Array.isArray(r?.providers) ? r.providers : []).map((p: Record<string, unknown>) => ({ ...p, authenticated: true, is_current: p?.current === true, models: Array.isArray(p?.models) ? p.models : [], pricing: Object.fromEntries((Array.isArray(p?.models) ? (p.models as Record<string, unknown>[]) : []).map((m) => [String(m?.id ?? ""), { input: m?.in, output: m?.out, free: m?.free }])) })) });
}

export interface ControlsPost {
  action?: string;
  host?: string;
  bot?: string;
  key?: string;
  value?: unknown;
  tool?: string;
  use?: string;
  model?: string | null;
  effort?: string | null;
  /** hermes-signin: Google's page opens in the browser that asked, not on that machine's screen */
  here?: boolean;
  /** claude-signin: Claude's page opens on that machine's screen, not in the browser that asked */
  screen?: boolean;
  /** claude-signin-code: what Claude's page showed after the owner approved */
  code?: unknown;
}
const bad = (m: string) => Object.assign(new Error(m), { status: 400 });

export async function controlsPost(b: ControlsPost, by: string): Promise<{ say?: string; open?: string; enter?: CodexPage; job?: { id: string; status: string } }> {
  if (b.action === "own-model") {
    const u = ownUse(b.use);
    if (!u || !isClaudeModel(b.model)) throw bad("Pick one of Daedalus's jobs and a model.");
    const model = b.model;
    if (u.id === "session-notes") await (await import("./sessionIndex")).saveNotesSettings({ model });
    else await saveAiSettings((s) => ({ ...s, own: { ...s.own, [u.id]: model } }), by);
    return { say: `${u.label} now uses ${claudeName(model)}, on every machine of this network.` };
  }
  if (b.action === "sessions") {
    const tool = b.tool === "claude" || b.tool === "codex" ? b.tool : null;
    if (!tool) throw bad("Pick Claude Code or Codex.");
    const model = b.model || undefined;
    const effort = b.effort || undefined;
    if (model && (tool === "claude" ? !isClaudeModel(model) : !CODEX_MODEL_RE.test(model))) throw bad("That isn't a model it offers.");
    if (effort && !(tool === "claude" ? CLAUDE_EFFORTS : CODEX_EFFORTS).includes(effort)) throw bad("That isn't a thinking effort it knows.");
    await saveAiSettings((s) => cleanAiSettings({ ...s, [tool]: { model, effort } }), by);
    return { say: `${tool === "claude" ? "Claude Code" : "Codex"} sessions started from Daedalus now use ${model ?? "its own default model"}${effort ? `, ${effort} effort` : ""}, unless you pick another when you start one.` };
  }
  // rule 236: one version everywhere
  if (b.action === "level") return { say: await (await import("./toolLevel")).startLevel() };
  if (b.action === "level-stop") return { say: await (await import("./toolLevel")).stopLevel() };
  if (b.action === "level-auto") {
    if (typeof b.value !== "boolean") throw bad("On or off?");
    await (await import("./toolLevel")).setLevelAuto(b.value, by);
    return { say: b.value ? "On. Every night between 3 and 5 the machines that are behind are updated, one first." : "Off. The versions change only when you press." };
  }
  // rule 256: Claude Code signed in again on that machine, approved by the owner in this browser
  if (typeof b.action === "string" && b.action.startsWith("claude-signin")) {
    if (typeof b.host !== "string" || !/^[\w.-]{1,80}$/.test(b.host)) throw bad("Pick a machine.");
    const host = b.host;
    const label = (await controlMachines()).find((m) => m.host.toLowerCase() === host.toLowerCase())?.label ?? host;
    const c = await import("./claudeSignInAsk");
    if (b.action === "claude-signin" && b.screen !== true) return c.askClaudeSignIn(host, label);
    if (b.action === "claude-signin-page") {
      const open = await c.claudePageOn(host);
      if (!open) throw bad(`No sign-in waits on ${label} any more. Press "Sign in again".`);
      return { open };
    }
    if (b.action === "claude-signin-code") {
      if (typeof b.code !== "string") throw bad("Paste the code Claude's page shows.");
      const r = await c.sendClaudeCode(host, b.code);
      if (!r.ok) throw bad(r.say);
      return { say: r.say };
    }
    if (b.action === "claude-signin-stop") {
      await c.stopClaudeSignIn(host);
      return { say: `Cancelled. Nothing was changed on ${label}.` };
    }
  }
  // rule 267: Codex signed in again on that machine: a code the owner enters on OpenAI's page in this browser
  if (b.action === "codex-signin" || b.action === "codex-signin-page" || b.action === "codex-signin-stop") {
    if (typeof b.host !== "string" || !/^[\w.-]{1,80}$/.test(b.host)) throw bad("Pick a machine.");
    const host = b.host;
    const label = (await controlMachines()).find((m) => m.host.toLowerCase() === host.toLowerCase())?.label ?? host;
    const c = await import("./codexSignIn");
    if (b.action === "codex-signin") return c.askCodexSignIn(host, label);
    if (b.action === "codex-signin-page") {
      const enter = await c.codexPageOn(host);
      if (!enter) throw bad(`No sign-in waits on ${label} any more. Get a new code.`);
      return { enter };
    }
    await c.stopCodexSignIn(host);
    return { say: `Cancelled. Nothing was changed on ${label}.` };
  }
  const setup: { setupAction: SetupAction; setupTarget: string } | null =
    b.action === "hermes" && typeof b.bot === "string" && hermesSetting(b.key) && ["string", "boolean", "number"].includes(typeof b.value)
      ? { setupAction: "hermes-set", setupTarget: changeTarget(b.bot, b.key!, String(b.value)) }
      : b.action === "hermes-restart"
        ? { setupAction: "hermes-restart", setupTarget: "hermes" }
        : b.action === "hermes-door" && typeof b.bot === "string"
          ? { setupAction: "hermes-door", setupTarget: b.bot }
          : b.action === "cli-update" && LEVEL_TOOLS.includes(b.tool as LevelTool)
            ? { setupAction: "cli-update", setupTarget: b.tool! }
            : b.action === "hermes-signin" && signInTarget(b.bot) && !String(b.bot).includes("/")
              ? { setupAction: "hermes-signin", setupTarget: String(b.bot) }
              : b.action === "claude-signin"
                ? { setupAction: "claude-signin", setupTarget: "claude" }
                : null;
  if (!setup) throw bad("That isn't a setting Daedalus changes.");
  if (setup.setupAction === "hermes-set" && !parseChange(setup.setupTarget)) throw bad(`${hermesSetting(b.key)?.label ?? "That setting"} doesn't take that value.`);
  if (typeof b.host !== "string" || !/^[\w.-]{1,80}$/.test(b.host)) throw bad("Pick a machine.");
  if (b.action === "hermes-signin" && b.here === true && b.host.toLowerCase() !== os.hostname().toLowerCase()) {
    const label = (await controlMachines()).find((m) => m.host.toLowerCase() === b.host!.toLowerCase())?.label ?? b.host;
    return (await import("./hermesSignInHere")).signInFromHere(b.host, b.bot!, label);
  }
  // a machine from before rule 236 updates Hermes under its own action only
  if (setup.setupTarget === "hermes" && setup.setupAction === "cli-update" && ((await controlMachines()).find((m) => m.host.toLowerCase() === b.host!.toLowerCase())?.controls ?? 0) < LEVEL_CONTROLS) setup.setupAction = "hermes-update";
  const { startJob } = await import("./sessionActions");
  const job = await startJob({ mode: "setup", host: b.host, ...setup });
  if (job.status === "error") throw bad(job.error ?? "It couldn't be sent.");
  return { job: { id: job.id, status: job.status }, say: job.reply };
}
