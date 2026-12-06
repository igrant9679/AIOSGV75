import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/versionRules.ts: what counts as nothing to install, what is kept of another machine's build stamp,
// and "Update when it's back on". Run: node --experimental-strip-types scripts/test-versions.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { docsOnly, cleanBuild, cleanWait, looksAfter, nextStep, WAIT_RETRY_MS, WAIT_ORPHAN_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "versionRules.ts")).href);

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
console.log("all passed");
