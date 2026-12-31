import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Rule 30: every update of a machine begins with the installer's "repair only" part, which brings in GitHub's commits. Runs the
// REAL installer that way (install.ps1 on Windows, install.sh elsewhere) on throwaway copies of a made-up project:
//   a new commit arrives while something else keeps fetching in the same folder (what ended Raider18's update, 2026-12-31);
//   a hand-copied file in the way is moved aside; a commit of one's own and an unreachable GitHub are said, never "up to date".
// Run: node scripts/test-installer-code.mjs
const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(repo, f), "utf8");

// nothing may bring in commits with `git pull`: it reads .git/FETCH_HEAD, which every other fetch in the folder writes too
const files = ["install.ps1", "install.sh", ...["scripts", "lib"].flatMap((d) => fs.readdirSync(path.join(repo, d)).filter((f) => /\.(ts|mjs|ps1|sh)$/.test(f) && !f.startsWith("test-")).map((f) => `${d}/${f}`))];
for (const f of files) {
  const bad = read(f).split(/\r?\n/).filter((l) => /\[\s*"pull"|@\(\s*["']pull["']|^[^#]*(?:\$\(|&&|;|^)\s*git pull\b/.test(l) && !/^\s*(\/\/|\*|#|- \*\*|\*\*)/.test(l));
  assert.deepEqual(bad, [], `${f} brings in commits with git pull: fetch, then merge --ff-only the named branch`);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-installer-"));
const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const hub = path.join(tmp, "hub.git");
const work = path.join(tmp, "work");
git(tmp, "init", "-q", "--bare", "-b", "main", hub);
git(tmp, "clone", "-q", hub, work);
const commit = (name, text) => {
  fs.writeFileSync(path.join(work, name), text);
  git(work, "add", name);
  git(work, "commit", "-q", "-m", `${name} ${text}`);
  git(work, "push", "-q", "origin", "HEAD:main");
  return git(work, "rev-parse", "HEAD");
};
commit("a.txt", "1");
const clone = (name) => (git(tmp, "clone", "-q", hub, path.join(tmp, name)), path.join(tmp, name));
const [raced, blocked, own, cut] = ["raced", "blocked", "own", "cut"].map(clone);
commit("a.txt", "2");
const newest = commit("b.txt", "from GitHub");

// "--sh": the Mac installer where there is no Mac (Git Bash on Windows, Linux), with a stand-in that says it is one
const win = process.platform === "win32" && !process.argv.includes("--sh");
const slashes = (p) => p.replace(/\\/g, "/");
const temp = path.join(tmp, "temp");
fs.mkdirSync(temp);
const bin = path.join(tmp, "bin");
fs.mkdirSync(bin);
if (!win && process.platform !== "darwin") fs.writeFileSync(path.join(bin, "uname"), "#!/bin/sh\necho Darwin\n", { mode: 0o755 });
const install = (dir) =>
  new Promise((done) => {
    const [program, args] = win
      ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(repo, "install.ps1"), "-RepairOnly", "-Yes", "-RepoDir", dir]]
      : ["bash", [slashes(path.join(repo, "install.sh")), "--repair-only", "--yes", "--repo-dir", slashes(dir)]];
    const child = spawn(program, args, { cwd: tmp, windowsHide: true, env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, TEMP: temp, TMP: temp, TMPDIR: slashes(temp) } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => done({ code, out }));
  });

// something else that fetches in the same folder all the while
let racing = true;
const others = (async () => {
  let n = 0;
  while (racing) {
    await new Promise((r) => spawn("git", ["fetch", "--quiet", "origin", "main"], { cwd: raced, stdio: "ignore", windowsHide: true }).on("close", r));
    n++;
  }
  return n;
})();
fs.writeFileSync(path.join(blocked, "b.txt"), "copied by hand");
fs.writeFileSync(path.join(own, "c.txt"), "mine");
git(own, "add", "c.txt");
git(own, "commit", "-q", "-m", "a commit of one's own");
const mine = git(own, "rev-parse", "HEAD");
git(cut, "remote", "set-url", "origin", path.join(tmp, "nowhere.git"));
const before = git(cut, "rev-parse", "HEAD");

const [r1, r2, r3, r4] = await Promise.all([install(raced), install(blocked), install(own), install(cut)]);
racing = false;
assert.ok((await others) > 0);

assert.equal(r1.code, 0, r1.out);
assert.equal(git(raced, "rev-parse", "HEAD"), newest);
assert.match(r1.out, /code is up to date/);

assert.equal(r2.code, 0, r2.out);
assert.equal(git(blocked, "rev-parse", "HEAD"), newest);
assert.equal(fs.readFileSync(path.join(blocked, "b.txt"), "utf8"), "from GitHub");
const kept = fs.readdirSync(tmp).find((f) => f.startsWith("mc-untracked-backup-"));
assert.equal(fs.readFileSync(path.join(tmp, kept, "b.txt"), "utf8"), "copied by hand", "the file in the way is kept beside the folder");

assert.notEqual(r3.code, 0, "a copy with a commit of its own is not brought up to date");
assert.equal(git(own, "rev-parse", "HEAD"), mine, "and nothing of it is touched");
assert.match(r3.out, /couldn't be put in place/);

assert.notEqual(r4.code, 0, "GitHub that can't be reached is never \"up to date\"");
assert.equal(git(cut, "rev-parse", "HEAD"), before);
assert.match(r4.out, /couldn't get the newest code from GitHub/);
assert.doesNotMatch(r4.out, /code is up to date/);

for (let i = 0; i < 20; i++) {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 300));
  }
}
console.log("installer brings in the newest code: 6 checks passed");
