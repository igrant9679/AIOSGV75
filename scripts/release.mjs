#!/usr/bin/env node
// Rule 164: the one way a change reaches `main`, which is what every machine and the web front run.
//
//   node scripts/release.mjs          check only: says whether a release may go out, and runs every test
//   node scripts/release.mjs --go     the same, then stamps RELEASE, commits it and pushes HEAD to origin/main
//   --fix                             a repair of today's release
//   --owner                           the owner asked, in their own words, for another release today (said in the commit)
//   --autopilot                       a finished step, put live by a session the owner told to put each step live (rule 276,
//                                     "Live too"); at least an hour after the release before it. It rings no phone (rule 280)
//   --skip-tests                      never with --go
//
// It refuses when: the working tree has changes, origin/main is not an ancestor of HEAD (never a
// force push), a release already went out today (without --fix, --owner or --autopilot), or any check fails.
// It updates no machine: Fleet -> Versions -> Update all does that, the biggest machine first (rule 128).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const GO = args.has("--go");
const FIX = args.has("--fix");
const OWNER = args.has("--owner") && !FIX;
const PILOT = args.has("--autopilot") && !FIX && !OWNER;
/** every release restarts Daedalus on every machine: small steps go out together */
const PILOT_GAP_MS = 60 * 60_000;
const SKIP = args.has("--skip-tests");
const TARGET = "main";
const STAMP = "RELEASE";
/** Files a machine keeps changed on purpose: they never stop a release and are never committed by it. */
const IGNORED = new Set([".claude/launch.json"]);

const git = (...a) => {
  const r = spawnSync("git", a, { cwd: root, encoding: "utf8", windowsHide: true });
  return { code: r.status ?? -1, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
};
const stop = (msg) => {
  console.error(`\nNOT RELEASED: ${msg}`);
  process.exit(1);
};
const dayOf = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** When the last release went out: the RELEASE stamp on origin/main, else its newest commit outside docs/. */
export function lastRelease() {
  const stamp = git("log", "-1", "--format=%ct", `origin/${TARGET}`, "--", STAMP);
  if (stamp.code === 0 && /^\d+$/.test(stamp.out)) return Number(stamp.out) * 1000;
  const code = git("log", "-1", "--format=%ct", `origin/${TARGET}`, "--", ".", ":(exclude)docs");
  return code.code === 0 && /^\d+$/.test(code.out) ? Number(code.out) * 1000 : 0;
}

/** How many checks run side by side: each is a small program of its own, and one after the other they took minutes. */
const AT_ONCE = 5;

/** One check. Never throws: a check that can't be started, or takes over ten minutes, has failed. */
const runCheck = ({ name, file, extra = [] }) =>
  new Promise((done) => {
    let said = "";
    let ended = false;
    const p = spawn(process.execPath, [file, ...extra], { cwd: root, windowsHide: true, timeout: 10 * 60_000 });
    for (const s of [p.stdout, p.stderr]) s.setEncoding("utf8").on("data", (x) => (said = (said + x).slice(-20_000)));
    const end = (ok) => {
      if (ended) return;
      ended = true;
      console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
      done(ok ? "" : `${name}\n${said.trim().split(/\r?\n/).slice(-12).join("\n")}`);
    };
    p.on("error", (e) => {
      said += `\n${e.message}`;
      end(false);
    });
    p.on("close", (code) => end(code === 0)); // null = stopped, by the time limit or from outside
  });

/** So many at most get a second go: when more fail, it isn't the busy PC. */
const AGAIN_MOST = 3;

/**
 * Every check, a few at a time; what failed, in the order of the list. A test that failed while others ran gets one more go
 * by itself (rule 345): a wait that was too short on a busy PC would stop a good release at night, with nobody there.
 */
async function checks() {
  // a build of a later branch leaves its pages' types here, and the type check reads them: on 1 January 2027 a release stopped over a page it didn't have
  for (const d of [".next/types", ".next/dev/types"]) fs.rmSync(path.join(root, d), { recursive: true, force: true });
  const list = [
    { name: "types (tsc --noEmit)", file: path.join(root, "node_modules", "typescript", "bin", "tsc"), extra: ["--noEmit"] },
    { name: "check-jsx-space", file: path.join(root, "scripts", "check-jsx-space.mjs") },
    ...fs
      .readdirSync(path.join(root, "scripts"))
      .filter((n) => /^test-[\w-]+\.mjs$/.test(n))
      .sort()
      .map((n) => ({ name: n, file: path.join(root, "scripts", n), again: true })),
  ];
  const failed = [];
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < list.length; i = next++) failed[i] = await runCheck(list[i]);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  const twice = list.flatMap((c, i) => (failed[i] && c.again ? [i] : []));
  if (twice.length <= AGAIN_MOST)
    for (const i of twice) {
      console.log(`Once more, by itself: ${list[i].name}`);
      failed[i] = await runCheck(list[i]);
      if (!failed[i]) console.log(`     It failed only while other checks ran: its waits are too short, put that right.`);
    }
  return failed.filter(Boolean);
}

async function main() {
  if (GO && SKIP) stop("--skip-tests can't be used with --go.");
  const branch = git("branch", "--show-current").out;
  const fetched = git("fetch", "--quiet", "origin", TARGET);
  if (fetched.code !== 0) stop(`couldn't reach GitHub (git fetch): ${fetched.err.split(/\r?\n/).pop()}`);

  const dirty = git("status", "--porcelain").out.split(/\r?\n/).filter((l) => l && !IGNORED.has(l.slice(3).trim().replace(/\\/g, "/")));
  if (dirty.length) stop(`there are changes that aren't committed:\n${dirty.slice(0, 10).join("\n")}`);
  if (git("merge-base", "--is-ancestor", `origin/${TARGET}`, "HEAD").code !== 0) stop(`origin/${TARGET} has commits this branch doesn't. Bring them in first (git merge origin/${TARGET}); nothing is ever force-pushed.`);
  const ahead = Number(git("rev-list", "--count", `origin/${TARGET}..HEAD`).out) || 0;
  if (!ahead) stop(`nothing to release: HEAD is what origin/${TARGET} already has.`);

  const last = lastRelease();
  const now = Date.now();
  if (last && PILOT && now - last < PILOT_GAP_MS) stop(`the last release went out ${Math.max(1, Math.round((now - last) / 60_000))} minutes ago. Autopilot leaves an hour between two: go on with the next step, and release them together.`);
  if (last && dayOf(last) === dayOf(now) && !FIX && !OWNER && !PILOT) {
    stop(`today's release already went out at ${new Date(last).toTimeString().slice(0, 5)}. The next one goes tomorrow.\nA repair of today's release is one exception: add --fix, and say what it repairs in the commit.\nThe other is the owner asking for it today in their own words: --owner.`);
  }
  console.log(`Branch ${branch || "(detached)"}: ${ahead} commit${ahead === 1 ? "" : "s"} to release. Last release: ${last ? new Date(last).toString().slice(0, 21) : "unknown"}.${FIX ? " (--fix: a repair of today's release)" : OWNER ? " (--owner: the owner asked for another release today)" : PILOT ? " (--autopilot: a finished step of a session the owner let go live)" : ""}\n`);

  if (!SKIP) {
    const failed = await checks();
    if (failed.length) stop(`${failed.length} check${failed.length === 1 ? "" : "s"} failed:\n\n${failed.join("\n\n")}`);
    console.log("\nEvery check passed.");
  }
  if (!GO) {
    console.log("Nothing was pushed. To release: node scripts/release.mjs --go");
    return;
  }

  fs.writeFileSync(path.join(root, STAMP), `${new Date(now).toISOString()} ${git("rev-parse", "--short", "HEAD").out}${FIX ? " fix" : OWNER ? " owner" : PILOT ? " autopilot" : ""}\n`);
  if (git("add", STAMP).code !== 0) stop("couldn't stage the RELEASE stamp.");
  const trailer = (process.env.RELEASE_TRAILER ?? "").trim();
  const msgFile = path.join(root, ".git-release-msg.tmp");
  fs.writeFileSync(msgFile, `Release ${dayOf(now)}${FIX ? " (repair)" : OWNER ? " (asked for by the owner)" : PILOT ? " (by Autopilot)" : ""}: ${ahead} commit${ahead === 1 ? "" : "s"}\n${trailer ? `\n${trailer}\n` : ""}`);
  const gitDirMsg = git("commit", "-q", "-F", msgFile);
  fs.rmSync(msgFile, { force: true });
  if (gitDirMsg.code !== 0) stop(`couldn't commit the RELEASE stamp: ${gitDirMsg.err || gitDirMsg.out}`);
  const refs = [`HEAD:refs/heads/${TARGET}`];
  if (branch && branch !== TARGET) refs.push(`HEAD:refs/heads/${branch}`);
  const pushed = git("push", "origin", ...refs);
  if (pushed.code !== 0) stop(`the push was refused (the stamp is committed locally; fix the cause and run git push origin ${refs.join(" ")}):\n${pushed.err}`);
  console.log(`\nReleased ${git("rev-parse", "--short", "HEAD").out} to origin/${TARGET}.`);
  console.log("Next: Fleet -> Versions -> Update all. It goes to the biggest machine first and to the rest once that one runs it (rule 128).");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
