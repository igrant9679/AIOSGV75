#!/usr/bin/env node
// Rule 168: a low-complexity task handed to a local model: which machine takes it, how long a call waits, what the
// caller is told, and the door tool that asks for it.
import assert from "node:assert/strict";
const L = await import("../lib/localTaskRules.ts");
const T = await import("../front/connectorTools.mjs");
const R = await import("../lib/routineRules.ts");

let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};
const me = (o = {}) => ({ host: "L7", label: "Legion7", self: true, online: true, model: "qwen4", fits: true, busy: 0, ...o });
const other = (host, o = {}) => ({ host, label: host, online: true, lan: true, accepts: true, model: "gpt-oss:20b", fits: true, busy: 0, ...o });

test("this machine first, when its model can be used", () => {
  assert.deepEqual(L.pickLocalTaskHost([me(), other("R18")]), { host: "L7" });
  // unknown memory is not a no (rule 31)
  assert.deepEqual(L.pickLocalTaskHost([me({ fits: undefined })]), { host: "L7" });
});

test("else another machine that lends one: free before busy, LAN before the vault", () => {
  assert.deepEqual(L.pickLocalTaskHost([me({ model: undefined, why: "no local model is running here" }), other("W5", { lan: false }), other("R18")]), { host: "R18" });
  assert.deepEqual(L.pickLocalTaskHost([me({ fits: false }), other("R18", { busy: 1 }), other("W5", { lan: false })]), { host: "W5" });
  // this machine is busy with one and another is free: the free one
  assert.deepEqual(L.pickLocalTaskHost([me({ busy: 1 }), other("R18")]), { host: "R18" });
  // everything busy: it waits its turn here
  assert.deepEqual(L.pickLocalTaskHost([me({ busy: 2 }), other("R18", { busy: 1 })]), { host: "L7" });
});

test("never a machine that is off, takes no requests, has no model or says it doesn't fit", () => {
  const r = L.pickLocalTaskHost([me({ model: undefined, why: "no local model is running here" }), other("A", { online: false }), other("B", { accepts: false }), other("C", { model: undefined }), other("D", { fits: false })]);
  assert.match(r.why, /free memory/);
  assert.match(r.why, /D/);
  const none = L.pickLocalTaskHost([me({ model: undefined, why: "no local model is running here" }), other("A", { online: false })]);
  assert.match(none.why, /No machine has a local model ready \(Legion7: no local model is running here\)/);
});

test("how long a call waits", () => {
  assert.equal(L.localWaitMs(undefined), 75_000);
  assert.equal(L.localWaitMs(5), 10_000);
  assert.equal(L.localWaitMs(600), 95_000);
  assert.equal(L.localWaitMs("abc"), 75_000);
});

test("what the caller is told", () => {
  const done = L.localTaskAnswer({ id: "sj-1", status: "done", hostLabel: "Legion7", reply: "Three points.", dispatch: "Hermes · qwen4", createdAt: 1000, finishedAt: 13_400 }, 20_000);
  assert.equal(done.answer, "Three points.");
  assert.equal(done.seconds, 12);
  assert.match(done.by, /local model on Legion7 \(qwen4\)/);
  const bad = L.localTaskAnswer({ id: "sj-2", status: "error", hostLabel: "Legion7", error: "Legion7: not enough free memory" }, 0);
  assert.match(bad.error, /couldn't do it: Legion7: not enough free memory/);
  const slow = L.localTaskAnswer({ id: "sj-3", status: "running", hostLabel: "Legion7" }, 0);
  assert.equal(slow.working, true);
  assert.match(slow.note, /job:sj-3/);
  assert.match(slow.note, /Do not send the task again/);
});

test("the door tool: one prompt, the machine left to Daedalus, a routine change", () => {
  const tool = T.TOOL_DEFS.find((t) => t.name === "daedalus_local_task");
  assert.ok(tool, "the tool is listed");
  assert.deepEqual(tool.inputSchema.required, ["prompt"]);
  const p = T.planTool("daedalus_local_task", { prompt: "  Summarise in one line: the cat sat.  " });
  assert.equal(p.act.method, "POST");
  assert.equal(p.act.path, "/api/hub/sessions");
  assert.equal(p.act.body.action, "local");
  assert.equal(p.act.body.prompt, "Summarise in one line: the cat sat.");
  assert.equal(p.act.body.host, undefined);
  assert.throws(() => T.planTool("daedalus_local_task", {}), /What should the local model do/);
  assert.throws(() => T.planTool("daedalus_local_task", { prompt: "x".repeat(8001) }), /Too long/);
  assert.equal(R.routineAllows(p.act.method, p.act.path, JSON.parse(JSON.stringify(p.act.body))), null);
});

console.log(`${n} tests passed`);
