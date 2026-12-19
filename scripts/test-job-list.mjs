import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/jobListRules.ts (rule 189): a damaged job list is set aside, a half-written one is waited for. Run: node scripts/test-job-list.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "jobListRules.ts")).href);
const now = 1_800_000_000_000;
assert.equal(R.brokenForGood([now - 3_600_000, now - 3_600_000, now - 3_600_000], now), true, "unchanged for an hour: damaged");
assert.equal(R.brokenForGood([now - 10_000, now - 10_000], now), false, "written seconds ago: maybe mid-write");
assert.equal(R.brokenForGood([now - 3_600_000, now - 1_000], now), false, "it changed between reads: someone is writing it");
assert.equal(R.brokenForGood([-1, -1], now), false, "couldn't even stat it: not ours to judge");
assert.equal(R.brokenForGood([now - 3_600_000], now), false, "one read proves nothing");
console.log("job list: 5 passed");
