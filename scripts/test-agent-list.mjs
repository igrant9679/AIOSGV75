/** Rule 348: the standing agents as a list, and small buttons that a phone can see. node --experimental-transform-types scripts/test-agent-list.mjs */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
const { agentOrder, needsStart, waitsFor } = await import("../lib/agentListRules.ts");

{
  const a = (id, more = {}) => ({ id, on: true, waiting: 0, ...more });
  const list = [a("calm"), a("off", { on: false, waiting: 4 }), a("new", { setup: "Connect a mailbox." }), a("busy", { waiting: 2 }), a("hint", { setup: "Optional: add a page." }), a("idle", { setup: "Nothing to do: it waits for a run." }), a("both", { waiting: 1, setup: "Sign in again." })];
  assert.deepEqual(agentOrder(list).map((x) => x.id), ["busy", "both", "new", "calm", "hint", "idle", "off"]);
  assert.deepEqual(list.map((x) => x.id)[0], "calm", "the list it was given stays as it was");
  assert.deepEqual([needsStart(a("x")), needsStart(a("x", { setup: "Add a page to watch." })), needsStart(a("x", { on: false, setup: "Add a page to watch." }))], [false, true, false]);
  console.log("ok - what needs the owner first, what is switched off last");
}
{
  const items = [1, 2, 3, 4].map((n) => ({ id: `agent:mail:${n}`, title: `Email ${n}` })).concat({ id: "agent:mailing:1", title: "Another agent's" }, { id: "agent:spend:1", title: "x".repeat(300) });
  assert.deepEqual(waitsFor(items, "agent:mail:"), { waiting: 4, first: [{ id: "agent:mail:1", title: "Email 1" }, { id: "agent:mail:2", title: "Email 2" }, { id: "agent:mail:3", title: "Email 3" }] });
  const long = waitsFor(items, "agent:spend:").first[0].title;
  assert.equal(long.length, 160); assert.ok(long.endsWith("…"));
  assert.deepEqual(waitsFor(items, "agent:watch:"), { waiting: 0, first: [] });
  console.log("ok - how many things an agent waits for, and the first few by name");
}
{
  // a question takes a minute: what was typed on meanwhile stays, "less" doesn't lose the answer, and why it failed stands in the row
  const src = fs.readFileSync("components/hub/BuiltinAgents.tsx", "utf8");
  assert.ok(/setQ\(afterSent\(sent\)\)/.test(src) && (src.match(/setQ\(""\)/g) ?? []).length === 1, "only Clear empties the box");
  assert.ok(/\{opened && \(\s*<div hidden=\{!more\}>\s*<More /.test(src), "More stays there once it was opened");
  for (const call of src.match(/await run\([^;]*;/g) ?? []) assert.ok(/, failed\);$/.test(call), call);
  assert.equal((src.match(/await run\(/g) ?? []).length, 2);
  console.log("ok - an agent's answer, or why there is none, stands in its row");
}
{
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx$/.test(e.name) ? [path.join(dir, e.name)] : []));
  const hidden = ["components", "app"].flatMap(files).flatMap((f) => fs.readFileSync(f, "utf8").split("\n").flatMap((l, i) => (/\bopacity-0\b[^"`]*group-hover:opacity-|group-hover:opacity-[^"`]*\bopacity-0\b/.test(l) ? [`${f}:${i + 1}`] : [])));
  assert.deepEqual(hidden, [], "a button that shows only under a mouse is not there on a phone: give it the class `uncovered` (app/globals.css)");
  const css = fs.readFileSync("app/globals.css", "utf8");
  assert.ok(/@media \(hover: none\) \{ \.uncovered \{ opacity: 0\.\d+; min-width: 2\.25rem/.test(css), "where there is no mouse it can be seen, and hit with a finger");
  // everything that deletes a goal, a task, a build or a chat at the end of its row asks first
  for (const f of ["Goals", "Tasks", "Builds", "Mastermind"]) assert.ok(/<RemoveButton\b/.test(fs.readFileSync(`components/${f}Section.tsx`, "utf8")), `${f}Section.tsx`);
  console.log("ok - no button that only a mouse can find");
}
