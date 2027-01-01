import assert from "node:assert/strict";
import { JUMP_MIN, isPart, longEnough, partAt, partLabel, partOfLink, partsOf, sameParts } from "../lib/pageJumpRules.ts";

// Rule 260: "On this page". Which panels are listed, what they are called, and which one is being read.
// Run: node --experimental-strip-types scripts/test-page-jump.mjs
const six = ["Machines", "Versions", "Setup", "Accounts", "Wake", "Remote"].map((t) => ({ id: t.toLowerCase(), title: t }));

// ── names
assert.equal(partLabel("Versions · 6 behind"), "Versions", "what is counted changes; the name doesn't");
assert.equal(partLabel("  Wake &\n power   cuts "), "Wake & power cuts");
assert.ok(partLabel("x".repeat(90)).length <= 48);

// ── which parts
assert.equal(partsOf(six).length, JUMP_MIN);
assert.deepEqual(partsOf(six.slice(1)), [], "a short page is quicker scrolled");
assert.deepEqual(partsOf([...six, { id: "setup", title: "Setup again" }]).map((p) => p.id), six.map((p) => p.id), "one address once");
assert.equal(partsOf([...six, { id: "", title: "No address" }, { id: "x", title: "   " }]).length, 6, "nameless or nowhere: left out");

// ── a column in a row is not a part
assert.equal(isPart(900, 900), true);
assert.equal(isPart(440, 900), true, "two side by side are still parts");
assert.equal(isPart(170, 900), false, "one of five columns");
assert.equal(isPart(380, 400), true, "on a phone the columns stand under each other");
assert.equal(isPart(170, 0), true, "a width nobody could read hides nothing");

// ── long enough, and it stays
assert.equal(longEnough(2700, 900, false), true);
assert.equal(longEnough(2000, 900, false), false);
assert.equal(longEnough(2000, 900, true), true, "once shown it isn't taken away by a page that loads shorter");
assert.equal(longEnough(5000, 0, false), false);

// ── drawn again only when it changed
assert.equal(sameParts(partsOf(six), partsOf(six.map((x) => ({ ...x, title: `${x.title} · 3` })))), true);
assert.equal(sameParts(partsOf(six), partsOf([...six].reverse())), false);

// ── a link to a part of the page that is open already
const HERE = "http://127.0.0.1:3000/fleet?x=1#versions";
assert.equal(partOfLink("/fleet#versions", HERE), "versions", "the address it has already: nobody is told of a change");
assert.equal(partOfLink("#wake-power-cuts", HERE), "wake-power-cuts");
assert.equal(partOfLink("/fleet", HERE), null);
assert.equal(partOfLink("/settings#versions", HERE), null, "another page opens its own");
assert.equal(partOfLink("https://example.com/fleet#versions", HERE), null);
assert.equal(partOfLink("http://[", HERE), null);

// ── where the reader is
assert.equal(partAt([], 140, false), -1);
assert.equal(partAt([300, 900, 1500], 140, false), 0, "above the first: the first");
assert.equal(partAt([-700, 120, 800], 140, false), 1);
assert.equal(partAt([-700, 120, 800], 140, true), 2, "at the end of the page: the last, however short it is");
assert.equal(partAt([-700, Infinity, 100], 140, false), 2, "a part that has gone is skipped");
console.log("ok page jump");
