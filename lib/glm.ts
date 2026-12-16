import crypto from "crypto";
import fs from "fs";
import path from "path";
import os from "os";
import { readRegistry, uniqueId, writeRegistry } from "./registry";

/**
 * Z.ai's GLM Coding Plan as session tool "glm": Claude Code running on GLM (rule 74).
 *
 * Z.ai's own setup puts its address and key into ~/.claude/settings.json. That would move every Claude Code
 * session on the machine to GLM, and worse: tested 2026-12-04 against a stand-in server, Claude Code signed in
 * to a Claude subscription sends its OWN sign-in token to a custom ANTHROPIC_BASE_URL even when
 * ANTHROPIC_AUTH_TOKEN is set. So a GLM run uses a config folder of its own (CLAUDE_CONFIG_DIR = data/glm-claude:
 * no Claude sign-in, no MCP servers, no hooks), where only the Z.ai key is sent (verified the same way).
 * The key is the one on THIS machine's Settings → "GLM Coding Plan (subscription)" model; it never travels
 * (machines share only whether they have one, and a fingerprint of it).
 */

/** Z.ai's Anthropic-compatible address for the Coding Plan (docs.z.ai/devpack/tool/claude) */
export const GLM_ANTHROPIC_URL = "https://api.z.ai/api/anthropic";
/** the Coding Plan's OpenAI-compatible address: how the Settings model is recognised */
/** The Coding Plan's OpenAI-compatible address (the plan's, not the pay-as-you-go one). */
export const GLM_CODING_URL = "https://api.z.ai/api/coding/paas/v4";
/** The Hermes Bot that runs on the Coding Plan (setup action "hermes-glm"). */
export const GLM_BOT = "glm";
export const GLM_CODING_RE = /^https:\/\/api\.z\.ai\/api\/coding\/paas\/v4\/?$/i;
/** Claude Code's three model slots, mapped to the plan's models (Fast / Balanced / Best on the Hub) */
export const GLM_MODELS = { opus: "glm-5.4", sonnet: "glm-5.4", haiku: "glm-5.3-flash" };

export const glmDir = (): string => path.join(process.cwd(), "data", "glm-claude");

/** The Coding Plan key from this machine's registry (data/registry.json), or undefined. Never logged or shared. */
export async function glmKey(): Promise<string | undefined> {
  const reg = await readRegistry().catch(() => null);
  const l = reg?.llms.find((x) => GLM_CODING_RE.test(x.baseUrl.trim()) && x.apiKey);
  return l?.apiKey || undefined;
}

/** A key as Z.ai issues it: one token, no spaces (checked before it is stored or sent). */
export const GLM_KEY_RE = /^[\w.\-]{16,256}$/;

/**
 * Save a Coding Plan key on THIS machine: the existing "GLM Coding Plan" model gets it, or one is added (GLM-5.4,
 * Auto allowed: the owner chose that Auto and the fallback may use the plan, 2026-12-04). Returns whether it changed.
 */
export async function storeGlmKey(key: string): Promise<"added" | "updated" | "same"> {
  if (!GLM_KEY_RE.test(key)) throw new Error("That doesn't look like a GLM Coding Plan key.");
  const reg = await readRegistry();
  const l = reg.llms.find((x) => GLM_CODING_RE.test(x.baseUrl.trim()));
  if (l) {
    if (l.apiKey === key) return "same";
    l.apiKey = key;
    await writeRegistry(reg);
    return "updated";
  }
  const taken = new Set([...reg.llms.map((x) => x.id), ...reg.commandAgents.map((a) => a.id)]);
  reg.llms.push({ id: uniqueId("glm-coding-plan", taken), name: "GLM Coding Plan", provider: "glm-coding", baseUrl: "https://api.z.ai/api/coding/paas/v4", model: GLM_MODELS.sonnet, apiKey: key, accent: "lime", autoRoute: true });
  await writeRegistry(reg);
  return "added";
}

/**
 * Copy this machine's Coding Plan key to the other machines, over the LAN only (rule 74; the same path as the web
 * front's key, rule 55: never the vault, OneDrive, the GitHub backup or the web front). Each target takes it only
 * when it allows changes from the fleet, and both ends log it. `hosts` limits it to some machines.
 */
export async function shareGlmKey(hosts?: string[]): Promise<{ sent: string[]; skipped: string[] }> {
  const key = await glmKey();
  if (!key) throw new Error("This machine has no GLM Coding Plan key to copy. Save it here first (Fleet → Agents & fallback, or Settings).");
  const { clusterStatus } = await import("./cluster");
  const { peerFetch, PeerUnavailable } = await import("./peer");
  const { logRemote } = await import("./remoteLog");
  const st = await clusterStatus().catch(() => null);
  const me = os.hostname();
  const nodes = (st?.nodes ?? []).filter((n) => !n.self && n.host !== me && (!hosts?.length || hosts.some((h) => h.toLowerCase() === n.host.toLowerCase())));
  const sent: string[] = [];
  const skipped: string[] = [];
  for (const n of nodes) {
    const label = (n as { label?: string }).label || n.host;
    if (!n.online) {
      skipped.push(`${label}: offline`);
      continue;
    }
    const entry = { id: `glmkey-${Date.now().toString(36)}-${n.host}`, dir: "out" as const, host: n.host, hostLabel: label, from: me, kind: "setup" as const, via: "lan" as const, what: "Copy the GLM Coding Plan key" };
    try {
      const r = await peerFetch<{ ok?: boolean; result?: string }>(n.host, "/peer/glm-key", { body: { key }, timeoutMs: 10_000, force: true });
      sent.push(`${label}${r?.result === "same" ? " (already had it)" : ""}`);
      await logRemote({ ...entry, outcome: "accepted" }).catch(() => {});
    } catch (e) {
      const why = (e as Error).message;
      skipped.push(`${label}: ${e instanceof PeerUnavailable ? "not reachable on your home network (the key is never sent any other way)" : why}`);
      await logRemote({ ...entry, outcome: "refused", reason: why.slice(0, 200) }).catch(() => {});
    }
  }
  return { sent, skipped };
}

/** A short fingerprint of the key (rule 34's idea: machines on one plan add up), never the key. */
export const glmFingerprint = (key: string): string => crypto.createHash("sha256").update(`glm:${key}`).digest("hex").slice(0, 12);

/** The environment for one GLM run, added AFTER cleanEnv() (which strips every ANTHROPIC_* / CLAUDE_* variable). */
export function glmEnv(key: string): Record<string, string> {
  const dir = glmDir();
  fs.mkdirSync(dir, { recursive: true });
  return {
    CLAUDE_CONFIG_DIR: dir,
    ANTHROPIC_BASE_URL: GLM_ANTHROPIC_URL,
    ANTHROPIC_AUTH_TOKEN: key,
    ANTHROPIC_DEFAULT_OPUS_MODEL: GLM_MODELS.opus,
    ANTHROPIC_DEFAULT_SONNET_MODEL: GLM_MODELS.sonnet,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: GLM_MODELS.haiku,
    API_TIMEOUT_MS: "3000000",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_TELEMETRY: "1",
  };
}
