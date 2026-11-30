// node scripts/test-work-archive.mjs — Work's archive and delete (lib/repoTasks.ts), on a throwaway data folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-archive-"));
fs.mkdirSync(path.join(tmp, "data"));
process.chdir(tmp); // repoTasks keeps its files under process.cwd()/data
const task = (id, status) => ({ id, repo: "o/r", title: `Task ${id}`, source: { kind: "doc", label: "STATUS.md · Next", path: "STATUS.md" }, owner: false, priority: 2, status, assignee: { kind: "none" }, access: "answer", firstSeen: 1, lastSeen: 1, updatedAt: 1, history: [] });
fs.writeFileSync(path.join(tmp, "data", "repo-tasks.json"), JSON.stringify([task("a", "dismissed"), task("b", "done"), task("c", "todo"), task("d", "dismissed")]));
// repoTasks imports its neighbours without file extensions, so it is loaded through jiti (a project dependency)
const { createJiti } = await import(pathToFileURL(path.join(repoRoot, "node_modules", "jiti", "lib", "jiti.mjs")).href);
const W = await createJiti(import.meta.url, { alias: { "@": repoRoot } }).import(path.join(repoRoot, "lib", "repoTasks.ts"));

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log("ok", name); };
const ids = async () => (await W.readTasks()).map((x) => x.id).sort().join(",");

await t("archive moves dismissed and done tasks out of Work, never an open one", async () => {
  assert.deepEqual(await W.archiveTasks(["a", "b", "c"]), { archived: 2, skipped: 1 });
  assert.equal(await ids(), "c,d");
  assert.deepEqual((await W.readArchive()).map((x) => x.id).sort(), ["a", "b"]);
  assert.ok((await W.readArchive()).every((x) => x.archivedAt > 0));
});
await t("restore brings one back as it was", async () => {
  assert.deepEqual(await W.restoreTasks(["a"]), { restored: 1 });
  assert.equal(await ids(), "a,c,d");
  assert.equal((await W.readTasks()).find((x) => x.id === "a").status, "dismissed");
  assert.deepEqual((await W.readArchive()).map((x) => x.id), ["b"]);
});
await t("delete removes dismissed tasks and archived ones for good, never an open one", async () => {
  assert.deepEqual(await W.deleteTasks(["d", "b", "c"]), { deleted: 2, skipped: 1 });
  assert.equal(await ids(), "a,c");
  assert.deepEqual(await W.readArchive(), []);
  const del = JSON.parse(fs.readFileSync(path.join(tmp, "data", "repo-tasks-deleted.json"), "utf8"));
  assert.deepEqual(Object.keys(del).sort(), ["b", "d"]);
});
process.chdir(repoRoot);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${n} tests passed`);
