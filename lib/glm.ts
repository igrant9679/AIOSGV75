import crypto from "crypto";
import fs from "fs";
import path from "path";
import { readRegistry } from "./registry";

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
