// node --experimental-strip-types scripts/test-work-find.mjs : finding Work tasks by title (lib/workFindRules.ts)
import assert from "node:assert/strict";
const { findTasks, findWords } = await import("../lib/workFindRules.ts");

// the hand-off that started this (2026-12-03): marked done 3 minutes after it arrived, never run
const daedalus = {
  id: "lu-17",
  title: "Daedalus Enhancements",
  status: "done",
  approval: "waiting",
  repo: "igrant9679/MeYouSocial",
  area: "MeYouSocial",
  notes: "Give me a plan for all of these before starting work.",
  source: { kind: "levelup", label: "LevelUp hand-off · MeYouSocial" },
  assignee: { kind: "machine", hostLabel: "Idris-2-16gb", tool: "claude" },
  updatedAt: 2,
  history: [
    { at: 1, what: "handed to the fleet in LevelUp" },
    { at: 1, what: "proposed to the owner: Idris-2-16gb · Claude Code" },
    { at: 2, what: "todo → done" },
  ],
};
const other = { id: "t1", title: "Add weekly digest email functionality (future enhancement)", status: "dismissed", repo: "x/rapid", updatedAt: 9 };
const ran = { id: "t2", title: "Fix the Daedalus panel refresh", status: "review", job: { id: "j" }, result: { text: "Fixed in abc123.", at: 3, key: "claude:k1" }, updatedAt: 3 };
const all = [other, ran, daedalus];

assert.deepEqual(findWords("Where can I see the last tasks output? The one that titled Daedalus Enhancements?"), ["tasks", "daedalus", "enhancements"].filter((w) => w !== "tasks"));
const hits = findTasks(all, "Where can I see the last tasks output? The one that titled Daedalus Enhancements?");
assert.equal(hits[0].id, "lu-17");
assert.equal(hits[0].ran, false);
assert.match(hits[0].where, /never ran.*by hand/);
assert.match(hits[0].where, /LevelUp/);
assert.equal(hits[0].assignedTo, "Idris-2-16gb · claude");
assert.equal(hits.some((h) => h.id === "t1"), false); // "enhancement" alone is not "Daedalus Enhancements"

const r = findTasks(all, "daedalus panel refresh")[0];
assert.equal(r.id, "t2");
assert.equal(r.result, "Fixed in abc123.");
assert.match(r.where, /Work page/);
assert.match(r.where, /\(\/session\?key=claude:k1\)/);

assert.deepEqual(findTasks(all, "nothing like this"), []);
assert.deepEqual(findTasks(all, "the"), []);
console.log("work find: all passed");
