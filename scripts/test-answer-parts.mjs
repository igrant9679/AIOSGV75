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

// ─── rule 386: an Autopilot run stands once in a page's answer, and without the lines of what it got done ───
const V = await import("../lib/autopilotViewRules.ts");
const T0 = 1_800_000_000_000;
const turns = Array.from({ length: 17 }, (_, i) => ({ turn: i + 1, at: T0 + i * 60_000, text: `The cart is faster now, step ${i + 1}.`, steps: [`Cart ${i + 1}: fewer looks`, `Cart ${i + 1}: its test`], made: 2 }));
const pilot = (more = {}) => ({ id: "ap-abcd12", host: "PC1", label: "Kitchen PC", key: "claude:aaaaaaaa", tool: "claude", folder: "C:\\shop", title: "Shop", goal: "", until: { live: false }, state: "running", turns: 18, maxTurns: 30, maxHours: 4, startedAt: T0, did: turns, forMe: [{ id: "f-abcd1", text: "Which price?", at: T0 }], tests: undefined, sofar: { said: { at: T0 + 9e6, text: "The till is next." }, steps: [{ at: T0 + 9e6, text: "Till: one price" }] }, log: [{ at: T0, text: "Started: x." }], ...more });
const whole = pilot();
const light = V.lightRun(whole);
assert.deepEqual([light.did, light.log, light.sofar], [[], [], { said: { at: T0 + 9e6, text: "The till is next." }, steps: [] }], "the words it wrote last stay, they stand on the card");
assert.deepEqual(light.story, { lines: V.pilotStory(whole).length, done: 35, at: T0 + 9e6 });
assert.equal(V.pilotDone(light), V.pilotDone(whole), "the card says the same number");
assert.deepEqual(light.forMe, whole.forMe);
assert.equal(V.lightRun(light), light);
assert.deepEqual(V.lightRun(pilot({ did: [], log: [], sofar: undefined })).story, { lines: 0, done: 0, at: 0 });
assert.equal("sofar" in V.lightRun(pilot({ did: [], sofar: undefined })) && V.lightRun(pilot({ did: [], sofar: undefined })).sofar !== undefined, false);

// the cards name it; on the page each has it again
const over = pilot({ id: "ap-over34", state: "done", host: "PC2" });
const cards = [{ id: "a", pilot: whole }, { id: "b" }, { id: "c", pilot: over }];
const named = V.nameRuns(cards, [whole]);
assert.deepEqual(named[0].pilot, { id: "ap-abcd12", host: "PC1" });
assert.equal(named[1], cards[1], "what has no run is left as it is");
assert.equal(named[2].pilot.story.done, 35, "one that isn't among the runs (it is over) stays with its card, light as well");
assert.equal(cards[0].pilot, whole, "the Board's own list isn't changed");
const back = V.putRuns(named, [light]);
assert.equal(back[0].pilot, light);
assert.equal(back[2], named[2]);
assert.deepEqual(V.nameRuns([{ id: "a", pilot: whole }], [pilot({ host: "PC2" })])[0].pilot.story.done, 35, "the same id on another machine is another run");
// an older machine sends the cards with their runs, and no names
assert.deepEqual(V.putRuns(cards, [whole]), cards);
assert.deepEqual(V.putRuns(cards, undefined), cards);

// over the wire: a turn more makes the runs travel, not the cards; whoever sends no `have` gets everything as before
const answer = (have, r) => answerParts(new Request(have === null ? "http://x/api/inbox" : `http://x${withHave("/api/inbox", haveOf(have))}`), have === null ? { waiting: [{ id: "a", pilot: r }], pilots: [r] } : { waiting: V.nameRuns([{ id: "a", pilot: r }], [r]), pilots: [V.lightRun(r)] }).text();
assert.deepEqual(JSON.parse(await answer(null, whole)), JSON.parse(JSON.stringify({ waiting: [{ id: "a", pilot: whole }], pilots: [whole] })));
let page = mergeParts(null, JSON.parse(await answer({}, whole)));
const later = pilot({ turns: 19, did: [...turns, { turn: 18, at: T0 + 99e5, text: "The till has one price.", made: 1 }] });
const news = JSON.parse(await answer(page, later));
assert.deepEqual(Object.keys(news).sort(), ["_parts", "pilots"]);
page = mergeParts(page, news);
assert.deepEqual([V.putRuns(page.waiting, page.pilots)[0].pilot.turns, page.pilots[0].story.at], [19, T0 + 99e5]);
assert.ok((await answer({}, whole)).length * 4 < (await answer(null, whole)).length, "the first look is a fraction of it too");

// opened: the run must know at least what the page counts already
assert.equal(V.tellsStory(whole, "ap-abcd12", "PC1", light.story.at), true);
assert.equal(V.tellsStory(whole, "ap-abcd12", "PC1", T0 + 99e5), false, "the list is a minute old: its machine is asked");
assert.equal(V.tellsStory(later, "ap-abcd12", null, T0 + 99e5), true);
assert.deepEqual([V.tellsStory(whole, "ap-abcd12", "PC2"), V.tellsStory(whole, "ap-other1", "PC1"), V.tellsStory(undefined, "ap-abcd12")], [false, false, false]);

// two looks at a time: nobody asks twice, and the later one counts, but for one that waited for a new list
const { looker } = await import("../lib/answerPartsRules.ts");
{
  const waits = [];
  const keep = looker();
  const start = (newest) => keep((have) => new Promise((done) => waits.push({ have, give: (body) => done(partsOf(have, body, tag)) })), newest);
  const first = start();
  waits[0].give({ list: ["a", "b"], at: 1 });
  const one = await first;
  assert.deepEqual(plain(one), { list: ["a", "b"], at: 1 });
  const fresh = start(true), tick = start();
  waits[2].give({ list: ["a", "b"], at: 2 });
  assert.deepEqual(plain(await tick), { list: ["a", "b"], at: 2 }, "the routine look came first, with the list as it was");
  waits[1].give({ list: ["b"], at: 3 });
  assert.deepEqual(plain(await fresh), { list: ["b"], at: 3 }, "the new list counts all the same");
  assert.equal(waits.length, 3, "and it was asked for once");
  const slow = start(), quick = start();
  waits[4].give({ list: ["b", "c"], at: 5 });
  const now = await quick;
  waits[3].give({ list: ["b"], at: 4 });
  assert.equal(await slow, now, "one that was asked for earlier and comes later changes nothing");
  const bad = start();
  waits[5].give({ error: "No." });
  assert.deepEqual(await bad, { error: "No." });
  const same = start();
  waits[6].give({ list: ["b", "c"], at: 5 });
  assert.equal(await same, now, "nothing new: the very same object, also after an error");
}

// by the minute the brief is the same text: `since` is all that moved
const { briefFrom, BRIEF_HOURS } = await import("../lib/inboxRules.ts");
const since = (now) => Math.floor(now / 60_000) * 60_000 - BRIEF_HOURS * 3600e3;
const list = { items: [{ id: "x", state: "done", kindLabel: "Session", title: "The barn", machine: "Kitchen PC", at: T0 - 3600e3 }], machines: [] };
assert.deepEqual(briefFrom(list, T0 + 10_000, since(T0 + 10_000)), briefFrom(list, T0 + 20_000, since(T0 + 20_000)));
assert.equal(briefFrom(list, T0 + 10_000, since(T0 + 10_000)).finished.length, 1);

console.log("answer-parts: ok");
