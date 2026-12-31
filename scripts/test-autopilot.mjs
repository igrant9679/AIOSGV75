import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
// Rule 155: Autopilot's decisions. Run: node scripts/test-autopilot.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const A = await import(pathToFileURL(path.join(here, "..", "lib", "autopilotRules.ts")).href);
let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`ok ${n} - ${name}`); };
const now = 10_000_000;
const base = { goal: "Add CSV export to the reports page", turns: 3, maxTurns: 30, maxHours: 4, startedAt: now - 3_600_000, checkFails: 0, errors: 0 };
const noChecks = { expected: false, running: false, failed: [] };
const done = (reply, ago = 60_000) => ({ status: "done", reply, finishedAt: now - ago });

t("first turn sends the goal with the rules", () => {
  const d = A.decide({ ...base, turns: 0 }, null, noChecks, now);
  assert.equal(d.action, "nudge");
  assert.match(d.prompt, /^Add CSV export/);
  assert.match(d.prompt, /Goal: Add CSV export/);
  assert.match(d.prompt, /TESTS:/);
  assert.match(d.prompt, /AUTOPILOT: DONE/);
  assert.match(d.prompt, /Don't push, deploy/);
});
t("waits while the turn runs or waits to be sent", () => {
  assert.equal(A.decide(base, { status: "running" }, noChecks, now).action, "wait");
  assert.equal(A.decide(base, { status: "queued" }, noChecks, now).action, "wait");
});
t("paused fleet holds it", () => assert.equal(A.decide(base, done("ok"), noChecks, now, { paused: true }).why, "The fleet is paused."));
t("a good turn gets the next nudge", () => {
  const d = A.decide(base, done("Added the button."), noChecks, now);
  assert.equal(d.action, "nudge");
  assert.match(d.prompt, /^Keep going./);
  assert.match(A.decide({ ...base, turns: 1 }, done("x"), noChecks, now).prompt, /^How could this be improved/);
});
t("the session's own offer is taken", () => {
  const d = A.decide(base, done("x"), noChecks, now, { suggest: { prompt: "Add tests for the export" } });
  assert.match(d.prompt, /^Yes: Add tests for the export\. Then carry on/);
});
t("done mark on its own line stops it as done", () => {
  const d = A.decide(base, done("All finished.\n\nTESTS: none\nAUTOPILOT: DONE"), noChecks, now);
  assert.deepEqual([d.action, d.state], ["stop", "done"]);
});
t("quoting the instruction is not done", () => assert.equal(A.saysDone("When finished I'll write AUTOPILOT: DONE at the end."), false));
t("a question for the owner stops it as needs-you", () => {
  const d = A.decide(base, done("I need you to sign in to Stripe."), noChecks, now, { asked: "Sign in to Stripe" });
  assert.deepEqual([d.action, d.state], ["stop", "needs-you"]);
});
t("waits for checks to start, then while they run", () => {
  assert.equal(A.decide(base, done("x", 5_000), { expected: true, running: false, failed: [] }, now).why, "Waiting for the checks to start.");
  assert.equal(A.decide(base, done("x", 60_000), { expected: true, running: true, failed: [] }, now).why, "The checks are running.");
  assert.equal(A.decide(base, done("x", 60_000), { expected: true, running: false, failed: [] }, now).action, "nudge");
});
t("failed checks get a fix turn, before the done mark", () => {
  const d = A.decide(base, done("AUTOPILOT: DONE"), { expected: true, running: false, failed: [{ name: "test", message: "The \"test\" check failed after this session's last turn: exit 1" }] }, now);
  assert.equal(d.action, "nudge");
  assert.equal(d.checkFails, 1);
  assert.match(d.prompt, /failed after your last turn/);
});
t("three failing turns in a row stop it", () => {
  const d = A.decide({ ...base, checkFails: 2 }, done("x"), { expected: true, running: false, failed: [{ name: "build", message: "bad" }] }, now);
  assert.deepEqual([d.action, d.state], ["stop", "needs-you"]);
});
t("plan limit stops at once; other errors retry once", () => {
  assert.equal(A.decide(base, { status: "error", error: "Claude usage limit reached, resets at 5pm", finishedAt: now }, noChecks, now).action, "stop");
  const r = A.decide(base, { status: "error", error: "spawn failed", finishedAt: now }, noChecks, now);
  const tried = A.decide({ ...base, checkFails: 2 }, done("AUTOPILOT: DONE"), { ...noChecks, tried: [{ id: "t1", text: "The export opens" }] }, now);
  assert.deepEqual([tried.action, tried.checkFails, tried.told], ["nudge", 0, ["t1"]], "what somebody tried is no failed check (rule 308)");
  assert.match(tried.prompt, /^This was tried and doesn't work:\n- "The export opens"\n/);
  assert.deepEqual([r.action, r.errors], ["nudge", 1]);
  assert.equal(A.decide({ ...base, errors: 1 }, { status: "error", error: "spawn failed", finishedAt: now }, noChecks, now).action, "stop");
});
t("caps stop it", () => {
  assert.match(A.decide({ ...base, turns: 30 }, done("x"), noChecks, now).why, /30-turn limit/);
  assert.match(A.decide({ ...base, startedAt: now - 5 * 3_600_000 }, done("x"), noChecks, now).why, /4-hour limit/);
});
t("harvests the tests list", () => {
  const reply = "Did things.\n\nTESTS:\n- Export a report with 0 rows\n- Export with **unicode** names\n2. Download in Safari\n\nAUTOPILOT: DONE";
  assert.deepEqual(A.harvestTests(reply), ["Export a report with 0 rows", "Export with unicode names", "Download in Safari"]);
  assert.deepEqual(A.harvestTests("TESTS: none"), []);
  assert.deepEqual(A.harvestTests("**Tests to run:**\n- [ ] Log in as a member\n- Log in as a member"), ["Log in as a member"]);
  assert.deepEqual(A.harvestTests("TESTS: Open /reports and click Export"), ["Open /reports and click Export"]);
});
t("merge doesn't add the same test twice", () => {
  const l = A.mergeTests([], ["Click export"], 1, now, (i) => `a${i}`);
  const m = A.mergeTests(l, ["click   EXPORT", "New one"], 2, now, (i) => `b${i}`);
  assert.deepEqual(m.map((x) => x.text), ["Click export", "New one"]);
});
t("caps are clamped", () => {
  assert.deepEqual(A.cleanCaps(500, 100), { maxTurns: 90, maxHours: 24 });
  assert.deepEqual(A.cleanCaps(undefined, undefined), { maxTurns: 30, maxHours: 4 });
  assert.deepEqual(A.cleanCaps(0, 0.1), { maxTurns: 1, maxHours: 0.25 });
});
console.log(`${n} tests passed`);
