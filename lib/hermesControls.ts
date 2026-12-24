import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { cleanEnv } from "./runners";
import { configSteps, parseChange, splitModel, valueText, yamlAt, type HermesChange } from "./controlRules";
import { findHermesBot, forgetBots } from "./hermesBots";
import { hermesProfiles } from "./hermesSessions";
import { forgetModelChoices, hermesCli, modelChoices, restartGateway } from "./hermesGateway";
import { providerName } from "./hermesModelRules";
import { hasDoor } from "./frontDoorRules";

/**
 * Hermes's settings changed on THIS machine by Hermes's own CLI (rules 33, 204, 205): a setting from the whitelist in
 * lib/controlRules.ts, a restart of its gateway, and Daedalus's door added to a Bot. Nothing here writes Hermes's
 * files; config.yaml is only read, for the values on that list.
 */

const strip = (t: string) => t.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
/** the last words of a CLI that failed, without the notes about its own packages */
const tail = (t: string) =>
  strip(t).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(hint|cause):|pm doctor|\.whl/i.test(l)).slice(-3).join(" · ").slice(0, 400);

const homeOf = (bot: string) => hermesProfiles().find((p) => p.name === bot)?.home;
const configOf = (bot: string): string => {
  const home = homeOf(bot);
  try {
    return home ? fs.readFileSync(path.join(home, "config.yaml"), "utf8") : "";
  } catch {
    return "";
  }
};
const named = (bot: string) => (bot === "default" ? "Hermes" : `Hermes · ${bot}`);
const forBot = (bot: string, args: string[]) => (bot === "default" ? args : ["-p", bot, ...args]);
const announce = () => {
  forgetBots();
  forgetModelChoices();
  void import("./sessionShare").then((m) => m.shareNow()).catch(() => {});
};

async function set(bot: string, key: string, value: string): Promise<void> {
  const r = await hermesCli(forBot(bot, ["config", "set", key, value]), 90_000);
  if (r.code !== 0) throw new Error(`Hermes didn't take ${key}: ${tail(r.err || r.out) || `it stopped with code ${r.code}`}`);
}

/** A provider that is a server at an address of its own: only that machine's `hermes model` knows the address. */
const OWN_SERVER = /^(custom|llamacpp|llama\.cpp|ollama|lmstudio|vllm)/i;

async function changeModel(c: HermesChange, label: string): Promise<string> {
  const want = splitModel(c.value)!;
  const before = findHermesBot(c.bot)!;
  const who = named(c.bot);
  const moves = before.provider !== want.provider;
  if (!moves && before.model === want.model) return `${who} on ${label} already runs ${want.model}.`;
  if (moves) {
    if (OWN_SERVER.test(want.provider)) throw new Error(`${providerName(want.provider)} is a server with its own address: pick it at ${label} with \`hermes model\`.`);
    // only a provider this Hermes is signed in to; when it can't say (its gateway isn't running), Hermes itself will
    const offered = await modelChoices(c.bot).catch(() => []);
    if (offered.length && !offered.some((p) => p.slug === want.provider)) throw new Error(`${who} on ${label} isn't signed in to ${providerName(want.provider)}. Sign in there first, then change the model.`);
  }
  const oldUrl = yamlAt(configOf(c.bot), ["model", "base_url"]);
  try {
    if (moves) {
      await set(c.bot, "model.provider", want.provider);
      // Hermes clears the old provider's address when it knows whose it is; one it doesn't know it KEEPS, and requests
      // (and the new provider's key) would go to the old server
      const now = configOf(c.bot);
      if (oldUrl && yamlAt(now, ["model", "base_url"]) === oldUrl) {
        for (const k of ["base_url", "api_mode"]) if (yamlAt(now, ["model", k])) await hermesCli(forBot(c.bot, ["config", "unset", `model.${k}`]), 90_000);
        if (yamlAt(configOf(c.bot), ["model", "base_url"])) throw new Error("Hermes kept the old provider's address.");
      }
      if (want.provider === "zai") {
        // Z.ai's general address bills the wallet; the Coding Plan has its own (rule 74)
        const g = await import("./glm");
        if (await g.glmKey().catch(() => null)) await set(c.bot, "model.base_url", g.GLM_CODING_URL);
      }
    }
    await set(c.bot, "model.default", want.model);
  } catch (e) {
    // never leave it half changed: the old model at the new provider answers nobody
    if (moves && before.provider && before.model) {
      await set(c.bot, "model.provider", before.provider).catch(() => {});
      if (oldUrl) await set(c.bot, "model.base_url", oldUrl).catch(() => {});
      await set(c.bot, "model.default", before.model).catch(() => {});
    }
    announce();
    throw e;
  }
  announce();
  const after = findHermesBot(c.bot);
  if (after?.model !== want.model || after?.provider !== want.provider) throw new Error(`Hermes says it runs ${after?.model ?? "nothing"} (${after?.provider ?? "no provider"}) after the change.`);
  return `${who} on ${label} now runs ${want.model} through ${providerName(want.provider)} (was ${before.model ?? "unset"}${moves && before.provider ? `, ${providerName(before.provider)}` : ""}). New conversations use it.`;
}

/** Setup action "hermes-set": one setting of one Bot here. Read back from Hermes's file before it says "done". */
export async function applyHermesChange(target: string, label: string): Promise<string> {
  const c = parseChange(target);
  if (!c) throw new Error("That isn't a setting Daedalus changes.");
  const bot = findHermesBot(c.bot);
  if (!bot) throw new Error(`${label} has no ${named(c.bot)}.`);
  if (c.setting.kind === "model") return changeModel(c, label);
  if (c.setting.kind === "fallback" && c.value !== "off") {
    const want = splitModel(c.value)!;
    const offered = await modelChoices(c.bot).catch(() => []);
    if (offered.length && !offered.some((p) => p.slug === want.provider)) throw new Error(`${named(c.bot)} on ${label} isn't signed in to ${providerName(want.provider)}.`);
  }
  for (const [k, v] of configSteps(c)) await set(c.bot, k, v);
  announce();
  const now = findHermesBot(c.bot)?.set?.[c.setting.key];
  const want = c.value;
  if ((now ?? c.setting.def) !== want) throw new Error(`Hermes says "${valueText(c.setting, now)}" after the change.`);
  const said = `${named(c.bot)} on ${label}: "${c.setting.label}" is now ${valueText(c.setting, want).toLowerCase()}.`;
  if (c.setting.key !== "telegram") return `${said} New conversations use it.`;
  // its channels are opened when the gateway starts
  const r = await restartGateway("its Telegram channel was switched");
  return `${said} ${r.ok ? "Hermes was restarted so it counts now." : `It counts from Hermes's next restart (${r.say}).`}`;
}

/** Setup action "hermes-restart": the gateway stopped and started by Hermes itself. */
export async function restartHermes(label: string): Promise<string> {
  const r = await restartGateway("asked for in Daedalus");
  announce();
  if (!r.ok) throw new Error(r.say);
  return `Restarted Hermes on ${label}. ${r.say}`.trim();
}

/** Hermes asks "Enable all tools? [Y/n]" and saves nothing without an answer; this is what `echo Y|` sends. */
function hermesAnswered(args: string[], answer: string, timeoutMs: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(process.env.HERMES_BIN || "hermes", args, { windowsHide: true, env: cleanEnv(), shell: false });
    } catch (e) {
      return resolve({ code: -1, out: (e as Error).message });
    }
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (out += d));
    child.stdin?.on("error", () => {});
    child.stdin?.end(`${answer}\r\n`);
    child.on("error", (e) => {
      clearTimeout(t);
      resolve({ code: -1, out: out || e.message });
    });
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({ code: code ?? -1, out });
    });
  });
}

/**
 * Setup action "hermes-door" (rule 205): connect one Bot here to what Daedalus knows and can do, the way
 * scripts/connect-hermes.ps1 does it by hand: `hermes mcp add daedalus` pointing at THIS machine's own copy of the
 * door. The request names a Bot and nothing else.
 */
export async function connectDoor(bot: string, label: string): Promise<string> {
  if (!findHermesBot(bot)) throw new Error(`${label} has no ${named(bot)}.`);
  const door = path.join(process.cwd(), "scripts", "daedalus-mcp.mjs");
  if (!fs.existsSync(door)) throw new Error(`${label}'s copy of Daedalus has no door for Hermes yet: update it first.`);
  if (hasDoor(configOf(bot))) {
    // an entry may point at a folder that moved: make it again
    await hermesAnswered(forBot(bot, ["mcp", "remove", "daedalus"]), "y", 90_000);
  }
  const r = await hermesAnswered(forBot(bot, ["mcp", "add", "daedalus", "--command", "node", "--args", door]), "Y", 120_000);
  announce();
  if (!hasDoor(configOf(bot))) throw new Error(`Hermes didn't take the connection: ${tail(r.out) || `it stopped with code ${r.code}`}`);
  const n = strip(r.out).match(/(\d+)\/\d+ tools enabled/)?.[1];
  return `${named(bot)} on ${label} is connected to Daedalus${n ? ` (${n} tools)` : ""}: it can search the shared knowledge, sessions and project pages, and do routine work. New conversations have it.`;
}
