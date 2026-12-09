import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/reachRules.ts: why another machine can't be reached, in words the owner can act on.
// Run: node --experimental-strip-types scripts/test-reach.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { unreachableWords } = await import(pathToFileURL(path.join(here, "..", "lib", "reachRules.ts")).href);
const f = (x) => ({ label: "Area51", online: true, onFront: true, selfOnFront: true, reason: "Off-LAN or no LAN address known", ...x });

// off: nothing else matters
assert.match(unreachableWords(f({ online: false })), /switched off or not answering/);
assert.match(unreachableWords(f({ online: false, onFront: false, reason: "fetch failed" })), /switched off/);
// on, away, never given the web front connection (Area51, 2026-12-05)
const away = unreachableWords(f({ onFront: false }));
assert.match(away, /away from your home network and not connected to the web front/);
assert.match(away, /Fleet → Web front/);
assert.match(away, /by itself the next time it is on the home network/);
// on, away, on the front, but THIS machine isn't
assert.match(unreachableWords(f({ selfOnFront: false })), /this machine isn't connected to the web front/);
// both on the front and it still failed: say what the link said
const both = unreachableWords(f({ reason: "Off-LAN or no LAN address known; through the web front: timed out" }));
assert.match(both, /can't be reached right now \(Off-LAN or no LAN address known; through the web front: timed out\)/);
// on the home network and not answering: the reason, and that it is on
const lan = unreachableWords(f({ onFront: false, reason: "fetch failed" }));
assert.match(lan, /can't be reached right now \(fetch failed\)/);
assert.match(lan, /It is on/);
assert.equal(/web front/.test(lan), false, "a home-network failure is not about the web front");
// a long or multi-line reason is cut and flattened
const long = unreachableWords(f({ onFront: false, reason: "a\nb " + "x".repeat(500) }));
assert.equal(long.includes("\n"), false);
assert.ok(long.length < 330);
console.log("ok - off, away without the web front, this machine not on it, and a plain failure each say what to do");

// rule 132: an error answer about a job is its end only when it really is
const { jobAnswerFinal, LOST_JOB_GRACE_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "reachRules.ts")).href);
assert.equal(jobAnswerFinal(404, false, 4 * 60_000), false, "Legion7, 2026-12-09: the request had joined its own update");
assert.equal(jobAnswerFinal(404, false, LOST_JOB_GRACE_MS + 1), true, "unknown for 15 minutes: lost");
assert.equal(jobAnswerFinal(503, false, 3 * 60 * 60_000), false, "ask again, however old");
assert.equal(jobAnswerFinal(400, true, 0), false, "its build is being replaced");
assert.equal(jobAnswerFinal(400, false, 0), true, "a real refusal");
assert.equal(jobAnswerFinal(undefined, false, 0), true);
console.log("ok - unknown job and ask-again are not a job's end (rule 132)");
console.log("all passed");
