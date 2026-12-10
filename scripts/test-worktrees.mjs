import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/worktreeRules.ts (rule 134), and a real task copy made, merged and removed with git in a temp folder.
// Run: node --experimental-strip-types scripts/test-worktrees.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { copySlug, copyFolderFor, isCopyPathOf, COPIES_DIR } = await import(pathToFileURL(path.join(here, "..", "lib", "worktreeRules.ts")).href);

assert.equal(copySlug("Fix the login page!"), "fix-the-login-page");
assert.equal(copySlug("  --Ünïcode & spaces--  "), "n-code-spaces");
assert.match(copySlug("!!!"), /^task-[a-z0-9]+$/);
assert.equal(copySlug("a".repeat(60)).length, 40);
assert.ok(!copySlug("x".repeat(39) + "-yyy").endsWith("-"));
const main = path.resolve("/p/Projects/myapp");
assert.equal(copyFolderFor(main, "fix"), path.join(path.resolve("/p/Projects"), COPIES_DIR, "myapp", "fix"));
assert.ok(isCopyPathOf(copyFolderFor(main, "fix"), main));
assert.ok(!isCopyPathOf(path.resolve("/p/Projects/other"), main));
assert.ok(!isCopyPathOf(path.join(path.resolve("/p/Projects"), COPIES_DIR, "myapp", "..", "x"), main));
assert.ok(!isCopyPathOf(path.join(path.resolve("/p/Projects"), COPIES_DIR, "otherapp", "fix"), main));
console.log("ok - names and places");

// git: worktree add / merge --no-ff / worktree remove keep the branch (what lib/worktrees.ts runs)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-wt-"));
const repo = path.join(tmp, "app");
const g = (cwd, ...a) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
fs.mkdirSync(repo);
g(repo, "init", "-q", "-b", "main");
fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
g(repo, "add", "-A");
g(repo, "commit", "-q", "-m", "first");
const copy = copyFolderFor(repo, "feature");
fs.mkdirSync(path.dirname(copy), { recursive: true });
g(repo, "worktree", "add", "-q", "-b", "task/feature", copy, "main");
fs.writeFileSync(path.join(copy, "b.txt"), "two\n");
g(copy, "add", "-A");
g(copy, "commit", "-q", "-m", "feature");
// per-copy undo refs are not seen from the main folder
g(copy, "update-ref", "refs/worktree/daedalus-checkpoints/x1", "HEAD");
assert.equal(g(repo, "for-each-ref", "refs/worktree/").trim(), "", "a copy's undo points are its own");
assert.ok(g(copy, "for-each-ref", "refs/worktree/").includes("daedalus-checkpoints/x1"));
g(repo, "merge", "--no-ff", "-q", "-m", "merge", "task/feature");
assert.ok(fs.existsSync(path.join(repo, "b.txt")), "merged into main");
g(repo, "worktree", "remove", copy);
assert.ok(!fs.existsSync(copy));
assert.ok(g(repo, "branch", "--list", "task/feature").includes("task/feature"), "the branch is kept");
fs.rmSync(tmp, { recursive: true, force: true });
console.log("ok - a copy made, merged and removed; the branch stays");
console.log("all passed");
