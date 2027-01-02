import { spawn } from "child_process";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultAvailable, vaultInfo } from "./vault";
import { cleanEnv } from "./runners";
import { BACKUP_EXCLUDE, copySince, movedOn, secretIn } from "./vaultBackupRules";
import { readStoredSync, readText, replaceFile } from "./safeWrite";

/**
 * A nightly backup of the vault (the shared brain) to a PRIVATE GitHub repository (rule 61). OneDrive /
 * SharePoint keeps one current copy; this keeps the history, so a bad sync, a deletion or an agent's mistake
 * can be undone note by note.
 *
 * Any machine whose GitHub CLI is signed in to the repository's owner may make it; the first such machine
 * that is on after the set hour makes that night's copy (a marker in the vault stops a second one). The git
 * history lives OUTSIDE the vault (data/vault-backup.git, so .git never syncs through OneDrive) and is
 * pointed at the vault as its working tree; before each copy it moves to the repository's latest commit, so
 * copies from different machines form one history.
 *
 * Never backed up: Agentic OS/Cluster (the machines' shared network key, the Telegram token, coordination
 * files), conflict copies and temp files (BACKUP_EXCLUDE); and any file that looks like it holds a key or
 * token is left out that night and named in the result (secretIn, lib/vaultBackupRules.ts, tested).
 */

export interface VaultBackupConfig { repo: string; enabled: boolean; hour: number; lastAt?: number; lastBy?: string; lastResult?: string; lastTryAt?: number; lastTryBy?: string }
const cfgFile = () => path.join(vaultInfo().base, "Cluster", "vault-backup.json");
const GIT_DIR = path.join(process.cwd(), "data", "vault-backup.git");
/** files that hold words: looked through for keys however big they are */
const WORDS_RE = /\.(md|txt|jsonl?|canvas|csv|html?|ya?ml|xml|log|toml|ini)$/i;

export function readBackupConfig(): VaultBackupConfig | null {
  try {
    const j = readStoredSync(cfgFile());
    return typeof j?.repo === "string" ? { enabled: j.enabled !== false, hour: Number.isInteger(j.hour) ? j.hour : 2, ...j } : null;
  } catch {
    return null;
  }
}
async function writeConfig(c: VaultBackupConfig): Promise<void> {
  const f = cfgFile();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await replaceFile(f, JSON.stringify(c, null, 1));
}

function run(cmd: string, args: string[], opts: { timeoutMs?: number; input?: string } = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    // nobody watches this: git and its sign-in helper fail with words, they never open a window (rule 254)
    const p = spawn(cmd, args, { env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" }, windowsHide: true, shell: false });
    let out = "", err = "";
    const t = setTimeout(() => p.kill(), opts.timeoutMs ?? 120_000);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => {
      clearTimeout(t);
      resolve({ code: -1, out, err: e.message });
    });
    p.on("close", (code) => {
      clearTimeout(t);
      resolve({ code: code ?? -1, out, err });
    });
    if (opts.input !== undefined) p.stdin.end(opts.input);
  });
}
const git = (args: string[], timeoutMs?: number) => run("git", ["--git-dir", GIT_DIR, "--work-tree", vaultInfo().root, ...args], { timeoutMs });

/** Is this machine's GitHub CLI signed in as the repository's owner? */
export async function canBackupHere(repo: string): Promise<boolean> {
  const owner = repo.split("/")[0];
  const r = await run("gh", ["auth", "token", "--hostname", "github.com", "--user", owner], { timeoutMs: 15_000 });
  return r.code === 0 && r.out.trim().length > 10;
}

/** Create the private repository (once) and switch the backup on. */
export async function setupBackup(repo: string, hour = 2): Promise<VaultBackupConfig> {
  if (!/^[\w.-]{1,39}\/[\w.-]{1,100}$/.test(repo)) throw new Error("Name the repository as owner/name.");
  if (!(await vaultAvailable())) throw new Error("The vault isn't available on this machine.");
  if (!(await canBackupHere(repo))) throw new Error(`This machine's GitHub CLI isn't signed in as ${repo.split("/")[0]}. Set it up on a machine where it is (gh auth login in a normal terminal).`);
  const view = await run("gh", ["repo", "view", repo, "--json", "isPrivate"], { timeoutMs: 30_000 });
  if (view.code !== 0) {
    const c = await run("gh", ["repo", "create", repo, "--private", "--description", "Nightly backup of the Daedalus vault (private)."], { timeoutMs: 60_000 });
    if (c.code !== 0) throw new Error(`Couldn't create ${repo}: ${(c.err || c.out).trim().slice(0, 200)}`);
  } else if (!/"isPrivate":\s*true/.test(view.out)) {
    throw new Error(`${repo} exists and is PUBLIC. The vault holds private notes: use a private repository.`);
  }
  const cur = readBackupConfig();
  const next: VaultBackupConfig = { ...(cur ?? {}), repo, enabled: true, hour: Math.min(23, Math.max(0, Math.round(hour))) };
  await writeConfig(next);
  return next;
}
export async function setBackupEnabled(enabled: boolean): Promise<VaultBackupConfig | null> {
  const c = readBackupConfig();
  if (!c) return null;
  const next = { ...c, enabled };
  await writeConfig(next);
  return next;
}

let running = false;
/** Make one copy now, from this machine. `due`: only when the repository has none since then. */
export async function runBackup(due?: number): Promise<string> {
  const c = readBackupConfig();
  if (!c) throw new Error("The vault backup isn't set up.");
  if (running) return "A copy is already being made here.";
  running = true;
  const { readConfig } = await import("./cluster");
  const me = (await readConfig().catch(() => null))?.label || os.hostname();
  try {
    if (!(await canBackupHere(c.repo))) throw new Error(`the GitHub CLI here isn't signed in as ${c.repo.split("/")[0]}`);
    const owner = c.repo.split("/")[0];
    if (!fs.existsSync(path.join(GIT_DIR, "HEAD"))) {
      const i = await run("git", ["init", "--bare", GIT_DIR]);
      if (i.code !== 0) throw new Error(`git init: ${i.err.trim().slice(0, 160)}`);
    }
    for (const [k, v] of [
      ["core.bare", "false"],
      ["core.autocrlf", "false"],
      ["core.quotepath", "off"],
      ["core.longpaths", "true"],
      ["user.name", "Daedalus vault backup"],
      ["user.email", "vault-backup@daedalus.local"],
    ]) await git(["config", k, v]);
    // the empty one first: it drops the PC's own helper, which git would ask before ours (and it opens a sign-in window)
    await git(["config", "--unset-all", "credential.helper"]);
    await git(["config", "--add", "credential.helper", ""]);
    await git(["config", "--add", "credential.helper", `!f() { test "$1" = get || exit 0; echo username=${owner}; echo "password=$(gh auth token --hostname github.com --user ${owner})"; }; f`]);
    const url = `https://github.com/${c.repo}.git`;
    if ((await git(["remote", "get-url", "origin"])).code !== 0) await git(["remote", "add", "origin", url]);
    else await git(["remote", "set-url", "origin", url]);
    await fsp.mkdir(path.join(GIT_DIR, "info"), { recursive: true });
    await fsp.writeFile(path.join(GIT_DIR, "info", "exclude"), BACKUP_EXCLUDE.join("\n") + "\n", "utf8");
    // null: another machine's copy arrived while this one was being made (rule 368)
    const attempt = async (): Promise<string | null> => {
      // one history across machines: start from the repository's latest copy (the working tree is untouched)
      const f = await git(["fetch", "origin", "main"], 300_000);
      if (f.code === 0) await git(["reset", "--mixed", "origin/main"]);
      else {
        // GitHub answers and has no copy yet (2): the first one is made, whatever an earlier try left here. Anything else: nothing can be told,
        // and the commit of a try that couldn't be sent would read "no changes since the last copy", which ends the night for every machine
        const empty = (await git(["ls-remote", "--exit-code", "origin", "refs/heads/main"], 60_000)).code === 2;
        if (!empty) throw new Error(`the last copy on GitHub couldn't be read: ${f.err.trim().slice(-200)}`);
        await git(["update-ref", "-d", "HEAD"]);
      }
      // the repository knows whether tonight's copy is made; the note about it may be an older one that came back
      const made = due !== undefined && f.code === 0 ? copySince((await git(["log", "-1", "--format=%ct%x09%s", "origin/main"])).out, due) : null;
      if (made) {
        const msg = `Tonight's copy is there already${made.by ? `, made by ${made.by}` : ""}.`;
        await writeConfig({ ...(readBackupConfig() ?? c), lastAt: made.at, lastBy: made.by || undefined, lastResult: msg });
        return msg;
      }
      const add = await git(["add", "-A"], 600_000);
      if (add.code !== 0) throw new Error(`git add: ${add.err.trim().slice(0, 200)}`);
      // anything that looks like a key or token stays out of GitHub; a note that got another name counts as a new one, or git calls it "renamed" and it isn't looked at
      const staged = (await git(["diff", "--cached", "--name-only", "--no-renames", "--diff-filter=d", "-z"])).out.split("\0").filter(Boolean);
      const held: string[] = [];
      const unread: string[] = []; // couldn't be looked through: not checked is not clean, so it waits for tomorrow's copy
      for (const rel of staged) {
        const abs = path.join(vaultInfo().root, rel);
        const st = await fsp.stat(abs).catch(() => null);
        if (st && st.size > 2 * 1024 * 1024 && !WORDS_RE.test(rel)) continue; // a picture, a video
        const text = await readText(abs, 3).catch(() => undefined);
        if (text === undefined) unread.push(rel);
        else if (text !== null && secretIn(text)) held.push(rel);
      }
      const out = [...held, ...unread];
      for (let i = 0; i < out.length; i += 50) {
        // back to how the last copy has it (`rm --cached` took the note out of the copy altogether); literal: "[Draft] plan.md" is a name, not a pattern
        const r = await git(["--literal-pathspecs", "reset", "--quiet", "--", ...out.slice(i, i + 50)]);
        if (r.code !== 0) throw new Error(`a file that must stay out couldn't be left out: ${r.err.trim().slice(0, 200)}`);
      }
      const left = `${held.length ? `; held back (they look like they hold a key): ${held.join(", ")}` : ""}${unread.length ? `; couldn't be checked, so left for the next copy: ${unread.slice(0, 5).join(", ")}${unread.length > 5 ? ` and ${unread.length - 5} more` : ""}` : ""}`;
      const changed = (await git(["diff", "--cached", "--name-only"])).out.split("\n").filter(Boolean).length;
      if (!changed) {
        const msg = `No changes since the last copy${left}.`;
        await writeConfig({ ...(readBackupConfig() ?? c), lastAt: Date.now(), lastBy: me, lastResult: msg });
        return msg;
      }
      const cm = await git(["commit", "--quiet", "-m", `Vault backup ${new Date().toISOString().slice(0, 16).replace("T", " ")} from ${me}`], 300_000);
      if (cm.code !== 0) throw new Error(`git commit: ${(cm.err || cm.out).trim().slice(0, 200)}`);
      const p = await git(["push", "origin", "HEAD:main"], 600_000);
      if (p.code !== 0 && movedOn(p.err)) return null; // looked at again: tonight's copy is then there, or this one goes on top of it
      if (p.code !== 0) throw new Error(`git push: ${p.err.trim().slice(-240)}`);
      const msg = `Copied ${changed} changed file${changed === 1 ? "" : "s"} to ${c.repo}${left}.`;
      await writeConfig({ ...(readBackupConfig() ?? c), lastAt: Date.now(), lastBy: me, lastResult: msg });
      return msg;
    };
    const said = (await attempt()) ?? (await attempt());
    if (said === null) throw new Error("other machines were copying at the same moment, twice. It tries again later");
    return said;
  } catch (e) {
    const msg = `Didn't copy: ${(e as Error).message}`;
    await writeConfig({ ...(readBackupConfig() ?? c), lastTryAt: Date.now(), lastTryBy: me, lastResult: msg }).catch(() => {});
    throw new Error(msg);
  } finally {
    running = false;
  }
}

/** The scheduler's half-hourly look: past the hour, no copy since today's slot, and this machine can push. */
export async function vaultBackupTick(): Promise<void> {
  const c = readBackupConfig();
  if (!c?.enabled) return;
  const now = new Date();
  const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate(), c.hour).getTime();
  const due = now.getTime() >= slot ? slot : slot - 24 * 3600e3;
  if ((c.lastAt ?? 0) >= due) return;
  if ((c.lastTryAt ?? 0) > Date.now() - 20 * 60_000) return; // someone tried in the last 20 minutes
  if (!(await canBackupHere(c.repo))) return;
  const { readConfig } = await import("./cluster");
  const me = (await readConfig().catch(() => null))?.label || os.hostname();
  await writeConfig({ ...c, lastTryAt: Date.now(), lastTryBy: me }); // claim the night, so a second machine waits
  await runBackup(due).catch((e: Error) => console.error(`[vault-backup] ${e.message}`));
}
