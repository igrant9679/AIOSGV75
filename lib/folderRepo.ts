import fs from "fs";
import path from "path";
import { repoFromConfig } from "./folderRules";

const memo = new Map<string, { at: number; repo?: string }>();
const KEEP_MS = 30 * 60_000;

/**
 * The GitHub repository a folder on this machine belongs to ("owner/name"), read from its .git files: no process is
 * started, so it can be asked for every session. A worktree's .git is a file that points at the main folder's.
 * Undefined for a folder that isn't here, has no .git, or has no GitHub remote.
 */
export function repoOfFolder(folder: string | undefined, now = Date.now()): string | undefined {
  if (!folder || !path.isAbsolute(folder)) return undefined;
  const key = folder.toLowerCase();
  const hit = memo.get(key);
  if (hit && now - hit.at < KEEP_MS) return hit.repo;
  let repo: string | undefined;
  try {
    let dir = path.join(folder, ".git");
    if (fs.statSync(dir).isFile()) {
      const to = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dir, "utf8"))?.[1];
      if (!to) throw new Error("no gitdir");
      dir = path.resolve(folder, to);
      const common = path.join(dir, "commondir");
      if (fs.existsSync(common)) dir = path.resolve(dir, fs.readFileSync(common, "utf8").trim());
    }
    repo = repoFromConfig(fs.readFileSync(path.join(dir, "config"), "utf8"));
  } catch {
    /* not here, or no repository */
  }
  if (memo.size > 3000) memo.clear();
  memo.set(key, { at: now, repo });
  return repo;
}
