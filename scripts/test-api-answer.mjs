import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/apiAnswer.ts: a page reading an answer from a machine that may run older code.
// Run: node --experimental-strip-types scripts/test-api-answer.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { answerFrom, readAnswer } = await import(pathToFileURL(path.join(here, "..", "lib", "apiAnswer.ts")).href);
const PAGE = '<!DOCTYPE html><html><head><title>404: This page could not be found.</title></head><body>…</body></html>';

// data passes through untouched
assert.deepEqual(answerFrom(200, '{"accounts":[],"home":{"label":"Legion7"}}', "the email agent"), { accounts: [], home: { label: "Legion7" } });
// a JSON error stays the route's own words, also on a JSON 404
assert.deepEqual(answerFrom(502, '{"error":"Legion7 doesn\'t have the email agent yet"}', "x"), { error: "Legion7 doesn't have the email agent yet" });
assert.deepEqual(answerFrom(404, '{"error":"That session isn\'t on this machine."}', "x"), { error: "That session isn't on this machine." });
// a failed status with JSON but no error gets one
assert.equal(answerFrom(500, '{"ok":false}', "x").error, "failed (500)");
// the bug (2026-12-11): the machine answering the page has no such route, Next sends its whole 404 page
const old = answerFrom(404, PAGE, "the email agent").error;
assert.match(old, /older version of Daedalus without the email agent/);
assert.match(old, /Fleet → Versions/);
assert.doesNotMatch(old, /DOCTYPE|JSON|Unexpected token/);
// a web page instead of data on another status: plain words, never the page
const bad = answerFrom(502, PAGE, "x").error;
assert.match(bad, /web page instead of data/);
assert.doesNotMatch(bad, /DOCTYPE/);
assert.match(answerFrom(200, PAGE, "x").error, /web page instead of data/);
assert.match(answerFrom(503, "", "x").error, /No usable answer came back \(503\)/);
// a short plain-text 4xx is shown, capped
assert.equal(answerFrom(403, "Forbidden", "x").error, "Forbidden");
assert.equal(answerFrom(400, "y".repeat(500), "x").error.length, 300);
// an array or plain string that parses is not an answer object
assert.match(answerFrom(200, "[1,2]", "x").error, /wasn't data/);
// readAnswer: network failures become an error answer, never a throw
assert.match((await readAnswer(Promise.reject(new TypeError("Failed to fetch")), "x")).error, /No answer: Failed to fetch/);
assert.match((await readAnswer(new Response(PAGE, { status: 404 }), "the website watcher")).error, /without the website watcher/);
assert.deepEqual(await readAnswer(new Response('{"a":1}'), "x"), { a: 1 });
console.log("ok - api answers from older machines read as plain words");
