// Rule 311, on a real disk: links that lead to keys, and folders that only look like git's own store.
// Run: node --experimental-strip-types scripts/test-only-reads-disk.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({ resolve: (s, c, next) => next(s === "./onlyReadsRules" ? `${s}.ts` : s, c) });
const here = path.dirname(fileURLToPath(import.meta.url));
const { looksOnly, plainRepo } = await import(pathToFileURL(path.join(here, "..", "lib", "onlyReads.ts")).href);

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mc-reads-")));
const at = (...p) => path.join(root, ...p);
const put = (p, text = "x") => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, text));
try {
  // a project, one next to it, a work tree of it, and a folder made to look like git's store
  put(at("shop", ".git", "HEAD"));
  put(at("shop", "src", "a.ts"));
  put(at("other", ".git", "HEAD"));
  put(at("tree", ".git"), `gitdir: ${at("shop", ".git", "worktrees", "tree").replace(/\\/g, "/")}\n`);
  put(at("odd", ".git"), `gitdir: ${at("shop", "made").replace(/\\/g, "/")}\n`);
  put(at("shop", "made", "HEAD"));
  put(at("shop", "made", "objects", "x"));
  put(at("keys", ".ssh", "config"));
  fs.symlinkSync(at("keys", ".ssh"), at("shop", "notes"), "junction");

  assert.equal(await plainRepo(at("shop", "src")), true);
  assert.equal(await plainRepo(at("tree")), true);
  assert.equal(await plainRepo(at("odd")), false, "its store is no project's");
  assert.equal(await plainRepo(at("shop", "made")), false, "git would take this folder's settings");
  assert.equal(await plainRepo(at("shop", "made", "objects")), false);

  const cwd = at("shop");
  const bash = (command) => looksOnly("Bash", { command }, cwd);
  assert.equal(await bash("git log -3"), true);
  assert.equal(await bash("cd ../other && git status"), true);
  assert.equal(await bash(`git -C "${at("tree").replace(/\\/g, "/")}" log`), true);
  assert.equal(await bash("cd made && git status"), false);
  assert.equal(await bash("git -C made status"), false);
  assert.equal(await bash("cd made && cat HEAD"), true, "looking at it is no harm");
  assert.equal(await bash("npm test"), false);

  assert.equal(await looksOnly("Read", { file_path: at("shop", "src", "a.ts") }, cwd), true);
  assert.equal(await looksOnly("Read", { file_path: at("shop", "not-there.ts") }, cwd), true);
  assert.equal(await looksOnly("Read", { file_path: at("shop", "notes", "config") }, cwd), false, "a link to where keys lie");
  assert.equal(await looksOnly("Grep", { pattern: "Host", path: "notes" }, cwd), false);
  assert.equal(await bash("cat notes/config"), false, "the same link in a command");
  assert.equal(await bash("cd notes && cat config"), false);
  assert.equal(await bash("cat src/a.ts"), true);

  // the lines of every file in a folder: after a look at what lies there
  put(at("plain", "a.txt"), "x=1");
  put(at("plain", "deep", "b.txt"), "x=2");
  put(at("kept", "deep", ".env"), "KEY=1");
  const all = (path, x = {}) => looksOnly("Grep", { pattern: "=", path, output_mode: "content", ...x }, cwd);
  assert.deepEqual([await all("../plain"), await all("../kept"), await all("../kept", { glob: "*.ts" }), await all("../kept", { output_mode: "files_with_matches" }), await all("../plain/a.txt"), await all("../other")], [true, false, true, true, true, false]);
  assert.deepEqual([await bash("grep -rn = ../plain"), await bash("grep -rn = ../kept"), await bash("cd ../kept && grep -rn ="), await bash("grep -rl = ../kept"), await bash("rg = ../kept"), await bash("diff ../plain ../kept"), await bash("diff ../plain/a.txt src/a.ts")], [true, false, false, true, false, false, true]);
  assert.equal(await all(at("shop")), false, "a link in it leads elsewhere");
  // where there is no project, git compares whatever it is given
  const above = [root];
  while (path.dirname(above[0]) !== above[0]) above.unshift(path.dirname(above[0]));
  if (!above.some((d) => fs.existsSync(path.join(d, ".git")))) assert.equal(await plainRepo(at("plain")), false);
} finally {
  for (let i = 0; i < 10; i++) {
    try {
      fs.rmSync(root, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}
console.log("only reads, on disk: ok");
