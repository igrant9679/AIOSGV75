import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Rule 172: the ops digest counts session jobs too, and says when an agent last failed.
// Run: node scripts/test-ops-rules.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "opsRules.ts")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
const D = (s) => Date.parse(s);
const since = D("2026-12-08T00:00:00Z");

t("usage: runs, cost, average and the last failure", () => {
  const rows = [
    { ts: D("2026-12-11T02:05:00Z"), agent: "hermes-free", ms: 80000, ok: false },
    { ts: D("2026-12-11T04:39:00Z"), agent: "hermes-free", ms: 52000, ok: false },
    { ts: D("2026-12-12T10:00:00Z"), agent: "claude", ms: 30000, costUsd: 0.3, ok: true },
    { ts: D("2026-12-01T10:00:00Z"), agent: "claude", ms: 30000, costUsd: 9, ok: false }, // before `since`
  ];
  const out = R.usageLines(rows, since);
  assert.equal(out.length, 2);
  assert.match(out.find((l) => l.includes("hermes-free")), /2 runs, avg 66\.0s, 2 failed \(last failure 2026-12-11\)/);
  assert.equal(out.find((l) => l.includes("claude")), "- claude: 1 runs, $0.30, avg 30.0s, 0 failed");
});

t("usage: failures that stopped are said to have stopped", () => {
  const rows = [
    { ts: D("2026-12-13T02:11:00Z"), agent: "hermes", ms: 66000, ok: false },
    { ts: D("2026-12-14T09:00:00Z"), agent: "hermes", ms: 40000, ok: true },
  ];
  assert.match(R.usageLines(rows, since)[0], /1 failed \(last failure 2026-12-13; it has worked since, last on 2026-12-14\)/);
});

t("jobs: the front door, Bots, local tasks; only AI work that ended", () => {
  const jobs = [
    { mode: "new", tool: "hermes", bot: "neon", door: true, status: "done", createdAt: D("2026-12-15T15:00:00Z"), startedAt: D("2026-12-15T15:00:00Z"), finishedAt: D("2026-12-15T15:01:11Z") },
    { mode: "new", tool: "hermes", bot: "neon", door: true, status: "done", createdAt: D("2026-12-14T14:30:00Z"), startedAt: D("2026-12-14T14:30:00Z"), finishedAt: D("2026-12-14T14:30:47Z") },
    { mode: "new", tool: "hermes", bot: "neon", status: "error", createdAt: D("2026-12-13T17:43:00Z"), finishedAt: D("2026-12-13T17:49:00Z") },
    { mode: "reply", tool: "claude", status: "done", createdAt: D("2026-12-14T08:00:00Z"), startedAt: D("2026-12-14T08:00:00Z"), finishedAt: D("2026-12-14T08:00:20Z") },
    { mode: "local", tool: "claude", status: "done", createdAt: D("2026-12-14T11:38:00Z") },
    { mode: "update", tool: "claude", status: "error", createdAt: D("2026-12-14T11:00:00Z") }, // not AI work
    { mode: "new", tool: "claude", status: "running", createdAt: D("2026-12-15T15:00:00Z") }, // not ended
    { mode: "new", tool: "codex", status: "done", createdAt: D("2026-12-01T00:00:00Z") }, // too old
    { mode: "new", tool: "hermes", bot: "../x", status: "done", createdAt: D("2026-12-14T00:00:00Z") }, // odd bot name dropped
  ];
  const out = R.jobLines(jobs, since);
  assert.deepEqual(out, [
    "- hermes · neon (front door): 2 runs, avg 59.0s, 0 failed",
    "- hermes · neon: 1 runs, 1 failed (last failure 2026-12-13)",
    "- claude: 1 runs, avg 20.0s, 0 failed",
    "- local model task: 1 runs, 0 failed",
    "- hermes: 1 runs, 0 failed",
  ]);
});

t("junk in, nothing thrown", () => {
  assert.deepEqual(R.usageLines([null, {}, { ts: "x", agent: 5 }], since), []);
  assert.deepEqual(R.jobLines([null, {}, { mode: "new", status: "done" }], since), []);
  assert.equal(R.jobAgent({ mode: "new" }), "unknown");
});

console.log(`\n${n} passed`);
