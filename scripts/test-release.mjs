import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Tests scripts/release.mjs (rule 164) on a throwaway repository with a local bare "GitHub".
// Run: node scripts/test-release.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-release-"));
const origin = path.join(tmp, "origin.git");
const work = path.join(tmp, "work");
const sh = (cwd, cmd, ...a) => {
  const r = spawnSync(cmd, a, { cwd, encoding: "utf8", windowsHide: true });
  return { code: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
};
const git = (...a) => {
  const r = sh(work, "git", ...a);
  assert.equal(r.code, 0, `git ${a.join(" ")}: ${r.out}`);
  return r.out;
};
const release = (...a) => sh(work, process.execPath, path.join(work, "scripts", "release.mjs"), ...a);
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(work, rel)), { recursive: true });
  fs.writeFileSync(path.join(work, rel), text);
};
const originMain = () => sh(origin, "git", "rev-parse", "refs/heads/main").out;

try {
  fs.mkdirSync(work);
  assert.equal(sh(tmp, "git", "init", "-q", "--bare", "-b", "main", origin).code, 0);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  git("remote", "add", "origin", origin);
  write("scripts/release.mjs", fs.readFileSync(path.join(here, "release.mjs"), "utf8"));
  write("scripts/check-jsx-space.mjs", "process.exit(0);\n");
  write("scripts/test-one.mjs", "process.exit(process.env.MC_TEST_FAIL ? 1 : 0);\n");
  // fails the first time it runs and passes the second: a test whose waits are too short while others run
  write("scripts/test-shaky.mjs", `import fs from "node:fs";\nconst f = process.env.MC_TEST_SHAKY;\nif (f && !fs.existsSync(f)) {\n  fs.writeFileSync(f, "");\n  process.exit(1);\n}\n`);
  write("node_modules/typescript/bin/tsc", "process.exit(0);\n");
  write(".gitignore", "node_modules\n");
  write("app.txt", "one\n");
  git("add", "-A");
  git("commit", "-q", "-m", "first", "--date", "2026-01-01T10:00:00");
  // the first "release" was made long ago, so today's is free
  spawnSync("git", ["commit", "-q", "--amend", "--no-edit", "--date", "2026-01-01T10:00:00"], { cwd: work, env: { ...process.env, GIT_COMMITTER_DATE: "2026-01-01T10:00:00" } });
  git("push", "-q", "origin", "main");
  const first = originMain();

  let r = release();
  assert.equal(r.code, 1);
  assert.match(r.out, /nothing to release/);

  git("checkout", "-q", "-b", "dev");
  write("app.txt", "two\n");
  r = release();
  assert.equal(r.code, 1);
  assert.match(r.out, /aren't committed/);
  git("commit", "-q", "-am", "second");

  r = release("--go", "--skip-tests");
  assert.equal(r.code, 1);
  assert.match(r.out, /can't be used with --go/);

  r = sh(work, process.execPath, path.join(work, "scripts", "release.mjs"));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Every check passed/);
  assert.match(r.out, /Nothing was pushed/);
  assert.equal(originMain(), first, "a check pushes nothing");
  console.log("ok - a check runs every test and pushes nothing");

  const failing = spawnSync(process.execPath, [path.join(work, "scripts", "release.mjs"), "--go"], { cwd: work, encoding: "utf8", env: { ...process.env, MC_TEST_FAIL: "1" } });
  assert.equal(failing.status, 1);
  assert.match(failing.stderr, /1 check failed/);
  assert.equal(originMain(), first, "a failing test stops the release");
  assert.equal(fs.existsSync(path.join(work, "RELEASE")), false);
  console.log("ok - a failing test stops the release before anything is written");

  const shaky = spawnSync(process.execPath, [path.join(work, "scripts", "release.mjs")], { cwd: work, encoding: "utf8", env: { ...process.env, MC_TEST_SHAKY: path.join(tmp, "ran-once") } });
  assert.equal(shaky.status, 0, shaky.stdout + shaky.stderr);
  assert.match(shaky.stdout, /FAIL test-shaky\.mjs[\s\S]*Once more, by itself: test-shaky\.mjs\nok   test-shaky\.mjs\n.*its waits are too short/);
  assert.match(failing.stdout, /FAIL test-one\.mjs[\s\S]*Once more, by itself: test-one\.mjs\nFAIL test-one\.mjs/, "what fails twice has failed");
  console.log("ok - a test that fails only while others run gets one more go by itself, and the release says so");

  r = release("--go");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Released [0-9a-f]{7} to origin\/main/);
  assert.equal(originMain(), git("rev-parse", "HEAD"), "main is the released commit");
  assert.equal(sh(origin, "git", "rev-parse", "refs/heads/dev").out, git("rev-parse", "HEAD"), "the branch is pushed too");
  assert.match(fs.readFileSync(path.join(work, "RELEASE"), "utf8"), /^\d{4}-\d\d-\d\dT[\d:.]+Z [0-9a-f]{7}\n$/);
  assert.match(git("log", "-1", "--format=%s"), /^Release \d{4}-\d\d-\d\d: 1 commit$/);
  console.log("ok - a release stamps RELEASE and pushes the branch to main");

  write("app.txt", "three\n");
  git("commit", "-q", "-am", "third");
  const second = originMain();
  r = release("--go");
  assert.equal(r.code, 1);
  assert.match(r.out, /today's release already went out/);
  assert.equal(originMain(), second, "the second release of the day is refused");
  r = release("--go", "--fix");
  assert.equal(r.code, 0, r.out);
  assert.match(fs.readFileSync(path.join(work, "RELEASE"), "utf8"), / fix\n$/);
  assert.match(git("log", "-1", "--format=%s"), /\(repair\)/);
  console.log("ok - one release a day; a repair of today's needs --fix");

  // the owner asked for another one today: allowed, and said in the stamp and the commit
  write("app.txt", "three and a half\n");
  git("commit", "-q", "-am", "asked for today");
  r = release("--go", "--owner");
  assert.equal(r.code, 0, r.out);
  assert.match(fs.readFileSync(path.join(work, "RELEASE"), "utf8"), / owner\n$/);
  assert.match(git("log", "-1", "--format=%s"), /asked for by the owner/);
  console.log("ok - a second release the owner asked for needs --owner and says so");

  // a session on Autopilot puts its own steps live: an hour apart, and said in the stamp and the commit
  write("app.txt", "three and three quarters\n");
  git("commit", "-q", "-am", "a step of Autopilot");
  const before = originMain();
  r = release("--go", "--autopilot");
  assert.equal(r.code, 1);
  assert.match(r.out, /went out \d+ minutes? ago\. Autopilot leaves an hour/);
  assert.equal(originMain(), before);
  // the stamp of a release two hours ago
  const old = new Date(Date.now() - 2 * 3600_000).toISOString();
  write("RELEASE", `${old} abc1234 owner\n`);
  assert.equal(spawnSync("git", ["commit", "-q", "-am", "the release before", "--date", old], { cwd: work, env: { ...process.env, GIT_COMMITTER_DATE: old } }).status, 0);
  git("push", "-q", "origin", "HEAD:refs/heads/main");
  write("app.txt", "three and four fifths\n");
  git("commit", "-q", "-am", "the next step of Autopilot");
  r = release("--go", "--autopilot");
  assert.equal(r.code, 0, r.out);
  assert.match(fs.readFileSync(path.join(work, "RELEASE"), "utf8"), / autopilot\n$/);
  assert.match(git("log", "-1", "--format=%s"), /\(by Autopilot\)/);
  console.log("ok - Autopilot's own releases are an hour apart and say so");

  // someone else moved main: never forced over
  const other = path.join(tmp, "other");
  assert.equal(sh(tmp, "git", "clone", "-q", origin, other).code, 0);
  sh(other, "git", "config", "user.email", "test@example.invalid");
  sh(other, "git", "config", "user.name", "Test");
  fs.writeFileSync(path.join(other, "else.txt"), "x\n");
  sh(other, "git", "add", "-A");
  assert.equal(sh(other, "git", "commit", "-q", "-m", "elsewhere").code, 0);
  assert.equal(sh(other, "git", "push", "-q", "origin", "main").code, 0);
  write("app.txt", "four\n");
  git("commit", "-q", "-am", "fourth");
  const moved = originMain();
  r = release("--go", "--fix");
  assert.equal(r.code, 1);
  assert.match(r.out, /has commits this branch doesn't/);
  assert.equal(originMain(), moved);
  console.log("ok - a main that moved is never pushed over");
  console.log("6 tests passed");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
