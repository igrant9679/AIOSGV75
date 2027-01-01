import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/versionRules.ts: what counts as nothing to install, what is kept of another machine's build stamp,
// and "Update when it's back on". Run: node --experimental-strip-types scripts/test-versions.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { docsOnly, cleanBuild, cleanWait, looksAfter, nextStep, WAIT_RETRY_MS, WAIT_ORPHAN_MS, liveUpdateText, stoppableStep, selfPullStep, SELF_PULL_AFTER_MS, SELF_PULL_EVERY_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "versionRules.ts")).href);

// 1. document-only changes: nothing a machine runs
assert.equal(docsOnly(["docs/Mission-Control-Changes.docx", "docs/changes/build-changes-doc.mjs"]), true);
assert.equal(docsOnly(["docs/a.md", "lib/guideContent.ts"]), false);
assert.equal(docsOnly(["AGENTS.md"]), false, "agents read AGENTS.md: it is not only a document");
assert.equal(docsOnly(["mydocs/a.md"]), false);
assert.equal(docsOnly([]), false, "no file list is not proof");
console.log("ok - only files under docs/ count as document-only");

// 2. a build stamp from another machine
const commit = "5b716ce0aa11bb22cc33dd44ee55ff6677889900";
const b = cleanBuild({ commit, short: "zzzzzzz", subject: "A <b>fix</b>\nsecond line", at: 5, branch: "main", dirty: true, dirtyFiles: ["watchdog.vbs", "../../secret", "C:\\Users\\x\\key.txt", "lib/a b.ts", 7, "x".repeat(200)], dirtyCount: 40, builtAt: 9, extra: "dropped" });
assert.equal(b.short, "5b716ce", "the short form is ours, not the sender's");
assert.equal(b.subject.includes("<"), false);
assert.equal(b.subject.includes("\n"), false);
assert.deepEqual(b.dirtyFiles, ["watchdog.vbs", "lib/a b.ts"], "paths that climb out, absolute Windows paths, non-strings and over-long names are dropped");
assert.equal(b.dirtyCount, 40);
assert.equal("extra" in b, false);
assert.equal(cleanBuild({ commit: "not-a-commit" }), undefined);
assert.equal(cleanBuild(null), undefined);
assert.equal(cleanBuild({ commit, branch: "main; rm -rf" }).branch, "");
assert.equal("dirtyFiles" in cleanBuild({ commit, dirty: true }), false, "an older machine says only that it was changed");
assert.equal(cleanBuild({ commit, dirtyFiles: ["a.ts"], dirtyCount: 0 }).dirtyCount, 1);
console.log("ok - a build stamp from another machine is cleaned");

// 3. a wait file
const w = cleanWait({ v: 1, host: "TradeStation1", label: "WIN-04", at: 1000, by: "NUCBOX", byLabel: "WIN-AI3" });
assert.deepEqual(w, { v: 1, host: "TradeStation1", label: "WIN-04", at: 1000, by: "NUCBOX", byLabel: "WIN-AI3" });
assert.equal(cleanWait({ host: "a b", at: 1, by: "x" }), null);
assert.equal(cleanWait({ host: "a", at: "1", by: "x" }), null);
assert.equal(cleanWait({ host: "a", at: 1, by: "../x" }), null);
assert.equal(cleanWait({ host: "a", at: 1, by: "x", label: "<script>" }).label, "script", "angle brackets never reach a page");
assert.equal("jobId" in cleanWait({ host: "a", at: 1, by: "x", jobId: "rm -rf", sentBy: "x" }), false);
assert.equal("jobId" in cleanWait({ host: "a", at: 1, by: "x", jobId: "sj-abc" }), false, "a job with no sender is not kept");
assert.equal(cleanWait({ host: "a", at: 1, by: "x", jobId: "sj-abc", sentBy: "x" }).jobId, "sj-abc");
console.log("ok - a wait file is cleaned");

// 4. one machine looks after a wait
const wait = { host: "WIN-04", by: "RAIDER" };
assert.equal(looksAfter(wait, "LEGION", "LEGION", true), true, "the master");
assert.equal(looksAfter(wait, "RAIDER", "LEGION", true), false, "the asker stands back while there is a master");
assert.equal(looksAfter(wait, "OTHER", "LEGION", true), false);
assert.equal(looksAfter(wait, "RAIDER", null, true), true, "no master: the asker");
assert.equal(looksAfter(wait, "OTHER", null, true), false);
assert.equal(looksAfter(wait, "RAIDER", "WIN-04", true), true, "the master is the machine being waited for: the asker");
assert.equal(looksAfter(wait, "WIN-04", "WIN-04", true), false, "a machine never sends its own wait");
assert.equal(looksAfter(wait, "RAIDER", null, false), true, "a machine on its own");
// exactly one machine among those that are on, in each case
for (const master of ["LEGION", null, "WIN-04"]) {
  const on = ["LEGION", "RAIDER", "OTHER"].filter((h) => looksAfter(wait, h, master, true));
  assert.equal(on.length, 1, `one sender when the master is ${master}`);
}
console.log("ok - exactly one machine sends");

// 5. what happens to a wait
const now = 10_000_000;
const base = { v: 1, host: "WIN-04", label: "WIN-04", at: now - 3_600_000, by: "RAIDER", byLabel: "Raider18" };
const seen = (x) => ({ online: false, upToDate: false, self: "LEGION", ...x });
assert.equal(nextStep(base, now, seen({})).do, "leave", "still off");
assert.equal(nextStep(base, now, seen({ online: true })).do, "send", "back on");
assert.equal(nextStep(base, now, seen({ online: true, upToDate: true })).do, "end", "came back already up to date");
assert.equal(nextStep(base, now, seen({ upToDate: true })).do, "end");
assert.equal(nextStep({ ...base, lastTry: now - 60_000 }, now, seen({ online: true })).do, "leave", "a refusal is not retried every minute");
assert.equal(nextStep({ ...base, lastTry: now - WAIT_RETRY_MS - 1 }, now, seen({ online: true })).do, "send");
const sent = { ...base, jobId: "sj-1", sentBy: "LEGION", lastTry: now - 120_000 };
assert.equal(nextStep(sent, now, seen({ online: true, job: { status: "sent" } })).do, "leave");
assert.equal(nextStep(sent, now, seen({ online: true, job: { status: "running" } })).do, "leave");
assert.equal(nextStep(sent, now, seen({ online: true, job: { status: "done" } })).do, "end");
const failed = nextStep(sent, now, seen({ online: true, job: { status: "error", error: "Couldn't get the new code" } }));
assert.deepEqual(failed, { do: "retry-later", why: "Couldn't get the new code" }, "a failed update keeps the wait and says why");
assert.equal(nextStep(sent, now, seen({ online: false, job: { status: "expired" } })).do, "retry-later", "it went off again before answering: keep waiting");
assert.equal(nextStep(sent, now, seen({ online: true, job: null })).do, "retry-later", "the job is gone from the store");
// sent by a machine that is no longer the one looking after waits
const others = { ...base, jobId: "sj-2", sentBy: "OLDMASTER", lastTry: now - 60_000 };
assert.equal(nextStep(others, now, seen({ online: true })).do, "leave", "give the other machine's request time");
assert.equal(nextStep({ ...others, lastTry: now - WAIT_ORPHAN_MS - 1 }, now, seen({ online: true })).do, "retry-later", "then take over");
console.log("ok - a wait is sent when the machine is back, kept when the update fails, ended when it is up to date");

{
  const now = new Date(2026, 11, 6, 19, 30, 0).getTime();
  const v = liveUpdateText({ status: "sent", via: "vault", createdAt: now - 5 * 60_000, steps: [] }, now);
  assert.match(v.text, /^Sent through the vault 5 min ago/);
  assert.equal(v.slow, undefined);
  assert.match(liveUpdateText({ status: "sent", via: "vault", createdAt: now - 25 * 60_000, steps: [] }, now).slow, /OneDrive is slow/);
  assert.equal(liveUpdateText({ status: "sent", via: "lan", createdAt: now, steps: [] }, now).text, "Sent: waiting for it to answer");
  assert.equal(liveUpdateText({ status: "running", reply: "Building 3d460cc", createdAt: now, steps: ["19:27:00 Building 3d460cc"] }, now).slow, undefined);
  assert.match(liveUpdateText({ status: "running", reply: "Building 3d460cc", createdAt: now, steps: ["19:20:00 Building 3d460cc"] }, now).slow, /building for 10 min: a busy machine/);
  assert.match(liveUpdateText({ status: "running", reply: "Building 3d460cc", createdAt: now, steps: ["18:55:00 Building 3d460cc"] }, now).slow, /35 min: longer than usual/);
  // a build that began before midnight
  const late = new Date(2026, 11, 7, 0, 5, 0).getTime();
  assert.match(liveUpdateText({ status: "running", reply: "Building x", createdAt: late, steps: ["23:55:00 Building x"] }, late).slow, /10 min/);
  assert.match(liveUpdateText({ status: "running", reply: "Waiting for 3 agent processes to finish. Nothing new starts here meanwhile.", startedAt: now - 15 * 60_000, createdAt: now, steps: [] }, now).slow, /waiting 15 min so far/);
  assert.match(liveUpdateText({ status: "running", reply: "Building 3d460cc", createdAt: now, steps: ["18:55:00 Building 3d460cc"] }, now).slow, /Stop update ends it now/);
  // Stop update: only while it builds or waits for a build from another machine
  for (const step of ["build", "take"]) assert.equal(stoppableStep(step), true, step);
  for (const step of ["starting", "pull", "install", "rollback", "restart", "finished", "took", undefined]) assert.equal(stoppableStep(step), false, String(step));
  console.log("ok - an update under way says where it is and why it's slow");
}
{
  // rule 102: the owed machine updates itself from its note
  const now = Date.UTC(2026, 11, 7, 8, 0);
  const note = { at: now - 10 * 60_000 };
  const base = { now, serving: "aaa", origin: "bbb", allowed: true, updating: false };
  assert.equal(selfPullStep(null, base).do, "leave", "no note: nothing");
  assert.equal(selfPullStep(note, base).do, "start", "Idris-2: owed one, behind, idle: it starts itself");
  assert.equal(selfPullStep(note, { ...base, serving: "bbb" }).do, "done", "already on the newest: the note is over");
  assert.equal(selfPullStep(note, { ...base, allowed: false }).do, "leave", "its own setting says no: never");
  assert.equal(selfPullStep(note, { ...base, updating: true }).do, "leave", "one under way already");
  assert.equal(selfPullStep(note, { ...base, origin: undefined }).do, "leave", "GitHub not known: don't guess");
  assert.equal(selfPullStep({ at: now - SELF_PULL_AFTER_MS + 1000 }, base).do, "leave", "the direct request gets its chance first");
  assert.equal(selfPullStep(note, { ...base, lastTry: now - SELF_PULL_EVERY_MS + 1000 }).do, "leave", "not again so soon");
  assert.equal(selfPullStep(note, { ...base, lastTry: now - SELF_PULL_EVERY_MS - 1000 }).do, "start", "tries again after 20 minutes");
  assert.match(liveUpdateText({ status: "sent", via: "vault", createdAt: now - 25 * 60_000, steps: [] }, now).slow, /updates itself once it sees it is owed one/);
  console.log("ok - a machine owed an update starts it itself");
}
console.log("all passed");

// rule 127: a build left incomplete by an update that didn't finish
{
  const { updateAtWork, buildDamaged, repairStep, cleanDamage, UPDATE_DEAD_MS, DAMAGE_REPAIR_AFTER_MS, REPAIR_RETRY_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "versionRules.ts")).href);
  const now = 1_800_000_000_000;
  const A = "a".repeat(40), B = "b".repeat(40);
  assert.equal(updateAtWork({ state: "running", at: now - 60_000 }, now), true);
  assert.equal(updateAtWork({ state: "running", at: now - UPDATE_DEAD_MS - 1 }, now), false, "a script silent for 45 minutes is dead");
  assert.equal(updateAtWork({ state: "failed", at: now }, now), false);
  assert.equal(updateAtWork(null, now), false);
  assert.equal(updateAtWork({ state: "running", at: now - 3 * 3_600_000, startedAt: now - 3 * 3_600_000 }, now, true), true, "a live script with a silent 3-hour build is at work");
  assert.equal(updateAtWork({ state: "running", at: now - 7 * 3_600_000, startedAt: now - 7 * 3_600_000 }, now, true), false, "past 6 h a reused process id doesn't count");
  assert.equal(updateAtWork({ state: "running", at: now - 1000 }, now, false), false, "a script that is gone is dead at once");
  assert.equal(buildDamaged({ serving: A, disk: null, status: { state: "running", at: now - 50 * 60_000, startedAt: now - 50 * 60_000 }, now, alive: true }), false, "Sabine-1's 50-minute build is not damage");
  assert.equal(buildDamaged({ serving: A, disk: A, status: null, now }), false, "a whole stamp on disk");
  assert.equal(buildDamaged({ serving: A, disk: B, status: null, now }), false, "a newer whole build waiting for a restart is not damage");
  assert.equal(buildDamaged({ serving: A, disk: null, status: { state: "running", at: now - 5 * 60_000 }, now }), false, "a build at work");
  assert.equal(buildDamaged({ serving: A, disk: null, status: { state: "running", at: now - 8 * 3_600_000 }, now }), true, "Sabine-1, 2026-12-09");
  assert.equal(buildDamaged({ serving: A, disk: null, status: { state: "failed", at: now }, now }), true, "build and rollback both failed");
  assert.equal(buildDamaged({ serving: undefined, disk: null, status: null, now }), false, "an unstamped server says nothing");
  const base = { now, origin: B, allowed: true, updating: false };
  assert.equal(repairStep(null, base).do, "leave");
  assert.equal(repairStep({ since: now - 60_000 }, base).do, "leave", "a hand build takes minutes");
  assert.equal(repairStep({ since: now - DAMAGE_REPAIR_AFTER_MS }, base).do, "start");
  assert.equal(repairStep({ since: 0 }, { ...base, updating: true }).do, "leave");
  assert.match(repairStep({ since: 0 }, { ...base, allowed: false }).why, /press Update/);
  assert.equal(repairStep({ since: 0 }, { ...base, origin: undefined }).do, "leave");
  assert.equal(repairStep({ since: 0, commit: B, tries: 1, lastAt: now - 60_000 }, base).do, "leave", "not again at once on the same commit");
  assert.equal(repairStep({ since: 0, commit: B, tries: 1, lastAt: now - REPAIR_RETRY_MS }, base).do, "start", "a second try six hours on");
  assert.match(repairStep({ since: 0, commit: B, tries: 2, lastAt: 0 }, base).why, /newer version/);
  assert.equal(repairStep({ since: 0, commit: A, tries: 2, lastAt: now }, base).do, "start", "a newer commit on GitHub is tried at once");
  assert.deepEqual(cleanDamage({ since: 5, note: "x<y>\n", extra: 1 }), { since: 5, note: "x y" });
  assert.equal(cleanDamage({ since: "5" }), undefined);
  assert.equal(cleanDamage(null), undefined);
  console.log("ok - rule 127: an incomplete build is told from one at work, and repaired once per commit (twice, 6 h apart)");
}
{
  const { midUpdateError } = await import(pathToFileURL(path.join(here, "..", "lib", "versionWatchRules.ts")).href);
  const chunk = "Failed to load chunk server/chunks/abc.js";
  assert.match(midUpdateError(chunk), /middle of updating/);
  assert.match(midUpdateError(chunk, false), /left incomplete/);
  assert.equal(midUpdateError("other", false), null);
  console.log("ok - rule 127: a damaged build isn't reported as an update in progress");
}
{
  const { releaseNote } = await import(pathToFileURL(path.join(here, "..", "lib", "versionRules.ts")).href);
  const noon = new Date(2026, 11, 13, 12, 0, 0).getTime();
  assert.equal(releaseNote(undefined, noon), null);
  assert.equal(releaseNote(0, noon), null);
  assert.equal(releaseNote(noon + 3 * 60 * 60_000, noon), null, "a time well in the future is not believed");
  const today = releaseNote(new Date(2026, 11, 13, 9, 5, 0).getTime(), noon);
  assert.equal(today.held, true);
  assert.match(today.text, /today at 9:05 AM\. One a day, unless you or a session on Autopilot/);
  const late = releaseNote(new Date(2026, 11, 12, 23, 50, 0).getTime(), new Date(2026, 11, 13, 0, 10, 0).getTime());
  assert.equal(late.held, false, "twenty minutes ago but yesterday: today's release is still free");
  assert.match(late.text, /yesterday at 11:50 PM/);
  assert.match(releaseNote(new Date(2026, 11, 10, 8, 0, 0).getTime(), noon).text, /3 days ago at 8:00 AM/);
  console.log("ok - rule 164: the last release, and when the next one is due");
}
{
  const { holdForUpdate, UPDATE_HOLD_MS, UPDATE_DEAD_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "versionRules.ts")).href);
  const now = 1_800_000_000_000;
  const min = 60_000;
  assert.equal(holdForUpdate(null, now), false, "no update, no hold");
  assert.equal(holdForUpdate({ state: "done", at: now - min, startedAt: now - 8 * min }, now, true), false, "a finished update holds nothing");
  assert.equal(holdForUpdate({ state: "failed", at: now - min, startedAt: now - 8 * min }, now), false, "a failed one neither");
  assert.equal(holdForUpdate({ state: "running", at: now - 20_000, startedAt: now - min }, now, true), true, "a build under way: the 08:00 briefing waits");
  assert.equal(holdForUpdate({ state: "running", at: now - 20_000, startedAt: now - min }, now), true, "the same with no process id in the report");
  assert.equal(holdForUpdate({ state: "running", at: now - 20_000, startedAt: now - min }, now, false), false, "the script is gone: nothing to wait for");
  assert.equal(holdForUpdate({ state: "running", at: now - 20_000, startedAt: now - UPDATE_HOLD_MS - 1 }, now, true), false, "a script that hangs doesn't hold the day's schedules");
  assert.equal(holdForUpdate({ state: "running", at: now - UPDATE_DEAD_MS - 1, startedAt: now - UPDATE_DEAD_MS - min }, now), false, "a report gone silent is a dead script");
  assert.ok(UPDATE_HOLD_MS >= 30 * min && UPDATE_HOLD_MS <= 60 * min);
  console.log("ok - rule 166: scheduled work waits for its machine's update, but not for a stuck one");
}

// an update request that got no answer, for a machine that updated itself since (2026-12-18, Idris-2)
{
  const { updatedAnyway } = await import(pathToFileURL(path.join(here, "..", "lib", "versionRules.ts")).href);
  const job = { status: "expired", createdAt: 1000 };
  const build = { short: "ac2e348", builtAt: 2000 };
  assert.match(updatedAnyway(job, build, 0), /Updated to ac2e348 by itself/);
  assert.equal(updatedAnyway({ ...job, status: "error" }, build, 0) !== null, true);
  assert.equal(updatedAnyway(job, build, 2), null, "still behind: the error stands");
  assert.equal(updatedAnyway(job, { ...build, builtAt: 900 }, 0), null, "built before the request: the request's error stands");
  assert.equal(updatedAnyway({ ...job, status: "done" }, build, 0), null);
  assert.equal(updatedAnyway(job, build, null), null, "unknown compare: say nothing new");
  assert.equal(updatedAnyway(null, build, 0), null);
  console.log("ok - a machine that updated itself after an unanswered request isn't shown as failed");
}
