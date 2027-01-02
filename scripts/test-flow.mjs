// node --experimental-strip-types scripts/test-flow.mjs : where every request is (lib/flowRules.ts)
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
const { buildFlow, findRequest, sourceOf, dedupeJobs, onePerSession } = await import("../lib/flowRules.ts");
registerHooks({ resolve: (x, c, next) => next(/^\.\.?\//.test(x) && !/\.\w+$/.test(x) ? `${x}.ts` : x, c) });
const { cameOf } = await import("../lib/cameOfRules.ts");

const now = 1_000_000_000;
const min = 60_000;
const machines = [
  { host: "RAIDER", label: "Raider18", online: true, cpu: 41 },
  { host: "LEGION", label: "IdrisLegion7", online: true },
  { host: "IDRIS2", label: "Idris-2-16gb", online: true },
  { host: "WINAI5", label: "WINAI5", online: true },
];
const tasks = [
  // the hand-off that started this: proposed, never approved
  { id: "lu-18", title: "Daedalus Enhancements v2", status: "todo", approval: "waiting", source: { kind: "levelup", label: "LevelUp hand-off" }, assignee: { kind: "machine", hostLabel: "Idris-2-16gb", tool: "claude" }, history: [{ at: now - 30 * min, what: "handed to the fleet in LevelUp" }, { at: now - 30 * min, what: "proposed to the owner: Idris-2-16gb · Claude Code" }], updatedAt: now - 30 * min, firstSeen: now - 30 * min },
  // marked done without running
  { id: "lu-17", title: "Daedalus Enhancements", status: "done", approval: "waiting", source: { kind: "levelup" }, assignee: { kind: "machine", hostLabel: "Idris-2-16gb" }, history: [{ at: now - 60 * min, what: "proposed to the owner: Idris-2-16gb · Claude Code" }, { at: now - 57 * min, what: "todo → done" }], updatedAt: now - 57 * min },
  // a Work task that ran as job w1
  { id: "t9", title: "Fix the panel refresh", status: "review", repo: "x/mc", assignee: { kind: "machine", host: "RAIDER", hostLabel: "Raider18", tool: "claude" }, job: { id: "w1" }, result: { text: "Fixed in abc123.", at: now - 5 * min, key: "claude:s9" }, updatedAt: now - 5 * min },
  // the owner's own to-do: not the fleet's
  { id: "y1", title: "Call the bank", status: "todo", assignee: { kind: "you" }, updatedAt: now },
];
const jobs = [
  { id: "w1", mode: "new", tool: "claude", host: "RAIDER", status: "done", createdAt: now - 20 * min, startedAt: now - 17 * min, finishedAt: now - 5 * min, dispatch: "Work · x/mc", resultKey: "claude:s9", from: "RAIDER" },
  { id: "r1", mode: "reply", tool: "claude", host: "RAIDER", status: "queued", createdAt: now - 3 * min, key: "claude:abc", whenFree: true, waitReason: "the session is open in the Claude app", origin: "you", from: "RAIDER" },
  { id: "r2", mode: "reply", tool: "claude", host: "RAIDER", status: "queued", createdAt: now - 1 * min, key: "claude:def", origin: "talos", from: "RAIDER" },
  { id: "run1", mode: "new", tool: "claude", host: "WINAI5", hostLabel: "WINAI5", status: "running", createdAt: now - 9 * min, startedAt: now - 8 * min, liveKey: "claude:live1", origin: "talos", dispatch: "signed in to the site", from: "RAIDER" },
  // the same job as WINAI5 holds it: further along, and the truer copy
  { id: "run1", mode: "new", tool: "claude", host: "WINAI5", hostLabel: "WINAI5", status: "running", createdAt: now - 9 * min, startedAt: now - 8 * min, liveKey: "claude:live1", origin: "talos", dispatch: "signed in to the site", from: "WINAI5", requestedByLabel: "Raider18" },
  { id: "l1", mode: "local", host: "WINAI5", status: "error", error: "not enough free memory to load the model", createdAt: now - 70 * min, startedAt: now - 69 * min, finishedAt: now - 62 * min, origin: "talos", from: "WINAI5" },
  { id: "s1", mode: "reply", host: "LEGION", status: "error", error: "Stopped from Raider18.", createdAt: now - 40 * min, startedAt: now - 39 * min, finishedAt: now - 38 * min, from: "LEGION" },
  { id: "x", mode: "thread", host: "LEGION", status: "done", createdAt: now - 2 * min, from: "LEGION" },
  { id: "old", mode: "reply", host: "LEGION", status: "done", createdAt: now - 3 * 24 * 60 * min, finishedAt: now - 3 * 24 * 60 * min, from: "LEGION" },
];
const live = [{ key: "claude:live1", host: "WINAI5", status: "waiting", step: "Waiting for you to sign in to WordPress" }];

const v = buildFlow({ jobs, tasks, live, machines, now, keepAll: true });
const lane = (label) => v.lanes.find((l) => l.label === label);

// the queue, in order, with what each waits for
const rq = lane("Raider18").queue;
assert.deepEqual(rq.map((r) => [r.jobId, r.position]), [["r1", 1], ["r2", 2]]);
assert.equal(rq[0].waitingOn, "the session is open in the Claude app");
assert.match(rq[0].steps.find((s) => s.name === "Queued").detail, /#1 in Raider18's line · waiting for the session is open/);
assert.equal(rq[0].source, "You (Daedalus)");
assert.equal(rq[1].source, "Hub / Telegram (Talos)");
assert.equal(rq[0].why, "the session lives there");

// a hand-off waiting for approval sits in Idris-2's line as held, with no number
const held = lane("Idris-2-16gb").queue.find((r) => r.workId === "lu-18");
assert.equal(held.stage, "held");
assert.equal(held.position, undefined);
assert.equal(held.source, "LevelUp hand-off");
assert.equal(held.why, "Daedalus proposed it when it arrived (Claude Code)");
assert.equal(held.steps.find((s) => s.name === "Held").state, "now");

// marked done without running: a result that says so
const never = lane("Idris-2-16gb").recent.find((r) => r.workId === "lu-17");
assert.equal(never.stage, "done");
assert.match(never.steps.find((s) => s.name === "Result").detail, /without running/);
assert.equal(never.steps.find((s) => s.name === "Running").detail, "never ran");

// a Work task and its job are ONE request, with the task's result and session
const fixed = lane("Raider18").recent.find((r) => r.jobId === "w1");
assert.equal(fixed.workId, "t9");
assert.equal(fixed.source, "Work task");
assert.equal(fixed.result.text, "Fixed in abc123.");
assert.equal(fixed.result.sessionKey, "claude:s9");
assert.match(fixed.steps.find((s) => s.name === "Queued").detail, /waited 3 min/);
assert.match(fixed.steps.find((s) => s.name === "Running").detail, /ran 12 min/);
assert.equal(v.all.filter((r) => r.workId === "t9").length, 1);

// running, and the session stopped to ask the owner
const run = lane("WINAI5").running[0];
assert.equal(run.jobId, "run1");
assert.equal(run.needsYou, true);
assert.match(run.steps.find((s) => s.name === "Running").detail, /needs you: Waiting for you to sign in/);
assert.equal(v.all.filter((r) => r.jobId === "run1").length, 1);

// failures, and a stop on purpose
const failed = lane("WINAI5").recent.find((r) => r.jobId === "l1");
assert.equal(failed.stage, "failed");
assert.equal(failed.steps.at(-1).state, "failed");
assert.match(failed.steps.at(-1).detail, /not enough free memory/);
const stopped = lane("IdrisLegion7").recent.find((r) => r.jobId === "s1");
assert.equal(stopped.stopped, true);
assert.equal(stopped.steps.at(-1).detail, "stopped");

// left out: thread reads, three-day-old jobs, the owner's own to-dos
assert.equal(v.all.some((r) => r.jobId === "x" || r.jobId === "old" || r.workId === "y1"), false);

// counts and the flow summary
assert.deepEqual(v.counts, { held: 1, queued: 2, running: 1, done: 2, failed: 2 });
assert.ok(v.summary.some((s) => s.source === "Hub / Telegram (Talos)" && s.machine === "WINAI5"));

// the Board's ids find the same request
assert.equal(findRequest(v, "job:r2").jobId, "r2");
assert.equal(findRequest(v, "work:lu-18").workId, "lu-18");
assert.equal(findRequest(v, "work:t9").jobId, "w1");
assert.equal(findRequest(v, "job:nope"), undefined);

assert.equal(sourceOf({ id: "a", mode: "new", host: "h", status: "done", createdAt: 0, dispatch: "Agent · Researcher" }), "Agent");
assert.equal(dedupeJobs(jobs).filter((j) => j.id === "run1")[0].from, "WINAI5");
// fleet upkeep is left out unless asked for
const up = [...jobs, { id: "u1", mode: "update", host: "LEGION", status: "done", createdAt: now - 10 * min, finishedAt: now - 9 * min, from: "LEGION" }];
assert.equal(buildFlow({ jobs: up, tasks, live, machines, now, keepAll: true }).all.some((r) => r.jobId === "u1"), false);
const withUp = buildFlow({ jobs: up, tasks, live, machines, now, keepAll: true, upkeep: true }).all.find((r) => r.jobId === "u1");
assert.equal(withUp.upkeep, true);
assert.equal(withUp.source, "Fleet update");
// one request on several machines: its parts side by side, each still in its own lane
const g = { group: "g-abc12", groupSize: 3, groupTitle: "Install the addon" };
const fan = [
  { id: "f1", mode: "new", tool: "claude", host: "LEGION", status: "done", createdAt: now - 6 * min, startedAt: now - 5 * min, finishedAt: now - 2 * min, reply: "Installed.", origin: "you", from: "LEGION", ...g },
  { id: "f2", mode: "new", tool: "claude", host: "IDRIS2", status: "running", createdAt: now - 6 * min, startedAt: now - 5 * min, origin: "you", from: "RAIDER", ...g },
  // the target's copy (an older version) dropped the group: the asking machine's copy supplies it
  { id: "f3", mode: "new", tool: "hermes", bot: "researcher", host: "WINAI5", status: "error", error: "Hermes is signed out", createdAt: now - 6 * min, finishedAt: now - 4 * min, origin: "you", from: "WINAI5" },
  { id: "f3", mode: "new", tool: "hermes", bot: "researcher", host: "WINAI5", status: "sent", createdAt: now - 6 * min, origin: "you", from: "RAIDER", ...g },
];
const gv = buildFlow({ jobs: fan, tasks: [], live: [], machines, now, keepAll: true });
assert.equal(gv.groups.length, 1);
const grp = gv.groups[0];
assert.equal(grp.title, "Install the addon");
assert.equal(grp.size, 3);
assert.equal(grp.members.length, 3);
assert.deepEqual(grp.counts, { held: 0, queued: 0, running: 1, done: 1, failed: 1 });
assert.equal(grp.settled, false);
assert.equal(grp.source, "Several machines at once");
assert.equal(grp.members.find((r) => r.jobId === "f3").stage, "failed"); // the target's own copy, with the group kept
assert.equal(grp.members.find((r) => r.jobId === "f3").engine, "Hermes · researcher");
assert.ok(gv.lanes.find((l) => l.label === "IdrisLegion7").recent.some((r) => r.jobId === "f1"));
assert.equal(v.groups.length, 0);
// rule 115/116: a request moved to another machine is gone from Flow on both copies; its new copy carries it
{
  const mv = dedupeJobs([
    { id: "m1", mode: "new", host: "SABINE", status: "error", movedTo: "m2", createdAt: 1, from: "RAIDER" },
    { id: "m1", mode: "new", host: "SABINE", status: "error", createdAt: 1, from: "SABINE" },
    { id: "m2", mode: "new", host: "RAIDER", status: "running", createdAt: 2, from: "RAIDER" },
  ]);
  assert.deepEqual(mv.map((j) => j.id), ["m2"]);
}
// rule 369: a session that answered all day is one line, the newest, and what else the machine finished is still there
{
  const r = (id, at, more = {}) => ({ id, title: id, source: "You", stage: "done", steps: [], at, result: { text: "x", sessionKey: "claude:a" }, ...more });
  const list = [r("a3", 30), r("b1", 25, { result: { sessionKey: "claude:b" } }), r("a2", 20), r("a-bad", 15, { stage: "failed" }), r("a1", 10), r("c1", 5, { result: {} }), r("c2", 4, { result: {} }), r("g1", 3, { group: "g" })];
  const before = JSON.stringify(list);
  assert.deepEqual(onePerSession(list).map((x) => [x.id, x.times]), [["a3", 3], ["b1", undefined], ["a-bad", undefined], ["c1", undefined], ["c2", undefined], ["g1", undefined]]);
  assert.equal(JSON.stringify(list), before, "what it is given stays as it is: the counts and the trails are made from it");
}
// rule 384: a result says what came of it, not only who it was
{
  // as the page gets it: an answer headed with its own name, with its points on lines of their own, stays readable
  const headed = buildFlow({ jobs: [{ id: "h1", mode: "new", tool: "claude", host: "RAIDER", status: "done", title: "Mend the door", createdAt: now - 9 * min, startedAt: now - 8 * min, finishedAt: now - 2 * min, from: "RAIDER", reply: "# Mend the door\n\nThe door is mended.\n\n## What changed\n- hinge: new" }], tasks: [], live: [], machines, now, keepAll: true }).lanes.find((l) => l.label === "Raider18").recent[0];
  assert.match(headed.result.text, /\n## What changed\n- hinge/);
  assert.doesNotMatch(cameOf(headed), /#|Mend the door/);
  assert.match(cameOf(headed), /^The door is mended\./);
  const done = (text, more = {}) => cameOf({ title: "Garden shop", stage: "done", result: { text }, ...more });
  assert.equal(done("The till takes cards again, and it is live. I chose this because two orders had failed on it in one morning, and nobody in the shop had seen why until the evening came. Next comes the bell."), "The till takes cards again, and it is live.", "whole sentences, as far as they fit");
  assert.equal(done("## Garden shop\n\n**Done:** the `till` takes [cards](https://shop.example/till) again."), "Done: the till takes cards again.", "no signs, and not its name once more");
  assert.equal(done("Checked the beds\n- rhubarb is in\n- the hose leaks"), "Checked the beds. rhubarb is in. the hose leaks", "lines without a stop don't run into each other");
  const long = done(`${"The roof of the barn was measured and the old tiles were counted, ".repeat(6)}and that was all.`);
  assert.ok(long.length <= 160 && long.endsWith("…") && !/\s…$/.test(long), long);
  assert.equal(done("garden shop"), "", "its name alone says nothing new");
  assert.equal(done(""), "");
  assert.equal(done("  \n "), "");
  assert.equal(cameOf({ title: "Garden shop", stage: "done" }), "");
  const bad = (error, more = {}) => cameOf({ title: "Barn", stage: "failed", result: { error, text: "half an answer" }, ...more });
  assert.equal(bad("Claude is signed out on Office PC.\nRun `claude auth login` there."), "Claude is signed out on Office PC. Run claude auth login there.", "why it failed, not what it had said before");
  assert.ok(bad(`The port was taken. ${"Another program holds it. ".repeat(20)}`).length <= 160);
  assert.equal(bad("killed by signal 15", { stopped: true }), "", "stopped on purpose: the mark says it");
  assert.equal(bad(undefined), "");
  for (const stage of ["held", "queued", "running"]) assert.equal(cameOf({ title: "Barn", stage, result: { text: "Old answer." } }), "", "not ended: nothing came of it yet");
}
console.log("flow: all passed");
