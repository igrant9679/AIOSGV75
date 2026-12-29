import assert from "node:assert/strict";
import { FILTER_MIN, WAIT_GROUPS, waitFilters, waitGroup } from "../lib/waitGroups.ts";

// Rule 260: the Inbox's filter, by what kind of answer something wants. The kinds and labels are the Board's own
// (kindLabel in lib/*.ts). Run: node --experimental-strip-types scripts/test-wait-groups.mjs
const it = (kind, kindLabel, more = {}) => ({ kind, kindLabel, ...more });

assert.equal(waitGroup(it("session", "Answer needed")), "questions");
assert.equal(waitGroup(it("permission", "AI asks permission")), "approvals");
assert.equal(waitGroup(it("permission", "Missed approval")), "approvals");
assert.equal(waitGroup(it("approval", "Mission approval")), "approvals");
assert.equal(waitGroup(it("card", "Confirm")), "approvals");
for (const l of ["Asked of you (email)", "Email agent", "Failure notice (email)", "Important email"]) assert.equal(waitGroup(it("agent", l)), "email", l);
assert.equal(waitGroup(it("agent", "Email agent", { draft: "x" })), "drafts", "words that go out are a draft, whoever wrote them");
assert.equal(waitGroup(it("fleet", "Sign in again")), "signins");
for (const l of ["Incident: fix ready", "Incident: merge to ship", "Incident: which project?"]) assert.equal(waitGroup(it("agent", l)), "incidents", l);
assert.equal(waitGroup(it("work", "Work task")), "other");
assert.equal(waitGroup(it("fleet", "Too many sessions")), "other");

// ── when there is anything to filter
const five = Array.from({ length: FILTER_MIN - 1 }, (_, i) => it(i % 2 ? "session" : "approval", "x"));
assert.deepEqual(waitFilters(five), [], "a short list is read, not filtered");
assert.deepEqual(waitFilters(Array.from({ length: 9 }, () => it("session", "Answer needed"))), [], "one kind: nothing to choose");
{
  const list = [...five, it("fleet", "Sign in again"), it("work", "Work task")];
  const f = waitFilters(list);
  assert.equal(f.reduce((n, g) => n + g.n, 0), list.length, "every item is behind exactly one of them");
  assert.deepEqual(f.map((g) => g.id), WAIT_GROUPS.map((g) => g.id).filter((id) => f.some((g) => g.id === id)), "always in the same order");
  assert.ok(f.every((g) => g.n > 0));
}
console.log("ok wait groups");
