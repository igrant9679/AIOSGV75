// Rule 311, on a real disk: links that lead to keys, short and second names, what a search comes past.
// Run: node --experimental-strip-types scripts/test-only-reads-disk.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({ resolve: (s, c, next) => next(/^\.\/onlyReadsRules$/.test(s) ? `${s}.ts` : s, c) });
const here = path.dirname(fileURLToPath(import.meta.url));
const { looksOnly, nothingKept } = await import(pathToFileURL(path.join(here, "..", "lib", "onlyReads.ts")).href);

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mc-reads-")));
const at = (...p) => path.join(root, ...p);
const put = (p, text = "x") => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, text));
const slashes = (p) => p.replace(/\\/g, "/");
try {
  put(at("shop", "src", "a.ts"));
  put(at("shop", ".env"), "KEY=1");
  put(at("other", ".git", "config"), "url = https://someone:key@example.com/x.git");
  put(at("other", "a.ts"));
  put(at("keys", ".ssh", "config.txt"));
  put(at("far", "deep", "inside", "b.txt"));
  put(at("far", "deep", "inside", "sub", "c.txt"));
  put(at("far", "deep", "a.txt"));
  put(at("shop", "a.txt"));
  fs.symlinkSync(at("keys", ".ssh"), at("shop", "notes"), "junction");
  fs.symlinkSync(at("far", "deep", "inside"), at("shop", "way"), "junction");

  const cwd = at("shop");
  const bash = (command, from = cwd) => looksOnly("Bash", { command }, from);
  assert.equal(await bash("cd ../other && ls -a"), true);
  assert.equal(await bash("npm test"), false);
  assert.equal(await bash("git status"), false);
  for (const input of [null, undefined, "x"]) assert.equal(await looksOnly("Bash", input, cwd), false);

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

  // a "cd" the shell may not manage ("File name too long"): what comes after is then done here
  put(at("bare", "a.txt"));
  put(at("bare", "only.txt"));
  put(at("bare", "sub", "b.txt"));
  put(at("trap", "a.txt"));
  put(at("trap", ".env"), "KEY=1");
  for (const [command, from, ok] of [
    ["cd ../bare && grep -rn = .", "trap", true],
    ["cd ../bare; grep -rn = .", "trap", false],
    ["cd ../bare\ngrep -rn = .", "trap", false],
    ["cd ../bare && ls; grep -rn = .", "trap", false],
    ["cd ../bare && grep -rn = . || ls", "trap", false],
    ["cd sub; cd ../../trap; grep -rn = .", "bare", false],
    ["cd ../trap; cd ../bare; cat a.txt only.txt", "trap", true],
    ["cd ../bare; cat only.txt; ls sub", "trap", true],
    ["cd ../bare; cat not-there.txt", "trap", false],
    ["cd sub; cd ../sub && cat b.txt", "bare", true],
    [`cd "${slashes(at("trap"))}"; cat a.txt`, "trap", true],
  ]) assert.equal(await bash(command, at(from)), ok, `${command} (from ${from})`);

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
  for (const c of ["cd way && cd .. && ls", "cd way && cd sub && cd ../.. && cat a.txt", "cd way && cd ./.. && cat a.txt", "cd way && cd sub && cat ./../../a.txt"]) assert.equal(await bash(c), false, c);
  assert.equal(await bash("cd way && cd sub && cat c.txt"), true);
  assert.equal(await bash(`cd way && cd "${slashes(at("shop"))}" && cat src/../a.txt`), false);
  assert.equal(await bash(`cd way && cd "${slashes(at("shop", "src"))}" && cat ../a.txt`), true, "a whole path starts anew");
  // a second name for the same file: the first one may say that it holds keys
  put(at("shop", "one.txt"));
  fs.linkSync(at("shop", "one.txt"), at("shop", "two.txt"));
  assert.equal(await bash("cat two.txt"), false);

  // the lines of every file in a folder: after a look at what lies there
  put(at("plain", "a.txt"), "x=1");
  put(at("plain", "deep", "b.txt"), "x=2");
  put(at("kept", "deep", ".env"), "KEY=1");
  put(at("kept", "list.ts"));
  put(at("own", "prices.json"), "{}");
  put(at("named", "list.ts"));
  put(at("named", "passwords.markdown"));
  put(at("built", "dist", "secrets.js"));
  put(at("built", "node_modules", "x", "secrets.js"));
  put(at("built", "a.js"));
  const all = (path, x = {}) => looksOnly("Grep", { pattern: "=", path, output_mode: "content", ...x }, cwd);
  const which = { output_mode: "files_with_matches" };
  assert.deepEqual([await all("../plain"), await all("../plain/a.txt"), await all("../kept"), await all("../kept", { glob: "*.ts" }), await all("../other"), await all("../own")], [true, true, false, false, false, false]);
  // "which files have it?" asked often enough tells what stands in one
  assert.deepEqual([await all("../plain", which), await all("../own", which), await all("../kept", which), await all("../other", which), await all("../plain/a.txt", which), await all("../kept/deep/.env", which)], [true, true, false, false, true, false]);
  for (const [command, ok] of [
    ["grep -rn = ../plain", true], ["grep -rn = ../kept", false], ["cd ../kept && grep -rn =", false], ["grep -rl = ../kept", false], ["grep -rl = ../own", true], ["grep -rn --include='*.ts' = ../kept", false], ["rg = ../kept", false], ["rg -t md = ../named", false], ["grep -rn --include='*.ts' = ../own ../plain", true],
    ["grep -rn --include='*.js' = ../built", false], ["diff ../plain ../kept", false], ["diff ../plain/a.txt src/a.ts", true], ["diff -q ../plain ../kept", false], ["diff -q ../plain ../plain", true], ["diff -q ../plain/a.txt ../kept/deep/.env", false], ["cat ../plain", false], ["ls -R ../plain", true], ["ls ../kept", true],
  ]) assert.equal(await bash(command), ok, command);
  fs.rmSync(at("built", "dist"), { recursive: true });
  assert.equal(await bash("grep -rn --include='*.js' = ../built"), true, "packages are no secrets by their names");
  assert.equal(await all(at("shop")), false, "a link in it leads elsewhere");
  assert.equal(await nothingKept(at("plain"), "all", Date.now() - 1), false, "no time left: not sure");
  // all of a drive or of the home folder is nothing anyone means
  assert.equal(await looksOnly("Glob", { pattern: "**/*.ts", path: os.homedir() }, cwd), false);
  assert.equal(await bash(`find ${slashes(path.parse(root).root)} -name '*.ts'`), false);
  assert.equal(await looksOnly("Glob", { pattern: "**/*.ts", path: at("shop") }, cwd), true);

  // a folder with no end to it: a no, and the server goes on meanwhile
  const many = at("many");
  fs.mkdirSync(many);
  for (let i = 0; i < 21_000; i++) fs.closeSync(fs.openSync(path.join(many, `${i}.txt`), "w"));
  let [last, longest] = [performance.now(), 0];
  const beat = setInterval(() => ((longest = Math.max(longest, performance.now() - last)), (last = performance.now())), 5);
  assert.equal(await nothingKept(many, "all", Date.now() + 60_000), false);
  clearInterval(beat);
  assert.ok(longest < 400, `the server stood still for ${longest} ms`);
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
