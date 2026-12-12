import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/runPickRules.ts: a Hermes Bot picks each project-run task's worker and model (rule 161).
// Run: node --experimental-strip-types scripts/test-run-picks.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const r = await import(pathToFileURL(path.join(here, "..", "lib", "runPickRules.ts")).href);

// options: Claude x3, Codex, free Hermes, and each Bot on its plan's models
const opts = r.pickOptions([{ name: "neon", model: "gemini-4-neon" }, { name: "neon", model: "gemini-4-neon" }, { name: "local", provider: "ollama", model: "qwen4" }, { name: "default", model: "x" }]);
const ids = opts.map((o) => o.id);
assert.deepEqual(ids.slice(0, 5), ["claude:opus", "claude:sonnet", "claude:haiku", "codex", "hermes"]);
assert.ok(ids.includes("bot:neon:gemini-4-neon") && ids.includes("bot:neon:gemini-4-carbon") && ids.includes("bot:neon:gemini-3.5-flash-lite"));
assert.ok(ids.includes("bot:local:qwen4"));
assert.equal(ids.filter((i) => i.startsWith("bot:neon:")).length, 5); // a Bot on two machines is offered once
assert.ok(!ids.some((i) => i.startsWith("bot:default")));

const tasks = [
  { id: "t1", title: "Design the schema", brief: "…", tier: "hard", access: "edit", needsWeb: false, readsFolder: true, checks: ["test"] },
  { id: "t2", title: "Summarise the README", brief: "…", tier: "routine", access: "answer", needsWeb: false, readsFolder: true },
  { id: "t3", title: "Look up the API's rate limits", brief: "…", tier: "routine", access: "answer", needsWeb: true, readsFolder: false },
];

// the prompt carries the options and tasks as data
const p = r.runPickPrompt({ title: "Add billing", brief: "Add Stripe billing" }, tasks, opts);
assert.match(p, /bot:neon:gemini-4-carbon/);
assert.match(p, /"must_read_files":true/);
assert.match(p, /ONLY JSON/);

// reading the answer: offered options only, fit checked, one pick per task
const picks = r.readRunPicks({ tasks: [
  { id: "t1", choice: "claude:opus", why: "risky schema change" },
  { id: "t2", choice: "bot:neon:gemini-4-carbon", why: "short" }, // Hermes answer-only can't read files: dropped
  { id: "t3", choice: "bot:neon:gemini-3.5-flash-lite", why: "  a   lookup  " },
  { id: "t3", choice: "claude:opus", why: "second answer for t3 ignored" },
  { id: "t9", choice: "codex" }, // no such task
  { id: "t1", choice: "gpt-9" },
] }, tasks, opts);
assert.deepEqual(picks.get("t1"), { tool: "claude", model: "opus", why: "risky schema change" });
assert.equal(picks.has("t2"), false);
assert.deepEqual(picks.get("t3"), { tool: "hermes", model: "gemini-3.5-flash-lite", bot: "neon", why: "a lookup" });
assert.equal(picks.size, 2);
assert.equal(r.readRunPicks(null, tasks, opts).size, 0);
assert.equal(r.readRunPicks({ tasks: "x" }, tasks, opts).size, 0);
// an edit task may go to a Bot (its file toolset is allowed when the task may edit)
assert.equal(r.readRunPicks({ tasks: [{ id: "t1", choice: "bot:neon:gemini-4-neon" }] }, tasks, opts).get("t1").bot, "neon");

// labels, order, when a pick applies
assert.equal(r.pickLabel({ tool: "hermes", bot: "neon", model: "gemini-4-carbon" }), "Hermes · neon (gemini-4-carbon)");
assert.equal(r.pickLabel({ tool: "claude", model: "opus" }), "Claude (opus)");
assert.equal(r.pickLabel({ tool: "codex" }), "Codex");
assert.deepEqual(r.orderWithPick(["codex", "claude"], { tool: "hermes" }), ["hermes", "codex", "claude"]);
assert.deepEqual(r.orderWithPick(["claude", "codex"], { tool: "codex" }), ["codex", "claude"]);
assert.deepEqual(r.orderWithPick(["claude", "codex"], undefined), ["claude", "codex"]);
const base = { pick: { tool: "claude" }, tier: "standard", workTier: "standard", attemptsAtTier: 0 };
assert.equal(r.pickApplies(base), true);
assert.equal(r.pickApplies({ ...base, attemptsAtTier: 1 }), false); // after a failure: the usual ladder
assert.equal(r.pickApplies({ ...base, workTier: "hard" }), false); // raised a tier
assert.equal(r.pickApplies({ ...base, pick: undefined }), false);

// the inlined model list matches Work's (lib/repoTaskRules.ts)
const w = await import(pathToFileURL(path.join(here, "..", "lib", "repoTaskRules.ts")).href);
assert.deepEqual(opts.filter((o) => o.bot === "neon").map((o) => o.model), w.modelMenu("hermes", { model: "gemini-4-neon" }));

console.log("run picks: all passed");
