import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/inventoryRules.ts: the session / chat inventory's filters and summary. Run: node scripts/test-inventory.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "inventoryRules.ts")).href);

const now = Date.parse("2026-11-30T12:00:00Z");
const DAY = 86_400_000;

// durations
assert.equal(R.agoFrom("180", now), now - 180 * DAY);
assert.equal(R.agoFrom("2w", now), now - 14 * DAY);
assert.equal(new Date(R.agoFrom("6m", now)).toISOString().slice(0, 10), "2026-05-30");
assert.equal(new Date(R.agoFrom("1y", now)).toISOString().slice(0, 10), "2025-11-30");
assert.equal(R.agoFrom("soon", now), undefined);
assert.equal(R.dateFrom("2026-05-30"), Date.parse("2026-05-30T00:00:00Z"));

// parsing
let q = R.parseInventoryQuery(new URLSearchParams("idle=6m"), now);
assert.equal(q.kind, "all");
assert.equal(q.sort, "oldest", "a dormant question lists the oldest first");
assert.equal(q.limit, 200);
q = R.parseInventoryQuery(new URLSearchParams("idleDays=30&kind=sessions&machine=Legion,raider&tool=claude&limit=99999"), now);
assert.equal(q.lastBefore, now - 30 * DAY);
assert.equal(q.kind, "sessions");
assert.deepEqual(q.machines, ["legion", "raider"]);
assert.equal(q.limit, 5000);
q = R.parseInventoryQuery(new URLSearchParams("active=7d"), now);
assert.equal(q.sort, "newest");
assert.equal(q.lastAfter, now - 7 * DAY);

// the query travels to another machine and comes back the same
const q1 = R.parseInventoryQuery(new URLSearchParams("idle=6m&tool=codex&q=qlik"), now);
const q2 = R.parseInventoryQuery(new URLSearchParams(R.queryParams(q1)), now);
assert.equal(q2.lastBefore, q1.lastBefore);
assert.deepEqual(q2.tools, ["codex"]);
assert.equal(q2.q, "qlik");

// filters
const row = (o) => ({ kind: "session", machine: "IdrisLegion7", tool: "claude", project: "usip", title: "Fix login", last: now - 200 * DAY, started: now - 210 * DAY, turns: 3, ...o });
const dormant = R.parseInventoryQuery(new URLSearchParams("idle=6m"), now);
assert.equal(R.rowMatches(row(), dormant), true);
assert.equal(R.rowMatches(row({ last: now - DAY }), dormant), false);
assert.equal(R.rowMatches(row({ kind: "chat" }), R.parseInventoryQuery(new URLSearchParams("kind=sessions"), now)), false);
assert.equal(R.rowMatches(row(), R.parseInventoryQuery(new URLSearchParams("machine=legion"), now)), true);
assert.equal(R.rowMatches(row(), R.parseInventoryQuery(new URLSearchParams("machine=sabine"), now)), false);
assert.equal(R.rowMatches(row({ machine: "WIN-AI3" }), R.parseInventoryQuery(new URLSearchParams("machine=nucbox"), now), "NUCBOX_M7_Ultra"), true, "the computer name matches too");
assert.equal(R.rowMatches(row(), R.parseInventoryQuery(new URLSearchParams("q=LOGIN"), now)), true);
assert.equal(R.rowMatches(row(), R.parseInventoryQuery(new URLSearchParams("tool=codex"), now)), false);

// one session on two machines counts once, the later copy
const d = R.dedupe([row({ key: "claude:a", machine: "A", last: 5 }), row({ key: "claude:a", machine: "B", last: 9 }), row({ kind: "chat", key: undefined })]);
assert.equal(d.length, 2);
assert.equal(d.find((r) => r.key === "claude:a").machine, "B");

// summary: counts over everything, rows capped, oldest first
const rows = Array.from({ length: 7 }, (_, i) => row({ machine: i < 4 ? "A" : "B", last: now - (300 - i) * DAY, title: `t${i}` }));
const s = R.summarize(rows, { ...dormant, limit: 3 });
assert.equal(s.matched, 7);
assert.equal(s.notShown, 4);
assert.deepEqual(s.byMachine, { A: 4, B: 3 });
assert.equal(s.rows.length, 3);
assert.equal(s.rows[0][4], "t0", "oldest first");
assert.equal(s.columns[5], "lastActive");
assert.match(R.describeQuery(dormant), /last active before 2026-05-30/);

// notes (rule 66): words across title, project and note, every one; open=1; the note and "gone" in the rows
const noted = row({ title: "Backup fix", summary: "Cleared the OneDrive path error on WIN-AI3", open: ["check Area51"], gone: true });
assert.equal(R.rowMatches(noted, R.parseInventoryQuery(new URLSearchParams("q=onedrive area51"), now)), true);
assert.equal(R.rowMatches(noted, R.parseInventoryQuery(new URLSearchParams("q=onedrive qlik"), now)), false);
assert.equal(R.rowMatches(row(), R.parseInventoryQuery(new URLSearchParams("open=1"), now)), false);
assert.equal(R.rowMatches(noted, R.parseInventoryQuery(new URLSearchParams("open=1"), now)), true);
assert.match(R.queryParams(R.parseInventoryQuery(new URLSearchParams("open=1"), now)), /open=1/, "passed on to the machines asked");
const ns = R.summarize([noted], { ...R.parseInventoryQuery(new URLSearchParams(""), now) });
assert.deepEqual(ns.columns.slice(-2), ["summary", "open"]);
assert.match(ns.rows[0][4], /no longer on the machine/);
assert.equal(ns.rows[0][9], "check Area51");

console.log("inventory rules: all passed");
