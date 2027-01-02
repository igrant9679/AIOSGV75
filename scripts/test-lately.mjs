/** Rule 371: the Overview's "Lately" and a version as a person reads it. node --experimental-transform-types scripts/test-lately.mjs */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { lately, latelySays } = await import("../lib/latelyRules.ts");
const { plainVersion } = await import("../lib/agentVersion.ts");

const now = new Date(2027, 0, 5, 16, 0).getTime();
const min = 60e3;
let n = 0;
const ev = (key, kind, ago, message = "", more = {}) => ({ id: `ev-${++n}`, kind, key: `claude:${key}`, title: `The ${key}`, hostLabel: "Office PC", message, ts: now - ago * min, ...more });
const at = (ts) => `-${Math.round((now - ts) / min)}`;

// newest first, and what one session did in a row is one line
const rows = lately([ev("shop", "finished", 90, "Third."), ev("shop", "finished", 30, "**Done.** See `till.ts`.\nAnd the bell."), ev("barn", "finished", 120, "Hens fed."), ev("shop", "finished", 60), ev("shop", "finished", 200, "Older.")], now);
assert.deepEqual(rows.map((r) => [r.title, r.turns, at(r.at), at(r.since)]), [["The shop", 3, "-30", "-90"], ["The barn", 1, "-120", "-120"], ["The shop", 1, "-200", "-200"]]);
assert.equal(rows[0].text, "Done. See till.ts. And the bell.", "no raw signs, on one line");
assert.equal(latelySays(rows[0], at), "finished 3 turns since -90");
assert.equal(latelySays(rows[1], at), "finished a turn");

// closed after its work: one line, with the words of its last turn
const shut = lately([ev("shop", "ended", 5, "Closed (other)"), ev("shop", "finished", 10, "The till works."), ev("shop", "finished", 50, "The bell.")], now);
assert.equal(shut.length, 1);
assert.equal(shut[0].text, "The till works.", "“Closed (other)” says no more than the line");
assert.equal(latelySays(shut[0], at), "was closed, after 2 turns since -50");
assert.deepEqual(lately([ev("shop", "ended", 5, "Session ended."), ev("barn", "ended", 9, "Closed (clear)")], now), [], "a window closed, and nothing it did in sight: no news");
assert.equal(latelySays(lately([ev("shop", "ended", 5), ev("shop", "finished", 9, "Yes.")], now)[0], at), "was closed, after a turn");

const over = lately([ev("shop", "finished", 5, "New."), ev("barn", "ended", 7, "Closed (other)"), ev("shop", "finished", 20, "Old.")], now);
assert.deepEqual(over.map((r) => [r.title, r.turns, at(r.since), r.text]), [["The shop", 2, "-20", "New."]], "what stood between two lines of one session is no news: one line");

// a question keeps its own words, and is no turn
const asks = lately([ev("shop", "waiting", 2, "Which colour?"), ev("shop", "finished", 20, "Painted.")], now);
assert.deepEqual([asks[0].kind, asks[0].text, latelySays(asks[0], at)], ["waiting", "Which colour?", "asked you something"]);

// …but not everything that waits is a question, and a turn that was stopped isn't finished
const first = (...list) => { const r = lately(list, now)[0]; return [latelySays(r, at), r.text]; };
assert.deepEqual(first(ev("shop", "waiting", 2, "test: the till rings twice", { ask: "check" }), ev("shop", "finished", 9, "Painted.")), ["has a check that failed", "test: the till rings twice"]);
assert.deepEqual(first(ev("shop", "finished", 2, `The "test" check passes again.`), ev("shop", "finished", 9, "Painted.")), ["has a check that passes again", `The "test" check passes again.`]);
assert.equal(latelySays(lately([ev("shop", "finished", 2, "Rung."), ev("shop", "finished", 5, `The "test" check passes again.`), ev("shop", "finished", 9, "Painted.")], now)[0], at), "finished 2 turns since -9", "a check is no turn");
assert.deepEqual(first(ev("shop", "waiting", 2, "It stopped with an error: you have reached your usage limit", { ask: "action" })), ["stopped with an error", "It stopped with an error: you have reached your usage limit"]);
assert.equal(first(ev("shop", "waiting", 2, "Sign in to the till, please.", { ask: "sign-in" }))[0], "needs you to sign in");
assert.equal(first(ev("shop", "finished", 2, "Stopped before it was done."))[0], "was stopped");
assert.equal(first(ev("shop", "finished", 2, "Stopped before it was done."), ev("shop", "finished", 9, "B."), ev("shop", "finished", 30, "A."))[0], "was stopped, after 2 turns since -30");

// many windows closed since don't push out what was done before
assert.deepEqual(lately([...Array.from({ length: 45 }, (_, i) => ev(`w${i}`, "ended", i, "Closed (other)")), ev("shop", "finished", 60, "Done.")], now).map((r) => r.title), ["The shop"]);

// the same event twice (here and from the vault), a clock ahead, one without a session, and the most there are
const twice = ev("shop", "finished", 3, "Once.");
assert.equal(lately([twice, { ...twice }], now)[0].turns, 1);
assert.equal(lately([ev("shop", "finished", -4, "Ahead.")], now)[0].at, now);
assert.deepEqual(lately([ev("", "finished", 3, "x", { key: "" })], now), []);
assert.equal(lately(Array.from({ length: 90 }, (_, i) => ev(`s${i}`, "finished", i)), now).length, 40);
assert.deepEqual(lately([], now), []);

assert.equal(plainVersion("Hermes Agent v0.23.6+1810.g0df7a0a (2026.9.24) · stable · local 0df7a0ab0d2b\nmore"), "Hermes Agent v0.23.6 (2026.9.24)");
assert.equal(plainVersion("OpenClaw 2026.7.1 (2d2ddc4)"), "OpenClaw 2026.7.1");
assert.equal(plainVersion("codex-cli 0.180.0"), "codex-cli 0.180.0");
assert.equal(plainVersion("2.1.332 (Claude Code)"), "2.1.332 (Claude Code)", "a name in brackets stays");
assert.equal(plainVersion("tool 1.0 (20260924)"), "tool 1.0 (20260924)", "a date is no commit");
assert.equal(plainVersion(""), "");

// what a page says by itself when it opens is no event
const store = fs.readFileSync("components/store.tsx", "utf8");
assert.ok(!/Telemetry link|bridge online|vault linked/.test(store));
assert.ok(/prev === undefined && a\.available\) continue/.test(store));
console.log("ok: Lately and versions");
