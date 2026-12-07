import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/claudeLoadRules.ts (rule 98). Run: node --experimental-strip-types scripts/test-claude-load.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { claudeLimit, claudeLoad } = await import(pathToFileURL(path.join(here, "..", "lib", "claudeLoadRules.ts")).href);

assert.equal(claudeLimit(16), 8);
assert.equal(claudeLimit(64), 32);
assert.equal(claudeLimit(6), 6);
assert.equal(claudeLimit(undefined), 8);
console.log("ok - half a process per GB, at least 6");

const now = Date.UTC(2026, 11, 6, 20, 0);
const h = 3_600_000;
const live = [
  { name: "Velocity audit", status: "idle", updatedAt: now - 30 * h },
  { name: "LevelUp seed", status: "idle", updatedAt: now - 5 * h },
  { name: "Working now", status: "busy", updatedAt: now - 5 * h },
  { name: "Asking you", status: "waiting for permission", updatedAt: now - 9 * h },
  { name: "Just used", status: "idle", updatedAt: now - 10 * 60_000 },
];
const ok = claudeLoad({ processes: 6, gb: 1.5, memTotalGb: 16, cpu: 100, pressure: 90, memWarn: 85, live, now });
assert.equal(ok.level, "ok", "within the limit, whatever the strain");
assert.match(ok.detail, /^6 Claude processes holding 1\.5 GB on 16 GB \(comfortable: up to 8\)\.$/);

const idris2 = claudeLoad({ processes: 18, gb: 4.5, memTotalGb: 16, cpu: 100, pressure: 78, memWarn: 85, live, now });
assert.equal(idris2.level, "warn");
assert.match(idris2.detail, /strained \(CPU 100%\)/);
assert.match(idris2.detail, /2 open sessions have been idle for over 2 hours: Velocity audit \(1 d\), LevelUp seed \(5 h\)\./, "oldest first; busy, waiting and recent ones aren't idle");
assert.match(idris2.fix, /Close the sessions you're done with/);

const calm = claudeLoad({ processes: 12, memTotalGb: 16, cpu: 20, pressure: 40, memWarn: 85, live: [], now });
assert.equal(calm.level, "info", "over the limit but not strained");
assert.doesNotMatch(calm.detail, /idle/);
assert.match(claudeLoad({ processes: 12, memTotalGb: 16, cpu: 20, pressure: 90, memWarn: 85, live: [], now }).detail, /memory 90%/);
const many = claudeLoad({ processes: 30, memTotalGb: 16, cpu: 95, memWarn: 85, live: Array.from({ length: 9 }, (_, i) => ({ status: "idle", updatedAt: now - (3 + i) * h })), now });
assert.match(many.detail, /9 open sessions .*an unnamed session .*, …\.$/);
console.log("all passed");
