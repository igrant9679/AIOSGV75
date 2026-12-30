import fs from "fs";
import { exeExists } from "./exeExists";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { cliAvailable } from "./cliAvailable";
import { hermesInstalled } from "./hermesSessions";
import { acpInstalled, findAcpAgent, readAcpAgents } from "./acpAgents";
import { localChoice, localModelFits, servedLocalModel, servedQwen } from "./localModel";
import { DEFAULT_ORDER, STEP_RE, type FallbackStep } from "./fallbackPlan";
import type { SubscriptionMeter } from "./sessions";
import { readStored, renameOver } from "./safeWrite";

/**
 * This machine's "when a plan hits its limit" setting (data/fallback.json) and what each step needs
 * to be usable here. Each machine decides for itself: the fallback runs where the conversation was
 * running, with that machine's tools and sign-ins.
 *
 *   { "enabled": true, "order": ["claude", "codex", "local"] }
 *
 * Every step is a subscription or free: Claude and Codex on their plans (API keys are stripped,
 * AGENTS.md rule 8), an ACP agent on its own sign-in, the local model on this PC. Hermes is not in
 * the default order because it may run on Nous credit; add it if its sign-in is a plan.
 */

export interface FallbackSettings {
  enabled: boolean;
  order: FallbackStep[];
}

const FILE = path.join(process.cwd(), "data", "fallback.json");

export async function readFallback(): Promise<FallbackSettings> {
  try {
    const raw = (await readStored(FILE)) as Partial<FallbackSettings> & { glmSeen?: boolean; qwenSeen?: boolean };
    let order = Array.isArray(raw.order) ? raw.order.filter((s): s is string => typeof s === "string" && STEP_RE.test(s)) : DEFAULT_ORDER;
    // An order saved before GLM existed gets it once, before the local model (the owner chose this, 2026-12-04);
    // the next save records glmSeen, so taking it out again sticks
    if (!raw.glmSeen && !order.includes("glm")) {
      const at = order.indexOf("local");
      order = at < 0 ? [...order, "glm"] : [...order.slice(0, at), "glm", ...order.slice(at)];
    }
    // the same for Qwen 4 on llama.cpp (rule 179), straight after Claude (the owner's choice, 2026-12-16)
    if (!raw.qwenSeen && !order.includes("qwen")) {
      const at = order.indexOf("claude");
      order = at < 0 ? ["qwen", ...order] : [...order.slice(0, at + 1), "qwen", ...order.slice(at + 1)];
    }
    return { enabled: raw.enabled !== false, order: [...new Set(order)] };
  } catch {
    return { enabled: true, order: DEFAULT_ORDER };
  }
}

export async function saveFallback(v: Partial<FallbackSettings>): Promise<FallbackSettings> {
  const cur = await readFallback();
  const next: FallbackSettings = {
    enabled: typeof v.enabled === "boolean" ? v.enabled : cur.enabled,
    order: Array.isArray(v.order) ? [...new Set(v.order.filter((s): s is string => typeof s === "string" && STEP_RE.test(s)))].slice(0, 12) : cur.order,
  };
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify({ ...next, glmSeen: true, qwenSeen: true }, null, 2), "utf8");
  await renameOver(tmp, FILE);
  return next;
}

/**
 * Can this step run here right now? Installed, signed in as far as can be told without opening a
 * credentials file's contents, and not known to be at its limit on this machine.
 */
export async function stepReady(step: FallbackStep, meters: SubscriptionMeter[] = []): Promise<{ ok: boolean; why?: string }> {
  const limited = (tool: string) => meters.some((m) => m.tool === tool && m.status === "limited" && (!m.resetsAt || m.resetsAt > Date.now()));
  if (step === "claude") {
    if (!cliAvailable("claude")) return { ok: false, why: "not installed" };
    if (limited("claude")) return { ok: false, why: "at its limit" };
    if (meters.some((m) => m.tool === "claude" && m.signIn)) return { ok: false, why: "signed out" }; // rule 256
    return { ok: true };
  }
  if (step === "codex") {
    if (!cliAvailable("codex")) return { ok: false, why: "not installed" };
    // signed in = the file exists; it is never read here
    if (!fs.existsSync(path.join(os.homedir(), ".codex", "auth.json"))) return { ok: false, why: "not signed in" };
    if (meters.some((m) => m.tool === "codex" && m.signIn)) return { ok: false, why: "signed out" }; // rule 267
    if (limited("codex")) return { ok: false, why: "at its limit" };
    return { ok: true };
  }
  if (step === "hermes") {
    const bin = process.env.HERMES_BIN;
    if (!(bin ? exeExists(bin) : cliAvailable("hermes")) || !hermesInstalled()) return { ok: false, why: "not installed" };
    return { ok: true };
  }
  if (step === "glm") {
    // Claude Code on the GLM Coding Plan (lib/glm.ts): this machine's key in Settings, and the plan not at its limit
    if (!cliAvailable("claude")) return { ok: false, why: "Claude Code not installed" };
    if (!(await (await import("./glm")).glmKey())) return { ok: false, why: "no GLM Coding Plan key in Settings" };
    if (limited("glm")) return { ok: false, why: "at its limit" };
    return { ok: true };
  }
  if (step === "qwen") {
    // rule 179: this machine's Qwen 4 on llama.cpp, registered as a local agent, and room in memory to load it
    const lm = await servedQwen();
    if (!lm) return { ok: false, why: "no Qwen 4 on llama.cpp here" };
    const fit = await localModelFits(lm);
    return fit.ok ? { ok: true } : { ok: false, why: fit.why };
  }
  if (step === "local") {
    const pref = await localChoice();
    if (pref === false) return { ok: false, why: 'switched off ("local": false)' };
    const lm = await servedLocalModel(pref || undefined);
    if (!lm) return { ok: false, why: "no local model running" };
    const fit = await localModelFits(lm);
    return fit.ok ? { ok: true } : { ok: false, why: fit.why };
  }
  if (step.startsWith("acp:")) {
    const a = await findAcpAgent(step.slice(4));
    if (!a) return { ok: false, why: "not switched on here" };
    if (!acpInstalled(a.command)) return { ok: false, why: "not installed" };
    return { ok: true };
  }
  return { ok: false, why: "unknown" };
}

/** Labels for the steps, ACP agents by their configured name. */
export async function stepLabels(): Promise<Record<string, string>> {
  const out: Record<string, string> = { claude: "Claude Code", codex: "Codex", hermes: "Hermes", glm: "GLM (Claude Code)", qwen: "Qwen 4 (llama.cpp)", local: "Local model" };
  for (const a of await readAcpAgents()) out[`acp:${a.id}`] = a.label;
  return out;
}
