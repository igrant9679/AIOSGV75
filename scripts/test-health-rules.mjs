// Rule 228: Health shows the last report at once. Run: node --experimental-strip-types scripts/test-health-rules.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { snapshotPlan, REPORT_FRESH_MS, REPORT_SHOW_MS } = await import(pathToFileURL(path.join(root, "lib", "healthRules.ts")).href);

const now = 1_800_000_000_000;
const at = (ago, host = "A") => ({ host: "A", now, report: { host, checkedAt: now - ago } });
assert.equal(snapshotPlan(at(60_000)), "fresh");
assert.equal(snapshotPlan(at(REPORT_FRESH_MS)), "last", "ten minutes old: shown, and checked again behind it");
assert.equal(snapshotPlan(at(REPORT_SHOW_MS)), "last");
assert.equal(snapshotPlan(at(REPORT_SHOW_MS + 1)), "wait", "yesterday's report says nothing about now");
assert.equal(snapshotPlan(at(60_000, "B")), "wait", "a copied folder brings another machine's report");
assert.equal(snapshotPlan({ host: "A", now, report: null }), "wait");
assert.equal(snapshotPlan({ ...at(60_000), force: true }), "wait");
assert.equal(snapshotPlan(at(-5 * 60_000)), "wait", "written by a clock that was ahead");
assert.equal(snapshotPlan({ host: "A", now, report: { host: "A", checkedAt: NaN } }), "wait");

// the run behind the page must not be the one a pressed Re-check gets: it reuses kept answers
const src = fs.readFileSync(path.join(root, "lib", "health.ts"), "utf8");
assert.match(src, /if \(running\) return opts\.fresh && !freshRun \? running\.then/);
assert.match(src, /plan === "last"\) void runHealthChecks\(\)\.catch/);

// the Board and the Inbox share one board, and the Inbox shows an older one at once
const { boardPlan, BOARD_SHOW_MS, INBOX_SHOW_MS } = await import(pathToFileURL(path.join(root, "lib", "boardCacheRules.ts")).href);
assert.equal(boardPlan(null, INBOX_SHOW_MS), "wait");
assert.equal(boardPlan(3_000, BOARD_SHOW_MS), "fresh");
assert.equal(boardPlan(20_000, BOARD_SHOW_MS), "old");
assert.equal(boardPlan(120_000, BOARD_SHOW_MS), "wait");
assert.equal(boardPlan(120_000, INBOX_SHOW_MS), "old");
assert.equal(boardPlan(INBOX_SHOW_MS + 1, INBOX_SHOW_MS), "wait");
assert.equal(boardPlan(-1, INBOX_SHOW_MS), "wait", "a clock set back");
for (const f of ["app/api/inbox/route.ts", "app/api/board/route.ts", "lib/push.ts"]) assert.doesNotMatch(fs.readFileSync(path.join(root, f), "utf8"), /\bbuildBoard\(\)/, `${f} builds a board of its own`);
console.log("health-rules: ok");
