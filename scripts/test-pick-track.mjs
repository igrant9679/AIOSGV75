import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Rule 175: how the model picker's choices turned out (Work's Smart assign and project runs).
// Run: node scripts/test-pick-track.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "pickTrackRules.ts")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
const MIN = 60_000;
const T0 = Date.parse("2026-12-15T09:00:00Z");

t("one way of naming a worker", () => {
  assert.equal(R.choiceOf({ tool: "hermes", bot: "neon", model: "gemini-4-neon" }), "Hermes · neon (gemini-4-neon)");
  assert.equal(R.choiceOf({ tool: "claude", model: "sonnet" }), "Claude (sonnet)");
  assert.equal(R.choiceOf({ tool: "codex" }), "Codex");
  assert.equal(R.choiceOf({ tool: "hermes" }), "Hermes");
});

const task = (o) => ({ id: "t1", title: "Add the export", status: "done", pick: { tool: "hermes", bot: "neon", model: "gemini-4-neon" }, startedAt: T0, history: [], ...o });
const run = (tasks, o = {}) => ({ id: "r1", title: "Export work", createdAt: T0 - MIN, picker: { bot: "neon" }, tasks, ...o });

t("runs: the picked worker's first real attempt decides", () => {
  const recs = R.runPickRecords([
    run([
      task({ id: "a", history: [{ at: T0 + 5 * MIN, outcome: "passed", tool: "hermes", bot: "neon" }] }),
      task({ id: "b", history: [{ at: T0 + MIN, outcome: "not picked up", tool: "hermes" }, { at: T0 + 9 * MIN, outcome: "rejected", tool: "hermes", bot: "neon" }, { at: T0 + 20 * MIN, outcome: "passed", tool: "claude" }] }),
      task({ id: "c", status: "failed", history: [{ at: T0 + 2 * MIN, outcome: "error", tool: "hermes", bot: "neon" }, { at: T0 + 4 * MIN, outcome: "error", tool: "claude" }] }),
      task({ id: "d", history: [{ at: T0 + 3 * MIN, outcome: "passed", tool: "claude" }] }),
      task({ id: "e", status: "running", history: [{ at: T0 + MIN, outcome: "continued", tool: "hermes", bot: "neon" }] }),
      task({ id: "f", status: "pending", history: undefined }),
      task({ id: "g", status: "running", history: [{ at: T0 + 2 * MIN, outcome: "check failed", tool: "hermes", bot: "neon" }] }),
      task({ id: "h", pick: undefined }),
      task({ id: "i", pick: { tool: "hermes", bot: "neon" }, history: [{ at: T0 + MIN, outcome: "passed", tool: "hermes", bot: "other" }] }),
    ]),
  ]);
  const by = Object.fromEntries(recs.map((r) => [r.id.split(":").pop(), r]));
  assert.equal(recs.length, 8, "a task without a pick isn't a record");
  assert.equal(by.a.outcome, "done");
  assert.equal(by.a.ms, 5 * MIN);
  assert.equal(by.a.picker, "Hermes · neon");
  assert.equal(by.a.choice, "Hermes · neon (gemini-4-neon)");
  assert.equal(by.a.run, "Export work");
  assert.equal(by.b.outcome, "escalated", "a machine not picking it up says nothing about the worker");
  assert.equal(by.c.outcome, "failed");
  assert.equal(by.d.outcome, "not used", "placed elsewhere");
  assert.equal(by.e.outcome, "running");
  assert.equal(by.f.outcome, "waiting");
  assert.equal(by.g.outcome, "escalated", "failed once, still trying");
  assert.equal(by.i.outcome, "not used", "a different Bot did it");
  assert.deepEqual(R.runPickRecords([run([task({})], { picker: undefined })]), [], "no picker, no records");
});

t("runs: an attempt note from before bots were noted counts by tool", () => {
  const [r] = R.runPickRecords([run([task({ history: [{ at: T0 + MIN, outcome: "unreviewed", tool: "hermes" }] })])]);
  assert.equal(r.outcome, "done");
});

const wt = (o) => ({ id: "w1", title: "Fix the login", status: "todo", assignedBy: "smart", pick: { by: "Hermes · neon", choice: "Hermes · neon (gemini-4-neon)", at: T0 }, ...o });

t("work: outcome from the task after the pick", () => {
  const recs = R.workPickRecords([
    wt({ id: "a" }),
    wt({ id: "b", status: "doing", job: { startedAt: T0 + MIN } }),
    wt({ id: "c", status: "review", job: { startedAt: T0 + MIN }, result: { at: T0 + 11 * MIN } }),
    wt({ id: "d", status: "review", job: { startedAt: T0 + MIN }, result: { at: T0 + 3 * MIN, error: "It didn't finish" } }),
    wt({ id: "e", assignedBy: "you" }),
    wt({ id: "f", status: "dismissed" }),
    wt({ id: "g", status: "done", job: { startedAt: T0 - 60 * MIN }, result: { at: T0 - 30 * MIN } }),
    wt({ id: "h", pick: { by: "Hermes · neon", choice: "Claude (opus)", at: T0, ruled: true } }),
    wt({ id: "i", pick: undefined }),
  ]);
  const by = Object.fromEntries(recs.map((r) => [r.id.split(":").pop(), r]));
  assert.equal(recs.length, 7, "rule-decided and unpicked tasks aren't counted");
  assert.equal(by.a.outcome, "waiting");
  assert.equal(by.b.outcome, "running");
  assert.equal(by.c.outcome, "done");
  assert.equal(by.c.ms, 10 * MIN);
  assert.equal(by.d.outcome, "failed");
  assert.equal(by.e.outcome, "changed");
  assert.equal(by.f.outcome, "not used");
  assert.equal(by.g.outcome, "not used", "a job from before the pick isn't the pick's");
});

t("stats per picker and choice, with a rate and an average time", () => {
  const rec = (choice, outcome, ms, at = T0) => ({ source: "run", id: `x${Math.random()}`, title: "t", picker: "Hermes · neon", choice, at, outcome, ms });
  const all = [
    rec("Claude (sonnet)", "done", 2 * MIN),
    rec("Claude (sonnet)", "done", 4 * MIN),
    rec("Claude (sonnet)", "escalated", 6 * MIN),
    rec("Claude (sonnet)", "changed"),
    rec("Hermes · neon (gemini-4-neon)", "failed", MIN),
    rec("Hermes · neon (gemini-4-neon)", "waiting"),
    rec("Codex", "done", MIN, T0 - 40 * 86_400_000),
  ];
  const s = R.pickStats(all);
  assert.equal(s[0].choice, "Claude (sonnet)");
  assert.equal(s[0].total, 4);
  assert.equal(s[0].rate, 2 / 3);
  assert.equal(s[0].avgMs, 4 * MIN);
  assert.equal(s[0].changed, 1);
  const h = s.find((x) => x.choice.startsWith("Hermes"));
  assert.equal(h.rate, 0);
  assert.equal(h.open, 1);
  assert.equal(R.pickStats(all, T0 - 30 * 86_400_000).some((x) => x.choice === "Codex"), false, "the period drops older picks");
  assert.match(R.pickSummary(s), /^3 of 5 picked workers finished their task on the first try \(60%\)\.$/);
  assert.match(R.pickSummary([]), /No picks yet/);
  assert.match(R.pickSummary(R.pickStats([rec("Codex", "waiting")])), /^One pick so far; it hasn't finished yet\.$/);
  assert.match(R.pickSummary(R.pickStats([rec("Codex", "waiting"), rec("Claude", "waiting")])), /^2 picks so far; none has finished yet\.$/);
});

console.log(`${n} passed`);
