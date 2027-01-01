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
await T.writeTasks(one.tasks, one.preamble);
const two = await T.readTasks();
assert.deepEqual(two.tasks.map((t) => [t.title, t.status, t.updatedAt]).sort(), one.tasks.map((t) => [t.title, t.status, t.updatedAt]).sort());
assert.match(fs.readFileSync(file, "utf8"), /## Done\n(?:.*\n)*- \[x\] Water the beans/);
assert.match(fs.readFileSync(file, "utf8"), /## Notes/);

process.chdir(root);
fs.rmSync(tmp, { recursive: true, force: true });
console.log("task board: ok");
