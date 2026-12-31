import { counted } from "./countWords";
import fs from "fs";
import path from "path";
import { runQuiet } from "./runQuiet";

/**
 * Bring a folder on THIS machine up to date with GitHub before a task uses it. Found on Raider18: the usip
 * folder was 636 commits behind, and a task answered from that old copy. Fast-forward only, and only when
 * nothing local can be lost: no uncommitted changes to tracked files and no commits GitHub doesn't have. The server
 * goes on while git talks to GitHub, up to a minute on a slow line (rule 295).
 */
export async function freshenFolder(folder: string): Promise<{ behind: number; updated: boolean; note?: string }> {
  const git = (args: string[], timeoutMs = 60_000) => runQuiet("git", ["-C", folder, ...args], { timeoutMs, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } });
  if (!fs.existsSync(path.join(folder, ".git"))) return { behind: 0, updated: false };
  const f = await git(["fetch", "-q", "origin"]);
  if (f.code !== 0) return { behind: 0, updated: false, note: `couldn't check GitHub for newer code (${(f.err || "fetch failed").trim().split("\n")[0].slice(0, 120)})` };
  const counts = await git(["rev-list", "--left-right", "--count", "HEAD...@{u}"]);
  if (counts.code !== 0) return { behind: 0, updated: false, note: "its branch doesn't follow a GitHub branch, so it wasn't checked" };
  const [ahead, behind] = counts.out.trim().split(/\s+/).map(Number);
  if (!behind) return { behind: 0, updated: false };
  const dirty = (await git(["status", "--porcelain", "--untracked-files=no"])).out.trim().length > 0;
  if (dirty || ahead) return { behind, updated: false, note: `it is ${counted(behind, "commit")} behind GitHub and wasn't updated: it has ${dirty ? "uncommitted changes" : ""}${dirty && ahead ? " and " : ""}${ahead ? `${ahead} commit${ahead === 1 ? "" : "s"} GitHub doesn't have` : ""}` };
  const m = await git(["merge", "--ff-only", "-q", "@{u}"], 120_000);
  if (m.code !== 0) return { behind, updated: false, note: `it is ${counted(behind, "commit")} behind GitHub and the update failed (${(m.err || "").trim().split("\n")[0].slice(0, 120)})` };
  return { behind, updated: true, note: `brought up to date with GitHub first (${counted(behind, "commit")})` };
}
