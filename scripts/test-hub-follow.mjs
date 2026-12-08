// node --experimental-strip-types scripts/test-hub-follow.mjs
import assert from "node:assert/strict";
import { MAX_TRIES, MOVE_GRACE_MS, STALL_MS, pickNext, stallStep, stallWhy, stuckForOwner, cleanStuck } from "../lib/hubFollowRules.ts";

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
};
const now = 10 * STALL_MS;
const old = now - STALL_MS - 1;

t("only a request that hasn't started, and only after the wait", () => {
  assert.equal(stallStep({ status: "running", createdAt: 0 }, now, { auto: true, tried: 1, told: false }), "wait");
  assert.equal(stallStep({ status: "done", createdAt: 0 }, now, { auto: true, tried: 1, told: false }), "wait");
  assert.equal(stallStep({ status: "sent", createdAt: now - 1000 }, now, { auto: true, tried: 1, told: false }), "wait");
  assert.equal(stallStep({ status: "sent" }, now, { auto: true, tried: 1, told: false }), "wait");
});

t("Auto moves it on, up to the limit; a chosen machine is told about once", () => {
  assert.equal(stallStep({ status: "sent", createdAt: old }, now, { auto: true, tried: 1, told: false }), "move");
  assert.equal(stallStep({ status: "queued", createdAt: old }, now, { auto: true, tried: MAX_TRIES - 1, told: false }), "move");
  assert.equal(stallStep({ status: "queued", createdAt: old }, now, { auto: true, tried: MAX_TRIES, told: false }), "tell");
  assert.equal(stallStep({ status: "queued", createdAt: old }, now, { auto: false, tried: 1, told: false }), "tell");
  assert.equal(stallStep({ status: "queued", createdAt: old }, now, { auto: false, tried: 1, told: true }), "wait");
});

t("why, in words", () => {
  assert.equal(stallWhy("Idris-2", { status: "sent", via: "vault" }, 4), "Idris-2 hasn't started it in 4 min: it hasn't picked it up from the vault (it may be off, or OneDrive slow).");
  assert.match(stallWhy("Idris-2", { status: "queued" }, 5), /accepted it but hasn't started/);
  assert.equal(stallWhy("Legion7", { status: "queued", waitReason: "Waiting for the update to finish." }, 6), "Legion7 hasn't started it in 6 min: Waiting for the update to finish.");
});

t("the next machine: best-ranked, able to take it, not tried", () => {
  const c = [
    { host: "Idris-2-16gb", ok: true },
    { host: "Sabine-1", ok: false },
    { host: "IdrisLegion7", ok: true },
  ];
  assert.equal(pickNext(c, ["idris-2-16gb"]).host, "IdrisLegion7");
  assert.equal(pickNext(c, []).host, "Idris-2-16gb");
  assert.equal(pickNext(c, ["Idris-2-16gb", "IdrisLegion7"]), undefined);
});

t("rule 116: a request nothing will start is the owner's", () => {
  const base = { mode: "new", status: "sent", createdAt: old, host: "A" };
  assert.equal(stuckForOwner(base, now), true, "a chosen machine, past the wait");
  assert.equal(stuckForOwner({ ...base, createdAt: now - 1000 }, now), false, "inside the wait");
  assert.equal(stuckForOwner({ ...base, status: "running" }, now), false);
  assert.equal(stuckForOwner({ ...base, mode: "update" }, now), false);
  assert.equal(stuckForOwner({ ...base, whenFree: true, mode: "reply" }, now), false, "a when-free reply waits on purpose");
  assert.equal(stuckForOwner({ ...base, requestedBy: "B" }, now), false, "a copy someone else sent");
  assert.equal(stuckForOwner({ ...base, movedTo: "x" }, now), false, "its copy stands for it");
  assert.equal(stuckForOwner({ ...base, mode: "reply", status: "queued" }, now), true);
  // Auto with tries left: the mover gets a grace first; out of tries: the owner's at once
  assert.equal(stuckForOwner({ ...base, autoMove: { tried: ["A"] } }, now), false);
  assert.equal(stuckForOwner({ ...base, autoMove: { tried: ["A"] }, createdAt: now - STALL_MS - MOVE_GRACE_MS - 1 }, now), true, "the mover found nowhere to send it");
  assert.equal(stuckForOwner({ ...base, autoMove: { tried: ["A", "B", "C"] } }, now), true);
});

t("rule 117: another machine's list is trusted for showing only", () => {
  const raw = [
    { id: "sj-mxf5v5qt-0dv1k", from: "SOMEONE-ELSE", fromLabel: "Raider18", hostLabel: "Idris-2", mode: "new", title: "  Summarise\n the   week ", why: "x", createdAt: 5 },
    { id: "../etc", mode: "new" },
    { id: "sj-abc-1", mode: "update" },
    { id: "sj-abc-2", mode: "reply", title: "y".repeat(500) },
    null,
  ];
  const out = cleanStuck(raw, "WIN-C2ANEVBHN6Q");
  assert.equal(out.length, 2);
  assert.equal(out[0].from, "WIN-C2ANEVBHN6Q", "the machine that answered, never what it claims");
  assert.equal(out[0].title, "Summarise the week");
  assert.equal(out[1].title.length, 140);
  assert.deepEqual(cleanStuck("nope", "A"), []);
  assert.equal(cleanStuck(Array.from({ length: 50 }, (_, i) => ({ id: `sj-x-${i}`, mode: "new" })), "A").length, 20);
});

console.log(`${n} tests passed`);
