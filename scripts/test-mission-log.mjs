/** Rule 368: the missions log says when a mission ran, and why it failed. node --experimental-transform-types scripts/test-mission-log.mjs */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { missionFault, missionSay, tookSay } = await import("../lib/missionLogRules.ts");

const now = new Date(2027, 0, 1, 19, 0).getTime();
const at = (y, m, d, h, min = 0) => new Date(y, m, d, h, min).getTime();
const mission = (more = {}) => ({ strategy: "single", status: "done", createdAt: now - 60e3, finishedAt: now - 50e3, results: [], ...more });

assert.deepEqual([0, 400, 10_400, 89_000, 95_000, 40 * 60e3, 3 * 3600e3].map(tookSay), ["1 s", "1 s", "10 s", "89 s", "2 min", "40 min", "3 h"]);
assert.equal(missionSay(mission({ createdAt: at(2026, 10, 4, 8), finishedAt: at(2026, 10, 4, 8) + 10e3 }), now), "Nov 4, 8:00 AM · took 10 s", "two months ago isn't this morning");
assert.equal(missionSay(mission({ createdAt: at(2027, 0, 1, 8), finishedAt: at(2027, 0, 1, 8) + 120e3 }), now), "8:00 AM · took 2 min", "today needs no day");
assert.equal(missionSay(mission({ status: "running", strategy: "debate", createdAt: at(2026, 11, 31, 15, 15), finishedAt: undefined }), at(2026, 11, 31, 15, 17)), "Debate · 3:15 PM · running for 2 min");
assert.equal(missionSay(mission({ status: "error", createdAt: at(2026, 10, 4, 8), finishedAt: undefined }), now), "Nov 4, 8:00 AM", "one that a restart cut off is not still running");
console.log("ok - when it ran and how long it took");

const nameOf = (id) => ({ claude: "Claude", codex: "Codex", llama: "Llama" })[id] ?? id;
const bad = (agentId, error, more = {}) => ({ agentId, status: "error", error, ...more });
const good = (agentId) => ({ agentId, status: "done" });
assert.equal(missionFault(mission(), nameOf), undefined);
assert.equal(missionFault(mission({ status: "running", results: [bad("claude", "Not logged in")] }), nameOf), undefined, "while it runs nothing is over yet");
assert.equal(missionFault(mission({ status: "error", results: [bad("claude", "Not logged in · Please run /login")] }), nameOf), "Claude was signed out here.");
assert.equal(missionFault(mission({ status: "error", results: [bad("auto", "Failed to authenticate. API Error: 401", { routedTo: "claude" })] }), nameOf), "Claude was signed out here.", "the one that was asked, not Auto");
assert.equal(missionFault(mission({ status: "error", results: [bad("claude", "Not logged in"), bad("codex", "401 Unauthorized")] }), nameOf), "Claude and Codex were signed out here.");
assert.equal(missionFault(mission({ status: "error", results: [bad("claude", "Not logged in"), bad("llama", "connection refused")] }), nameOf), "Not logged in", "with another reason beside it the words themselves stand");
assert.equal(missionFault(mission({ status: "error", results: [bad("llama", "HTTP 401: Invalid API key")] }), nameOf), "Llama refused the key it has here.", "a model with a key has no sign-in");
assert.equal(missionFault(mission({ status: "error", results: [bad("llama", "401 The API key you gave is not valid")] }), nameOf), "Llama refused the key it has here.");
assert.equal(missionFault(mission({ status: "error", results: [bad("claude", "Invalid API key · Please run /login")] }), nameOf), "Claude was signed out here.", "Claude Code's own words for it");
const long = missionFault(mission({ status: "error", results: [bad("llama", `**The model** stopped.\n${"word ".repeat(80)}`)] }), nameOf);
assert.equal(long, "The model stopped.", "its first line, without raw signs");
assert.ok(missionFault(mission({ status: "error", results: [bad("llama", "word ".repeat(80))] }), nameOf).length <= 161, "and never a page of it");
assert.equal(missionFault(mission({ status: "error", results: [good("claude")], synthesisError: "The summary timed out" }), nameOf), "The summary timed out");
assert.equal(missionFault(mission({ status: "error" }), nameOf), "It stopped before it was done.");
assert.equal(missionFault(mission({ results: [good("claude"), bad("llama", "x"), good("codex")] }), nameOf), "1 of 3 didn't answer.", "done all the same");
console.log("ok - why it failed");

// a search model stands in the list of models, and can't answer: whoever picks a model to ask takes chatLlms (rules 133, 368)
for (const f of ["lib/router.ts", "lib/ops.ts", "lib/scheduler.ts"]) assert.match(fs.readFileSync(f, "utf8"), /chatLlms\(/, `${f} must leave the search models out`);
assert.match(fs.readFileSync("components/store.tsx", "utf8"), /isEmbeddingModel/, "and so must the browser's list of agents");
const src = fs.readFileSync("lib/registry.ts", "utf8");
assert.match(src, /chatLlms = [^\n]*!isEmbeddingModel\(l\.model\)/);
console.log("ok - a search model is never asked");
