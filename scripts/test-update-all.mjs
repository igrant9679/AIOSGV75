import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/updateAllRules.ts (rule 217): what Update all says, one line per network, and the message when it ends.
// Run: node --experimental-strip-types scripts/test-update-all.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { updateAllSaid, networkLine, rolloutNote, quietEnd, listOf, cleanUpdView, netStands, netDone } = await import(pathToFileURL(path.join(here, "..", "lib", "updateAllRules.ts")).href);

const m = (label, behind = 0, extra = {}) => ({ label, online: true, selfUpdate: 2, acceptsReplies: "edit", updatesAllowed: true, compare: { behind, ahead: 0 }, job: { status: "done" }, ...extra });
const origin = { short: "2d80c70", releaseAt: new Date(2026, 11, 25, 20, 3).getTime() };

// 1. a press that started nothing says why
assert.equal(updateAllSaid({ origin, machines: [m("A"), m("B")] }, 0), "Nothing was started: every machine that is on already runs 2d80c70, the newest on GitHub (released 8:03 PM).");
assert.match(updateAllSaid({ origin, machines: [m("A"), m("B", 5, { online: false, waiting: { at: 1 } })] }, 0), /already runs 2d80c70.* B is off and updates when back on\./);
assert.match(updateAllSaid({ origin, machines: [m("A"), m("B", 5, { job: { status: "running" } })] }, 0), /^B is already updating\.$/);
assert.match(updateAllSaid({ origin, machines: [m("A"), m("B", 5, { compare: { behind: 5, ahead: 1 } })] }, 0), /every other machine that is on.*B can't be updated from here/);
assert.match(updateAllSaid({ origin: { ...origin, error: "timeout" }, machines: [m("A")] }, 0), /GitHub couldn't be reached just now/);
// 2. one that did says what
const ro = { state: "testing", text: "Updating A to 2d80c70 first; the other 2 follow once it is running it.", rest: [] };
assert.equal(updateAllSaid({ origin, machines: [m("A", 5), m("B", 5)] }, 1, { origin, machines: [], rollout: ro }), `Started. ${ro.text}`);
assert.equal(updateAllSaid({ origin, machines: [m("A"), m("B", 5), m("C", 5, { online: false })] }, 2), "Started: B gets 2d80c70 now; C gets it when back on.");
console.log("ok - a press says what it started, or why nothing");

// 3. one line per network
assert.deepEqual(networkLine({ origin, machines: [m("A"), m("B"), m("C", 40, { online: false })] }), { text: "All 2 machines that are on run 2d80c70 · C off", state: "ok" });
assert.deepEqual(networkLine({ origin, machines: [m("A"), m("B", 5)] }), { text: "1 of 2 behind 2d80c70", state: "behind" });
assert.equal(networkLine({ origin, machines: [m("A"), m("B", 5, { job: { status: "running" } })] }).text, "Updating to 2d80c70: 1 of 2 done, now B");
assert.equal(networkLine({ origin, machines: [m("A"), m("B", 5)], rollout: { state: "held", text: "Held: A didn't update.", rest: [] } }).state, "held");
assert.equal(networkLine({ origin, machines: [m("A", 3, { compare: { behind: 3, ahead: 0, docsOnly: true } })] }).state, "ok", "document-only changes are nothing to install");
assert.equal(networkLine({ origin, machines: [m("A"), m("B", 0, { compare: null })] }).state, "behind", "unknown isn't up to date");
console.log("ok - each network in one line");

// 4. the end is told
const r = { commit: "2d80c70447bce054", state: "done", rest: [1, 2, 3] };
assert.deepEqual(rolloutNote(r, { updated: 4, failed: [], off: ["C", "D"] }), { title: "Update finished", body: "4 machines now run 2d80c70. C and D are off and update when back on." });
assert.deepEqual(rolloutNote(r, { updated: 3, failed: ["B (couldn't be sent)"], off: [] }), { title: "Update finished, but not everywhere", body: "3 machines now run 2d80c70. Didn't update: B (couldn't be sent)." });
assert.match(rolloutNote({ ...r, state: "held", note: "A couldn't update to 2d80c70: no space." }, { updated: 0, failed: [], off: [] }).body, /^A couldn't update.*other 3 keep the version they have.*send it to the rest anyway/);
assert.match(rolloutNote({ ...r, auto: true }, { updated: 4, failed: [], off: [] }).body, /^Installed by itself\. 4 machines now run/, "rule 218");
assert.deepEqual(rolloutNote({ ...r, rest: [1] }, { updated: 1, failed: [], off: [] }), { title: "Update finished", body: "1 machine now runs 2d80c70." });
assert.match(rolloutNote(r, { updated: 3, failed: ["B"], off: [], again: true }).body, /Didn't update: B\. Daedalus asks it again in about two hours\.$/);
assert.match(rolloutNote(r, { updated: 3, failed: ["B", "C"], off: [], again: true }).body, /asks them again/);
assert.deepEqual(rolloutNote({ ...r, rest: [1] }, { updated: 0, failed: ["B"], off: [] }), { title: "The update didn't work", body: "B keeps the version it had. Fleet → Versions says why." });
assert.match(rolloutNote(r, { updated: 4, failed: [], off: [], news: " New: X. Fleet → Versions has the list." }).body, /now run \w+\. New: X\. Fleet → Versions has the list\.$/);
assert.equal(rolloutNote({ ...r, state: "rest" }, { updated: 0, failed: [], off: [] }), null);
assert.equal(listOf(["A", "B", "C"]), "A, B and C");
// rule 280: a step Autopilot put live, installed by itself: only when all went well, and nothing the owner asked for or pressed
assert.equal(quietEnd({ ...r, auto: true }, [], "autopilot"), true);
for (const [x, failed, by] of [[{ ...r, auto: true }, ["B"], "autopilot"], [{ ...r, auto: true, state: "held" }, [], "autopilot"], [r, [], "autopilot"], [{ ...r, auto: true }, [], "owner"], [{ ...r, auto: true }, [], "fix"], [{ ...r, auto: true }, [], null]]) assert.equal(quietEnd(x, failed, by), false);
console.log("ok - finished, not everywhere, or stuck");

// 4. rule 237: one message for every network
{
  const row = (label, short, extra = {}) => ({ label, online: true, build: { short }, job: { status: "done" }, ...extra });
  const net = (machines, extra = {}) => cleanUpdView({ machines, auto: { on: true }, rollout: { state: "done", text: "x" }, ...extra });
  const done = net([row("P", "2d80c70"), row("Q", "2d80c70"), row("R", "90de2e5", { online: false })]);
  assert.equal(netStands(done, "2d80c70"), "same");
  assert.equal(netStands(done, "aaaaaaa"), "updating", "it installs releases by itself, so it is coming");
  assert.equal(netStands(net([row("P", "2d80c70"), row("Q", "90de2e5", { job: { status: "running" } })], { auto: { on: false } }), "2d80c70"), "updating");
  assert.equal(netStands(net([row("P", "90de2e5")], { auto: { on: false } }), "2d80c70"), "other", "it waits for its own press");
  assert.equal(netStands(net([row("P", "90de2e5")], { rollout: { state: "held" } }), "2d80c70"), "other", "stuck is a message of its own");
  assert.equal(netStands(null, "2d80c70"), "updating", "no answer just now");
  assert.equal(netStands(net([row("P", "2d80c70", { online: false })], { auto: { on: false } }), "2d80c70"), "other");
  assert.deepEqual(rolloutNote({ ...r, auto: true }, { updated: 6, failed: [], off: ["C"], nets: [netDone("acme", "Acme", done)], news: " New: X." }), { title: "Update finished", body: "Installed by itself. 6 machines now run 2d80c70, and 2 at Acme. C and R are off and update when back on. New: X." });
  // what another network answers is data
  assert.equal(cleanUpdView({ machines: "x" }), null);
  assert.equal(cleanUpdView(null), null);
  const odd = cleanUpdView({ machines: [null, { label: "A\nB" + "z".repeat(99), online: "yes", build: "x" }, 5], rollout: 7 });
  assert.deepEqual([odd.machines.length, odd.machines[0].label.length, odd.machines[0].online, odd.rollout], [1, 60, false, null]);
}
console.log("ok - one message for every network");
