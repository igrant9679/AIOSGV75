import assert from "node:assert/strict";
import crypto from "node:crypto";
import { registerHooks } from "node:module";

// Rule 286: a page that looks again gets only the parts that changed.
// Run: node --experimental-strip-types scripts/test-answer-parts.mjs
registerHooks({ resolve: (s, c, next) => next(s.startsWith("./") && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { partsOf, haveOf, withHave, mergeParts, readHave } = await import("../lib/answerPartsRules.ts");
const { answerParts } = await import("../lib/answerParts.ts");
const { runForPage } = await import("../lib/teamsUpdatesRules.ts");
const tag = (t) => crypto.createHash("sha1").update(t).digest("base64url").slice(0, 12);

const server = { tasks: [{ id: 1, title: "One" }, { id: 2, title: "Two" }], places: { a: [1] }, levelup: { at: 1 }, home: null, note: undefined };
/** one look of a page, as over the wire */
const look = async (have, api = "/api/work") => {
  const res = answerParts(new Request(`http://x${withHave(api, haveOf(have))}`), structuredClone(server));
  const text = await res.text();
  return { text, v: mergeParts(have, JSON.parse(text)) };
};
const plain = (v) => {
  const { _parts, ...rest } = v;
  return rest;
};

// who doesn't know parts gets the very same answer as before
assert.deepEqual(await answerParts(new Request("http://x/api/work"), server).json(), JSON.parse(JSON.stringify(server)));
assert.deepEqual(partsOf(null, server, tag), server);

// the first look is whole, the second one small, and the page keeps the same object
let { v } = await look(null);
assert.deepEqual(plain(v), JSON.parse(JSON.stringify(server)));
let again = await look(v);
assert.equal(again.v, v, "nothing changed: the very same object");
assert.deepEqual(Object.keys(JSON.parse(again.text)), ["_parts"]);

// one part changed: only that one travels, the others keep their place in memory
server.levelup = { at: 2 };
again = await look(v);
assert.deepEqual(Object.keys(JSON.parse(again.text)).sort(), ["_parts", "levelup"]);
assert.equal(again.v.tasks, v.tasks);
assert.deepEqual(again.v.levelup, { at: 2 });
v = again.v;

// a part that goes, one that comes, one that becomes null
delete server.places;
server.bots = ["x"];
server.levelup = null;
v = (await look(v)).v;
assert.deepEqual(plain(v), { tasks: server.tasks, bots: ["x"], levelup: null, home: null });
assert.equal((await look(v)).v, v);

// an error is told whole, and what the page has is still good for the next look
const err = answerParts(new Request("http://x/api/work?have=tasks:abcdefgh"), { error: "No.", home: 1 });
assert.deepEqual(await err.json(), { error: "No.", home: 1 });
assert.equal((await look(v)).v, v);

// a server that doesn't know parts (an older machine): its answer is the answer, and the next look asks for everything
const old = mergeParts(v, { tasks: [] });
assert.deepEqual(old, { tasks: [] });
assert.equal(haveOf(old), "");
// a page that lost its object gets no holes: with nothing to add to, it takes what came (the hook asks with nothing then)
assert.deepEqual(plain((await look({ tasks: [] })).v), JSON.parse(JSON.stringify(server)));

// an address with a query keeps it; nonsense in `have` is nothing
assert.match(withHave("/api/tester?machine=B", "a:12345678"), /^\/api\/tester\?machine=B&have=a%3A12345678$/);
assert.deepEqual(readHave("a:12345678,__proto__,b:<x>,c,:x,d:123"), { a: "12345678" });
assert.deepEqual(Object.keys(partsOf("constructor:12345678", { a: 1 }, tag)).sort(), ["_parts", "a"]);

// a finished update as the page needs it; what is open, and a question, stays whole
const commits = Array.from({ length: 45 }, (_, i) => ({ sha: `${i}`.padStart(40, "a"), title: `Change ${i}`, date: i }));
const run = { id: "r", kind: "update", state: "posted", commits, text: "words", html: "<p>words</p>", link: "l" };
const small = runForPage(run);
assert.equal(small.commits.length + small.moreCommits, 45);
assert.equal(small.commits[0].sha.length, 7);
assert.ok(!("text" in small) && !("html" in small) && small.link === "l");
assert.equal(run.text, "words", "the register itself keeps everything");
for (const keep of [{ ...run, state: "drafted" }, { ...run, state: "approved" }, { ...run, state: "posting" }, { ...run, kind: "question" }]) assert.equal(runForPage(keep), keep);
assert.equal(runForPage({ ...run, commits: commits.slice(0, 3) }).moreCommits, undefined);
console.log("answer-parts: ok");
