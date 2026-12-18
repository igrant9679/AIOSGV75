import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/backgroundRules.ts (rule 188): Full / Gentle / Light background work. Run: node scripts/test-background.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "backgroundRules.ts")).href);

// 1. stored files, old and new
assert.deepEqual(R.cleanBg(null), { level: "full", from: 1, to: 6, quietCpu: 40 });
assert.equal(R.cleanBg({ on: true }).level, "light", "rule 130's file still means light");
assert.equal(R.cleanBg({ on: false }).level, "full");
assert.deepEqual(R.cleanBg({ level: "gentle", from: 23, to: 5, quietCpu: 200 }), { level: "gentle", from: 23, to: 5, quietCpu: 90 });
assert.equal(R.cleanBg({ level: "gentle", from: 3, to: 3 }).to, 8, "an empty window becomes five hours");
assert.equal(R.cleanBg({ level: "nonsense", from: 99 }).from, 1);
console.log("ok - stored settings, old and new");

// 2. the window, wrapping midnight
const w = { from: 1, to: 6 };
assert.equal(R.inWindow(w, 1), true);
assert.equal(R.inWindow(w, 5), true);
assert.equal(R.inWindow(w, 6), false);
assert.equal(R.inWindow(w, 0), false);
const wrap = { from: 22, to: 5 };
assert.equal(R.inWindow(wrap, 23), true);
assert.equal(R.inWindow(wrap, 2), true);
assert.equal(R.inWindow(wrap, 12), false);
console.log("ok - the night window, including one across midnight");

// 3. may heavy work run?
const g = R.cleanBg({ level: "gentle" });
assert.equal(R.heavyAllowed(g, 3, 99).ok, true, "night: whatever the processor");
assert.equal(R.heavyAllowed(g, 14, 25).ok, true, "day, quiet processor");
assert.match(R.heavyAllowed(g, 14, 25).why, /quiet \(25%\)/);
assert.equal(R.heavyAllowed(g, 14, 40).ok, false, "at the line counts as busy");
assert.equal(R.heavyAllowed(g, 14, undefined).ok, false, "unknown is not quiet");
assert.equal(R.heavyAllowed(R.cleanBg({ level: "full" }), 14, 99).ok, true);
assert.equal(R.heavyAllowed(R.cleanBg({ level: "light" }), 3, 5).ok, false, "light: never, even at night");
console.log("ok - heavy work: night or a quiet processor on gentle, never on light, always on full");

// 4. the slower pace
assert.equal(R.slowNow(g, 14), true);
assert.equal(R.slowNow(g, 3), false);
assert.equal(R.slowNow(R.cleanBg({ level: "light" }), 3), true);
assert.equal(R.slowNow(R.cleanBg({ level: "full" }), 14), false);
console.log("ok - load checks and sharing slow down outside the window");

// 5. the setup target travels as a name
assert.equal(R.gentleTarget({ from: 1, to: 6, quietCpu: 40 }), "night-01-06-40");
assert.match(R.gentleTarget({ from: 1, to: 6, quietCpu: 40 }), /^[\w@.:-]{1,100}$/, "rule 33's name pattern");
assert.deepEqual(R.parseGentleTarget("night-23-05-30"), { level: "gentle", from: 23, to: 5, quietCpu: 30 });
assert.deepEqual(R.parseGentleTarget("daedalus"), { level: "gentle", from: 1, to: 6, quietCpu: 40 });
for (const bad of ["night-24-05-30", "night-05-05-30", "night-01-06-05", "night-01-06-95", "night-1-6-40", "nightly", "night-01-06-40; rm"]) assert.equal(R.parseGentleTarget(bad), null, bad);
console.log("ok - the Gentle target is checked on arrival");

// 6. words
assert.match(R.windowText({ from: 0, to: 6 }), /^12 AM to 6 AM$/);
assert.match(R.windowText({ from: 22, to: 13 }), /^10 PM to 1 PM$/);
assert.match(R.bgReply(g), /run from 1 AM to 6 AM, and during the day only while the processor is under 40%/);
assert.match(R.bgReply(R.cleanBg({ level: "light" })), /Light mode is on/);
assert.match(R.bgReply(R.cleanBg({})), /back to full/);
console.log("ok - what the setup job says");

console.log("\n6 tests passed");
