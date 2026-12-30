// Tests for lib/folderRules.ts and lib/folderRepo.ts (rule 232): which folder a path in a command names, whether a
// name is a project, and the repository a folder belongs to. Run: node scripts/test-folder-rules.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { register } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib files import each other without ".ts" (as Next wants); let plain node find them
register(
  "data:text/javascript," +
    encodeURIComponent(`export async function resolve(s, c, n) { try { return await n(s, c); } catch (e) { if (s.startsWith(".") && !s.endsWith(".ts")) return n(s + ".ts", c); throw e; } }`),
);
const here = path.dirname(fileURLToPath(import.meta.url));
const lib = (f) => import(pathToFileURL(path.join(here, "..", "lib", f)).href);
const F = await lib("folderRules.ts");
const G = await lib("folderRepo.ts");
const P = await lib("projectNames.ts");

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};

t("a path in a command ends where the command goes on", () => {
  const one = (c) => F.pathsIn(c);
  assert.deepEqual(one("cd C:\\Users\\me\\Documents\\my-app; git status --short"), ["C:\\Users\\me\\Documents\\my-app"]);
  assert.deepEqual(one("cd C:\\Users\\me\\my-app; git fetch -q origin; git merge -q --ff-only origin/x"), ["C:\\Users\\me\\my-app"]);
  assert.deepEqual(one("Get-Content C:\\Users\\me\\my-app\\data\\update.log -Tail 12"), ["C:\\Users\\me\\my-app\\data\\update.log"]);
  assert.deepEqual(one("cd C:\\Users\\me\\my-app && npm test"), ["C:\\Users\\me\\my-app"]);
  assert.deepEqual(one("dir C:\\Users\\me\\my-app /s"), ["C:\\Users\\me\\my-app"]);
  assert.deepEqual(one("Test-Path C:\\Users\\me\\.tool ; Test-Path C:\\Users\\me\\other"), ["C:\\Users\\me\\.tool", "C:\\Users\\me\\other"]);
  assert.deepEqual(one("copy C:\\work\\one.txt C:\\work\\two"), ["C:\\work\\one.txt", "C:\\work\\two"]);
});

t("a variable's part of a path is unknown, so only the folder before it counts", () => {
  assert.deepEqual(F.pathsIn("mkdir C:\\Users\\me\\$n"), ["C:\\Users\\me"]);
  assert.equal(F.cleanFolder("C:\\Users\\me\\apps\\build-$ver\\x"), "C:\\Users\\me\\apps");
  assert.equal(F.cleanFolder("C:\\Users\\me\\apps\\%NAME%"), "C:\\Users\\me\\apps");
});

t("paths with spaces survive, quoted or plainly carried on", () => {
  assert.deepEqual(F.pathsIn('cd "C:\\Users\\me\\My Files - Documents\\Plan (old)"; dir'), ["C:\\Users\\me\\My Files - Documents\\Plan (old)"]);
  assert.deepEqual(F.pathsIn("type C:\\Users\\me\\My Files - Documents\\Plans\\a.txt"), ["C:\\Users\\me\\My Files - Documents\\Plans\\a.txt"]);
  assert.deepEqual(F.pathsIn('{"command":"dir","workdir":"C:\\\\Users\\\\me\\\\Big Plan"}'), ["C:\\Users\\me\\Big Plan"]);
  assert.deepEqual(F.pathsIn("node C:\\Users\\me\\my-app\\run.mjs scripts\\x"), ["C:\\Users\\me\\my-app\\run.mjs"]);
});

t("what is no path stays out", () => {
  assert.deepEqual(F.pathsIn("grep -E 'T:\\d+' file"), []);
  assert.deepEqual(F.pathsIn("echo hello"), []);
  assert.deepEqual(F.pathsIn("ls /Users/me/app; pwd"), ["/Users/me/app"]);
});

t("a sound folder comes back unchanged, whatever it is called", () => {
  for (const f of ["C:\\Users\\me\\My Files - Documents\\R&D (2026)", "C:\\Users\\me\\Plan B", "D:\\Work\\Smith, John", "/Users/me/app", "C:\\x\\v1.2"]) assert.equal(F.cleanFolder(f), f);
});

t("the names that got their own reports are no projects; the owner's are", () => {
  for (const bad of ["my-app; git status --short", "update.log -Pattern", "router.log -Tail 12", "$n", "my-app; $env", ".tool ; Test-Path C"]) assert.equal(F.notAProjectName(bad), "a piece of a command", bad);
  for (const bad of ["", undefined, "Unsorted", "21", "Mission Control jobs", "Daedalus jobs", "Desktop"]) assert.ok(F.notAProjectName(bad), String(bad));
  for (const good of ["Mission Control", "webapp-research", "MeYouSocial", "Plan 2026 - Final", "C1fams Knowledge Base", "AI Persona Skills", "Job Board", "R&D"]) assert.equal(F.notAProjectName(good), null, good);
  for (const x of ["Daedalus Selftest Rm2", "mc-run-sandbox", "Daedalus Dev Scratch", "app-self-test"]) assert.ok(F.isTestProject(x), x);
  for (const x of ["Scratchpad Pro", "Contest Entries", "Testing Guide", "Clinical Trial"]) assert.equal(F.isTestProject(x), false, x);
});

t("an old record is mended: folder and project, a name you chose is kept", () => {
  const row = (folder, project) => ({ key: "k", project, folder });
  assert.deepEqual(F.tidyRow(row("C:\\Users\\me\\Documents\\my-app; git status --short", "my-app; git status --short")), row("C:\\Users\\me\\Documents\\my-app", "My App"));
  assert.deepEqual(F.tidyRow(row("C:\\Users\\me\\Documents\\my-app\\data\\update.log -Pattern", "update.log -Pattern")), row("C:\\Users\\me\\Documents\\my-app", "My App"));
  assert.deepEqual(F.tidyRow(row("C:\\Users\\me\\$n", "$n")), row("C:\\Users\\me", "Unsorted"));
  assert.equal(F.tidyRow(row("C:\\Users\\me\\my-app; dir", "Grant Tracker")).project, "Grant Tracker");
  const sound = row("C:\\Users\\me\\my-app", "My App");
  assert.equal(F.tidyRow(sound), sound, "the same object when nothing is wrong");
  assert.equal(F.tidyRow({ key: "k", project: "$n" }).project, "Unsorted");
});

t("the repository comes from the folder's own git files, a worktree's too", () => {
  assert.equal(F.repoFromConfig('[remote "up"]\n\turl = https://github.com/a/fork.git\n[remote "origin"]\n\turl = git@github.com:acme/my-app.git\n'), "acme/my-app");
  assert.equal(F.repoFromConfig('[core]\n\turl = https://github.com/a/b\n[remote "origin"]\n\turl = https://example.com/a/b.git'), undefined);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-folder-"));
  try {
    const main = path.join(dir, "main");
    const tree = path.join(dir, "tree");
    const wt = path.join(main, ".git", "worktrees", "tree");
    fs.mkdirSync(wt, { recursive: true });
    fs.mkdirSync(tree);
    fs.writeFileSync(path.join(main, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/acme/my-app.git\n');
    fs.writeFileSync(path.join(wt, "commondir"), "../..\n");
    fs.writeFileSync(path.join(tree, ".git"), `gitdir: ${wt.replace(/\\/g, "/")}\n`);
    assert.equal(G.repoOfFolder(main), "acme/my-app");
    assert.equal(G.repoOfFolder(tree), "acme/my-app");
    assert.equal(G.repoOfFolder(dir), undefined);
    assert.equal(G.repoOfFolder(undefined), undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

t("a project's own data folder is no place projects live, however many folders it holds", () => {
  // the system's temp folder is ignored on purpose, so the test uses this project's own data folder
  fs.mkdirSync(path.join(here, "..", "data"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(here, "..", "data", "test-folders-"));
  try {
    const app = path.join(dir, "my-app");
    for (let i = 0; i < 16; i++) fs.mkdirSync(path.join(app, "data", `f${i}`), { recursive: true });
    fs.writeFileSync(path.join(app, "package.json"), "{}");
    const root = P.projectRootOf(path.join(app, "data", "f3"), true);
    assert.ok(root && !/[\\/]data[\\/]f3$/.test(root), root);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

t("the most used folder wins, read from records made before the rule too", () => {
  assert.equal(P.inferWorkDir([["C:\\Users\\nobody\\Documents\\my-app; git status --short", 1]]), "C:\\Users\\nobody\\Documents\\my-app");
  assert.equal(P.inferWorkDir([["C:\\Users\\nobody\\$n", 3]]), undefined);
});

t("a session is where its file lives, not where it began (rule 248)", () => {
  const scratch = "C:\\Users\\me\\AppData\\Roaming\\Claude\\scratch-workspaces\\a1\\scratch-2026-12-20-6d17bd";
  const app = "C:\\Users\\me\\Documents\\second-app";
  const at = F.encodeProjectDir;
  assert.equal(at(app), "C--Users-me-Documents-second-app");
  // began in a scratch folder, moved to the project; commands in it changed folder and wrote it the Git Bash way
  const seen = [scratch, scratch.replaceAll("\\", "/"), app, "/c/Users/me/Documents/second-app", `${app}\\server`];
  assert.equal(F.livesIn(at(app), seen), app);
  assert.equal(F.livesIn(at(app).toLowerCase(), seen), app);
  // never moved: a command's "cd" doesn't move the session
  assert.equal(F.livesIn(at(scratch), seen), scratch);
  // brought from another PC: its file is under this one's home folder
  assert.equal(F.livesIn("C--Users-me", ["C:\\Users\\Old", "C:\\Users\\Old\\code"], "C:\\Users\\me"), "C:\\Users\\me");
  // nothing fits: the first, as before; nothing at all: nothing
  assert.equal(F.livesIn("somewhere-else", seen, "C:\\Users\\me"), scratch);
  assert.equal(F.livesIn("C--Users-me", [], ""), "");
  // a very long name is cut and ends in a hash
  const long = `C:\\${"deep\\".repeat(60)}app`;
  assert.equal(F.livesIn(`${at(long).slice(0, 200)}-1x9k2`, [scratch, long]), long);
  assert.equal(F.isProjectDirOf("", ""), false);
});

t("a reply whose folder is gone goes on where the session lives, never in a guess (rule 248)", () => {
  const scratch = "C:\\Users\\me\\AppData\\Roaming\\Claude\\scratch-workspaces\\a1\\scratch-1";
  const app = "C:\\Users\\me\\Documents\\second-app";
  const on = (...l) => (p) => l.includes(p);
  assert.equal(P.folderToContinueIn(scratch, { cwd: app, folder: app }, on(scratch, app)), scratch);
  assert.equal(P.folderToContinueIn(scratch, { cwd: app }, on(app)), app);
  assert.equal(P.folderToContinueIn(scratch, { cwd: scratch, folder: app }, on(app)), app);
  assert.equal(P.folderToContinueIn("C:\\code\\gone", { cwd: "C:\\code\\gone", folder: app }, on(app)), null, "a real folder that is gone is said, not replaced");
  assert.equal(P.folderToContinueIn(scratch, undefined, on(app)), null);
});

t("a copy of the project that Claude Code keeps inside it is the project; a folder named by a number is none (rule 268)", () => {
  assert.equal(F.outOfWorktree("C:\\code\\my-app\\.claude\\worktrees\\fix-login"), "C:\\code\\my-app");
  assert.equal(F.outOfWorktree("/c/code/my-app/.claude/worktrees/fix-login/src/a.ts"), "C:\\code\\my-app\\src\\a.ts");
  assert.equal(F.outOfWorktree("C:\\code\\my-app\\src"), "C:\\code\\my-app\\src");
  assert.equal(P.folderProject("C:\\code\\my-app\\.claude\\worktrees\\fix-login"), "C:\\code\\my-app");
  assert.equal(P.folderProject("C:\\Users\\me\\.claude\\worktrees\\x"), undefined, "a home folder is still no project");
  assert.equal(P.folderProject("C:\\code\\my-app\\.claude\\agents"), undefined, "its other hidden folders stay hidden");
  const hash = "9c1e5a7d2b3f4061a8c9d0e1f2a3b4c5";
  assert.equal(F.notAProjectName(hash), "no name");
  assert.equal(F.notAProjectName("deadbeefdeadbeef"), null, "letters alone may be a word");
  assert.equal(F.notAProjectName("mission-control-2026"), null);
  assert.deepEqual(P.tallyDirs(["C:\\code\\my-app\\.claude\\worktrees\\fix-login\\src\\a.ts"]), [["C:\\code\\my-app\\src", 1]]);
  assert.equal(P.inferWorkDir([[`C:\\repos\\${hash}`, 9], ["C:\\code\\my-app", 2]]), "C:\\code\\my-app");
  assert.equal(P.inferWorkDir([[`C:\\repos\\${hash}`, 9]]), undefined);
});

console.log(`\n${n} tests passed`);
