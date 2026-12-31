// Rule 311, on a real disk: links that lead to keys, folders that only look like git's own store, what a search comes past.
// Run: node --experimental-strip-types scripts/test-only-reads-disk.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({ resolve: (s, c, next) => next(/^\.\/(?:onlyReadsRules|runQuiet)$/.test(s) ? `${s}.ts` : s, c) });
const here = path.dirname(fileURLToPath(import.meta.url));
const { looksOnly, nothingKept, plainRepo } = await import(pathToFileURL(path.join(here, "..", "lib", "onlyReads.ts")).href);

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mc-reads-")));
const at = (...p) => path.join(root, ...p);
const put = (p, text = "x") => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, text));
const store = (p) => (put(path.join(p, "HEAD")), fs.mkdirSync(path.join(p, "objects"), { recursive: true }));
const slashes = (p) => p.replace(/\\/g, "/");
try {
  // a project, one next to it, a work tree of it, and a folder made to look like git's store
  store(at("shop", ".git"));
  put(at("shop", ".git", "worktrees", "tree", "HEAD"));
  put(at("shop", "src", "a.ts"));
  put(at("shop", ".env"), "KEY=1");
  store(at("other", ".git"));
  put(at("other", "a.ts"));
  put(at("tree", ".git"), `gitdir: ${slashes(at("shop", ".git", "worktrees", "tree"))}\n`);
  put(at("odd", ".git"), `gitdir: ${slashes(at("shop", "made"))}\n`);
  store(at("shop", "made"));
  put(at("half", ".git", "HEAD"));
  store(at("half", "deep", ".git"));
  put(at("keys", ".ssh", "config.txt"));
  put(at("far", "deep", "inside", "b.txt"));
  fs.symlinkSync(at("keys", ".ssh"), at("shop", "notes"), "junction");
  fs.symlinkSync(at("far", "deep", "inside"), at("shop", "way"), "junction");

  assert.equal(await plainRepo(at("shop", "src")), true);
  assert.equal(await plainRepo(at("tree")), true);
  assert.equal(await plainRepo(at("odd")), false, "its store is no project's");
  assert.equal(await plainRepo(at("half")), false, "git would go on looking above it");
  assert.equal(await plainRepo(at("shop", "made")), false, "git would take this folder's settings");
  assert.equal(await plainRepo(at("shop", "made", "objects")), false);

  const cwd = at("shop");
  const bash = (command, from = cwd) => looksOnly("Bash", { command }, from);
  assert.equal(await bash("git log -3"), true);
  assert.equal(await bash("cd ../other && git status"), true);
  assert.equal(await bash(`git -C "${slashes(at("tree"))}" log`), true);
  assert.equal(await bash("cd made && git status"), false);
  assert.equal(await bash("git -C made status"), false);
  assert.equal(await bash("cd made && ls"), true, "looking at it is no harm");
  assert.equal(await bash("npm test"), false);
  assert.equal(await bash("git diff HEAD -- src"), false, "a folder has no kind");
  fs.mkdirSync(at("shop", "looks.ts"));
  assert.equal(await bash("git diff HEAD -- looks.ts"), false, "a folder with a file's name");
  assert.equal(await bash("git diff HEAD -- src/a.ts"), true);

  // what isn't there can't be judged: a name may be a short one, or a link by the time it is read
  assert.equal(await looksOnly("Read", { file_path: at("shop", "src", "a.ts") }, cwd), true);
  assert.equal(await looksOnly("Read", { file_path: at("shop", "not-there.ts") }, cwd), false);
  assert.equal(await looksOnly("Read", { file_path: at("shop", ".env") }, cwd), false);
  assert.equal(await looksOnly("Read", { file_path: at("shop", "src", "a.ts") }, ""), false);
  assert.equal(await bash("cat src/a.ts", at("nowhere")), false);
  if (process.platform === "win32") {
    assert.equal(await bash("cat /tmp/a.ts"), false, "Git Bash's own folder: another one for this server");
    const short = (dir, name) => { // the 8.3 name, where the disk keeps them
      const line = execFileSync("cmd.exe", ["/d", "/c", "dir", "/x", "/a", dir], { encoding: "utf8" }).split("\n").find((l) => l.trimEnd().endsWith(name)) ?? "";
      return /(\S+~\d\S*)\s+\S+\s*$/.exec(line)?.[1];
    };
    put(at("shop", "client-secrets.md"));
    const hidden = short(at("shop"), "client-secrets.md");
    if (hidden) assert.equal(await looksOnly("Read", { file_path: at("shop", hidden) }, cwd), false, "a short name for one that holds keys");
  }

  // a link to where keys lie, in every way there
  assert.equal(await looksOnly("Read", { file_path: at("shop", "notes", "config.txt") }, cwd), false);
  assert.equal(await looksOnly("Grep", { pattern: "Host", path: "notes" }, cwd), false);
  assert.equal(await bash("cat notes/config.txt"), false);
  assert.equal(await bash("cd notes && cat config.txt"), false);
  assert.equal(await bash("ls notes"), false);
  assert.equal(await bash("cat src/a.ts"), true);
  // from inside a link, ".." is one folder for the shell and another for the program it starts
  assert.equal(await bash("cd way && cat b.txt"), true);
  assert.equal(await bash("cd way && cat ../src/a.ts"), false);
  assert.equal(await bash("cd way && cd .. && git status"), false);

  // the lines of every file in a folder: after a look at what lies there
  put(at("plain", "a.txt"), "x=1");
  put(at("plain", "deep", "b.txt"), "x=2");
  put(at("kept", "deep", ".env"), "KEY=1");
  put(at("kept", "list.ts"));
  put(at("own", "prices.json"), "{}");
  const all = (path, x = {}) => looksOnly("Grep", { pattern: "=", path, output_mode: "content", ...x }, cwd);
  assert.deepEqual([await all("../plain"), await all("../kept"), await all("../kept", { glob: "*.ts" }), await all("../kept", { output_mode: "files_with_matches" }), await all("../plain/a.txt"), await all("../other"), await all("../own")], [true, false, true, true, true, false, false]);
  for (const [command, ok] of [
    ["grep -rn = ../plain", true], ["grep -rn = ../kept", false], ["cd ../kept && grep -rn =", false], ["grep -rl = ../kept", true], ["grep -rn --include='*.ts' = ../kept", true], ["rg = ../kept", false], ["rg -t ts = ../kept", true],
    ["diff ../plain ../kept", false], ["diff ../plain/a.txt src/a.ts", true], ["diff -q ../plain ../kept", true], ["cat ../plain", false], ["ls -R ../plain", true], ["ls ../kept", true],
  ]) assert.equal(await bash(command), ok, command);
  assert.equal(await all(at("shop")), false, "a link in it leads elsewhere");
  assert.equal(await nothingKept(at("plain"), false, Date.now() - 1), false, "no time left: not sure");
  // all of a drive or of the home folder is nothing anyone means
  assert.equal(await looksOnly("Glob", { pattern: "**/*.ts", path: os.homedir() }, cwd), false);
  assert.equal(await bash(`find ${slashes(path.parse(root).root)} -name '*.ts'`), false);
  assert.equal(await looksOnly("Glob", { pattern: "**/*.ts", path: at("shop") }, cwd), true);

  // `git show` with a real project: the number of a file prints the file, --stat or not
  const git = (...a) => execFileSync("git", ["-C", at("real"), "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  put(at("real", "data", "keys.json"), "KEY=1");
  put(at("real", "a.ts"));
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "one");
  const [commit, blob] = [git("rev-parse", "HEAD"), git("rev-parse", "HEAD:data/keys.json")];
  const shows = (what) => bash(`git show ${what}`, at("real"));
  assert.deepEqual([await shows(`--stat ${commit}`), await shows("--stat HEAD"), await shows("HEAD:a.ts"), await shows(`--stat ${blob}`), await shows(`--stat ${commit} ${blob}`), await shows("--stat nothing"), await shows(commit), await shows("HEAD:data/keys.json")], [true, true, true, false, false, false, false, false]);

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
