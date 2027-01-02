// Rule 357: the task board's note (Agentic OS/Tasks.md): a box ticked by hand in Obsidian is done, and was done when the note was written, so it
// stands among the newest. In a folder of its own. Run: node --experimental-transform-types scripts/test-task-board.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-tasks-"));
process.env.VAULT_DIR = path.join(tmp, "vault");
const base = path.join(process.env.VAULT_DIR, "Agentic OS");
fs.mkdirSync(base, { recursive: true });
process.chdir(tmp);
registerHooks({
  resolve: (s, c, next) => {
    const file = s.startsWith("@/") ? pathToFileURL(path.join(root, s.slice(2))).href : s;
    return next(/^(\.\.?\/|file:)/.test(file) && !/\.\w+$/.test(file) ? `${file}.ts` : file, c);
  },
});
const T = await import(pathToFileURL(path.join(root, "lib/tasks.ts")).href);

const old = 1_700_000_000_000;
const note = ["# Task Board", "", "## Pending", `- [x] Water the beans <!--mc:task-a:${old}:${old}-->`, `- [ ] Buy seeds <!--mc:task-b:${old}:${old + 5}-->`, "- [x] Ticked and typed by hand", "", "## In Progress", "", "## Done", `- [x] Dig <!--mc:task-c:${old}:${old + 9}-->`, "", "## Notes", "mine", ""].join("\n");
const file = path.join(base, "Tasks.md");
fs.writeFileSync(file, note);
const wrote = new Date(Date.now() - 3_600_000 + 0.5);
fs.utimesSync(file, wrote.getTime() / 1000 + 0.0004, wrote.getTime() / 1000 + 0.0004); // a file system counts finer than a millisecond

const one = await T.readTasks();
const by = Object.fromEntries(one.tasks.map((t) => [t.title, t]));
assert.deepEqual(one.tasks.map((t) => t.status), ["done", "pending", "done", "done"]);
assert.ok(Math.abs(by["Water the beans"].updatedAt - wrote.getTime()) < 2000, "done when the note was written, not when it was last moved here");
assert.ok(Math.abs(by["Ticked and typed by hand"].updatedAt - wrote.getTime()) < 2000, "the same at every look");
assert.equal(by["Buy seeds"].updatedAt, old + 5);
assert.equal(by.Dig.updatedAt, old + 9);

// written back, it stands under Done with that moment, and what else the note holds stays
await T.writeTasks(one);
const two = await T.readTasks();
assert.deepEqual(two.tasks.map((t) => [t.title, t.status, t.updatedAt]).sort(), one.tasks.map((t) => [t.title, t.status, t.updatedAt]).sort());
assert.match(fs.readFileSync(file, "utf8"), /## Done\n(?:.*\n)*- \[x\] Water the beans/);
assert.match(fs.readFileSync(file, "utf8"), /## Notes/);

// rule 388: what a person writes into the note stays there, whole and in its place, whatever the board changes
const long = `${"Ask the nursery about ".repeat(14)}the last of the roses`;
const byHand = ["# Task Board", "", "My own words.", "", "And more of them.", "", "## Pending", "Things for the spring:", "", `- [ ] Plan the beds <!--mc:task-p:${old}:${old}-->`, "  - [ ] rhubarb", "  - [x] hens", "    in the far corner", "", "  A second thought.", `- [ ] ${long}`, "- a line without a box", "", "## In Progress", "", "## Done", "", "## Notes", "", "First.", "", "Second.", ""];
fs.writeFileSync(file, byHand.join("\r\n"));
const own = await T.readTasks();
assert.deepEqual(own.tasks.map((t) => t.title), ["Plan the beds", long], "a step further in is part of its task, and a long line is whole");
assert.deepEqual(own.tasks[0].under, ["  - [ ] rhubarb", "  - [x] hens", "    in the far corner", "", "  A second thought."]);
await T.writeTasks(own);
const text = () => fs.readFileSync(file, "utf8");
const first = text();
for (const l of byHand.filter(Boolean)) assert.ok(first.includes(l), l);
assert.ok(first.indexOf("My own words.\n\nAnd more") < first.indexOf("## Pending") && first.indexOf("First.\n\nSecond.") > first.indexOf("## Done"), "each section where it stood, with its empty lines");
await T.writeTasks(await T.readTasks());
assert.equal(text(), first, "written again it is the same");
// its lines go with a task
assert.equal(await T.changeTasks(({ tasks }) => { tasks[0].status = "done"; return true; }), true);
assert.match(text(), /## Done\n- \[x\] Plan the beds <!--[^\n]*\n {2}- \[ \] rhubarb\n {2}- \[x\] hens\n {4}in the far corner\n\n {2}A second thought\.\n\n## Notes/);
assert.match(text(), /## Pending\nThings for the spring:\n/);
// ten changes at the same moment all count, and a change that found nothing writes nothing
await Promise.all(Array.from({ length: 10 }, (_, i) => T.runOnBoard("🧭", `Run ${i}`)));
assert.equal((await T.readTasks()).tasks.filter((t) => /^🧭 Run \d$/.test(t.title)).length, 10);
const before = text();
assert.equal(await T.changeTasks(() => false), false);
assert.equal(text(), before);
// a run's long words end where a word does, and say so; it goes off the board by its id
const id = await T.runOnBoard("🤖", long);
assert.match((await T.readTasks()).tasks.find((t) => t.id === id).title, /^🤖 Ask the .{100,150}\w…$/u);
await T.runOffBoard(id, true);
assert.equal((await T.readTasks()).tasks.find((t) => t.id === id).status, "done");
// more than 500 tasks are all kept
await T.changeTasks(({ tasks }) => tasks.push(...Array.from({ length: 600 }, (_, i) => ({ id: `task-n${i}`, title: `N ${i}`, status: "done", createdAt: old, updatedAt: old }))) > 0);
assert.ok((await T.readTasks()).tasks.length > 600);

process.chdir(root);
fs.rmSync(tmp, { recursive: true, force: true });
console.log("task board: ok");
