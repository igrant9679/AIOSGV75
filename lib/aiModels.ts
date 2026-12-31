import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { vaultAvailable, vaultInfo } from "./vault";
import { cleanAiSettings, isClaudeModel, ownUse, type AiSettings, type ClaudeModel } from "./controlRules";
import { replaceFile } from "./safeWrite";

/**
 * Which Claude model each of Daedalus's own jobs uses, and what Claude and Codex sessions run on when a request names
 * no model (rule 204). One vault file for the whole network (Cluster/ai-models.json: names only), read fresh each time
 * (rule 1), so a change in Settings counts on every machine from its next job. Without a vault it is this machine's own.
 */
const vaultFile = () => path.join(vaultInfo().base, "Cluster", "ai-models.json");
const LOCAL = path.join(process.cwd(), "data", "ai-models.json");

function readFile(f: string): AiSettings | null {
  try {
    return cleanAiSettings(JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "")));
  } catch {
    return null;
  }
}

export function readAiSettings(): AiSettings {
  return readFile(vaultFile()) ?? readFile(LOCAL) ?? cleanAiSettings(null);
}

export async function saveAiSettings(change: (s: AiSettings) => AiSettings, by: string): Promise<AiSettings> {
  const next = cleanAiSettings(change(readAiSettings()));
  const f = (await vaultAvailable()) ? vaultFile() : LOCAL;
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await replaceFile(f, JSON.stringify({ ...next, at: Date.now(), by: by.replace(/[^\w .-]/g, "").slice(0, 60) }, null, 2));
  return next;
}

/** The model one of Daedalus's own jobs runs on: the owner's choice, else what it has always used. */
export function modelFor(use: string): ClaudeModel {
  const m = readAiSettings().own[use];
  return isClaudeModel(m) ? m : (ownUse(use)?.def ?? "sonnet");
}
/** "Claude Haiku": how a finished piece of work names the model that wrote it. */
export const claudeName = (m: ClaudeModel): string => `Claude ${m[0].toUpperCase()}${m.slice(1)}`;
