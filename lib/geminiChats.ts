import fsp from "fs/promises";
import os from "os";
import path from "path";
import type { DirectSession } from "./directRules";
import { geminiSession } from "./geminiChatRules";

/**
 * Gemini CLI's own conversations on this machine (rule 361): ~/.gemini/tmp/<project>/chats/session-<date>-<id>.jsonl (.json before
 * 2026), the folder they were held in beside them in .project_root. Sub-agents' are in folders of their own and aren't listed. Read-only.
 */
const ROOT = path.join(os.homedir(), ".gemini", "tmp");
const NAME = /^session-.+\.jsonl?$/;
const MOST = 64 << 20;

export async function geminiFiles(): Promise<string[]> {
  const out: string[] = [];
  for (const project of await fsp.readdir(ROOT).catch(() => [] as string[])) {
    const dir = path.join(ROOT, project, "chats");
    for (const n of await fsp.readdir(dir).catch(() => [] as string[])) if (NAME.test(n)) out.push(path.join(dir, n));
  }
  return out;
}

const folders = new Map<string, string>();
/** The folder the conversation was held in; "" when the program didn't write it down (older versions). */
async function folderOf(file: string): Promise<string> {
  const project = path.dirname(path.dirname(file));
  const known = folders.get(project);
  if (known) return known;
  const root = (await fsp.readFile(path.join(project, ".project_root"), "utf8").catch(() => "")).trim();
  if (root) folders.set(project, root);
  return root;
}

const kept = new Map<string, { sig: string; session: DirectSession | null }>();
/** One conversation as its file is now; null when it isn't one of the owner's. Throws when it can't be read. */
export async function readGemini(file: string, clean: (text: string) => string): Promise<DirectSession | null> {
  const st = await fsp.stat(file);
  const sig = `${st.mtimeMs}:${st.size}`;
  const k = kept.get(file);
  if (k?.sig === sig) return k.session;
  if (st.size > MOST) return null;
  const session = geminiSession(await fsp.readFile(file, "utf8"), await folderOf(file), clean);
  kept.delete(file);
  kept.set(file, { sig, session });
  if (kept.size > 12) kept.delete(kept.keys().next().value as string);
  return session;
}
