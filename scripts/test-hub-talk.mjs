// node --experimental-transform-types scripts/test-hub-talk.mjs : the Hub's conversation outlives the page (rule 385)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";

registerHooks({ resolve: (x, c, next) => next(/^\.\.?\//.test(x) && !/\.\w+$/.test(x) ? `${x}.ts` : x, c) });
const { ANSWER_LOOKS, HERMES_MS, TALK_MS, TEXT_MOST, TURNS_MOST, WAITS_MS, askedFor, brokeSays, cardSays, fromHistory, goesOn, loose, openTalk, packTalk, patchFor, stillOn } = await import("../lib/hubTalkRules.ts");
const words = await import("../lib/keptWords.ts");

const now = 1_900_000_000_000;
const you = (text, more = {}) => ({ who: "you", text, ...more });
const mc = (text, more = {}) => ({ who: "mc", text, ...more });
const job = (status, more = {}) => ({ id: "j1", machine: "Attic PC", status, ...more });
const door = { who: "Hermes", label: "Attic PC", on: "ATTIC/default", from: now - 5000 };

// what is put away comes back as it was, with the talk Hermes is in
{
  const t = { turns: [you("Which hens lay?", { hid: "h1" }), mc("Three of them.", { hid: "h1", via: "Hermes on Attic PC" })], hermes: { sid: "s-1", on: "ATTIC/default", at: now - 60_000 } };
  assert.deepEqual(openTalk({ text: packTalk(t), at: now - 60_000 }, now), t);
  assert.equal(packTalk({ turns: [] }), "", "an empty one takes its place on the shelf away");
  assert.equal(packTalk({ turns: [], hermes: t.hermes }), "");
}
// an hour after the last word it is over; while a machine still works for it, a day
{
  const talk = [you("Which hens lay?"), mc("Three.")];
  assert.equal(stillOn(talk, now - TALK_MS + 1000, now), true);
  assert.equal(stillOn(talk, now - TALK_MS, now), false);
  assert.equal(stillOn([], now, now), false);
  const busy = [you("Mend the roof"), mc("Started on Attic PC.", { job: job("running") })];
  assert.equal(stillOn(busy, now - 5 * TALK_MS, now), true);
  assert.equal(stillOn(busy, now - WAITS_MS, now), false);
  assert.equal(stillOn([you("x"), mc("Done", { job: job("done") })], now - 5 * TALK_MS, now), false);
  const group = (...st) => [you("x"), mc("Sent", { group: { id: "g", items: st.map((status, i) => ({ jobId: `g${i}`, machine: "Attic PC", status })) } })];
  assert.equal(stillOn(group("done", "running"), now - 5 * TALK_MS, now), true);
  assert.equal(stillOn(group("done", "error"), now - 5 * TALK_MS, now), false);
  assert.equal(openTalk({ text: packTalk({ turns: talk }), at: now - 2 * TALK_MS }, now), null);
}
// a shelf isn't a library: so many turns, so much of each, and it says where the rest is
{
  const many = Array.from({ length: TURNS_MOST + 8 }, (_, i) => (i % 2 ? mc(`a${i}`) : you(`q${i}`)));
  const back = openTalk({ text: packTalk({ turns: many, gone: 4 }), at: now }, now);
  assert.equal(back.turns.length, TURNS_MOST);
  assert.equal(back.turns.at(-1).text, many.at(-1).text);
  assert.equal(back.gone, 12);
  const long = openTalk({ text: packTalk({ turns: [you("q"), mc("x".repeat(TEXT_MOST + 5))] }), at: now }, now);
  assert.match(long.turns[1].text, /Recent questions/);
  assert.ok(long.turns[1].text.length < TEXT_MOST + 100);
}
// whatever else stands there is nothing
for (const text of ["", "no json", "null", "[]", "{}", '{"turns":"x"}', '{"turns":[null,1,{"who":"nobody","text":"x"},{"who":"mc"},{"who":"mc","text":"x","job":{}}]}']) assert.equal(openTalk({ text, at: now }, now), null, text);
assert.equal(openTalk(null, now), null);
assert.deepEqual(openTalk({ text: '{"turns":[{"who":"you","text":"q"}],"hermes":{"sid":5}}', at: now }, now), { turns: [you("q")] });

// Hermes goes on in its session for a while, and on that machine only; later it begins anew and is told what was said
{
  const h = { sid: "s-1", on: "ATTIC/default", at: now - 60_000 };
  assert.equal(goesOn(h, "ATTIC/default", now), "s-1");
  assert.equal(goesOn(h, "SHED/default", now), undefined);
  assert.equal(goesOn(h, "ATTIC/default", now + HERMES_MS), undefined);
  assert.equal(goesOn(undefined, "ATTIC/default", now), undefined);
  assert.equal(openTalk({ text: packTalk({ turns: [you("q")], hermes: { sid: "s-1", on: "ATTIC/default" } }), at: now }, now).hermes, undefined, "from before it said when");
}
// what the history is told: the words once, a job's state without its progress, and never a cut answer over the whole one
{
  const t = mc("Three of them.", { hid: "h1", via: "Daedalus", card: { id: "c-1", text: "Count again?" } });
  const one = patchFor(t, undefined);
  assert.equal(one.body.answer, "Three of them.");
  assert.equal(patchFor(t, one.told), null, "nothing new");
  const pressed = patchFor({ ...t, card: { ...t.card, state: "done" } }, one.told);
  assert.deepEqual([pressed.body.card.state, "answer" in pressed.body], ["done", false], "the card alone");
  assert.equal(patchFor({ ...t, text: "Four." }, pressed.told).body.answer, "Four.");
  const runs = patchFor(mc("Started.", { job: job("sent") }), undefined);
  assert.equal(runs.body.answer, "Started.");
  assert.equal(patchFor(mc("Working… the roof", { job: job("sent") }), runs.told), null, "a line of progress isn't told");
  assert.deepEqual(patchFor(mc("Working… the roof", { job: job("running") }), runs.told).body, { via: undefined, card: undefined, job: job("running"), group: undefined });
  assert.equal(patchFor(mc("The roof is mended.", { job: job("done") }), runs.told).body.answer, "The roof is mended.");
}
assert.equal(askedFor([you("a"), mc("b"), you("c"), mc("d")], 3), "c");
assert.equal(askedFor([mc("b")], 0), undefined);
// a card that was decided somewhere else says what became of it, not that the second press failed
assert.equal(cardSays({ status: "done" }), "done");
assert.equal(cardSays({ status: "cancelled" }), "cancelled");
assert.equal(cardSays({ status: "failed", error: "no such barn" }), "failed: no such barn");
assert.equal(cardSays({ error: "That card is already done" }), "done");
assert.equal(cardSays({ error: "That card is already cancelled" }), "cancelled");
assert.equal(cardSays({ error: "No such card" }), "failed: No such card");
// the browser's own words for a broken line help nobody
for (const e of [new TypeError("Load failed"), new TypeError("Failed to fetch"), new SyntaxError("Unexpected token '<'")]) assert.match(brokeSays(e), /connection broke/);
assert.equal(brokeSays(new Error("Write something first.")), "Write something first.");

// loaded anew: what was running is followed again, each with the question it belongs to
{
  const turns = [you("Mend the roof"), mc("Started.", { job: job("running"), hid: "h1" }), you("All machines: how full?"), mc("Sent.", { group: { id: "g", items: [{ jobId: "g1", machine: "Attic PC", status: "sent" }, { jobId: "g2", machine: "Shed PC", status: "done" }] } }), you("And the hens?"), mc("Three.", { job: job("done") }), you("Which one is oldest?"), mc("Hermes is working on it…", { job: job("sent", { door }), hid: "h4" })];
  assert.deepEqual(loose(turns).map((l) => [l.kind, l.q ?? l.ids]), [["job", "Mend the roof"], ["group", ["g1", "g2"]], ["job", "Which one is oldest?"]]);
  assert.equal(loose(turns)[2].job.door.on, "ATTIC/default");
  assert.deepEqual(loose([you("Which hens lay?", { hid: "h9" })]), [{ kind: "question", q: "Which hens lay?", hid: "h9" }]);
  assert.deepEqual(loose([you("Which hens lay?")]), [{ kind: "question", q: "Which hens lay?" }], "gone before it had its place in the history");
  assert.deepEqual(loose([you("q"), mc("a")]), []);
  assert.deepEqual(loose([]), []);
}
// the answer as the history has it
assert.equal(fromHistory({ answer: "" }, "h1"), null);
assert.equal(fromHistory(null, "h1"), null);
assert.deepEqual(fromHistory({ id: "h1", q: "q", answer: "Three.", via: "Daedalus" }, "h1"), mc("Three.", { hid: "h1", via: "Daedalus" }));
assert.equal(fromHistory({ answer: "", job: job("running") }, "h1").job.id, "j1");

// the shelf: a talk holds answers, so it stays a day at the most, a typed word two weeks
{
  const m = new Map();
  const shelf = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
  const [talk, ask] = [words.slotOf("talk", "garden", "owner"), words.slotOf("ask", "garden", "owner")];
  for (const s of [talk, ask]) words.leaveOn(shelf, s, "x", now - 25 * 3600e3);
  assert.equal(words.leftOn(shelf, talk, now), null);
  assert.equal(words.leftOn(shelf, ask, now)?.text, "x");
  words.tidy(shelf, now);
  assert.deepEqual([...m.keys()], [ask]);
  assert.notEqual(talk, words.slotOf("talk", "barn", "owner"), "another network's is another talk");
  assert.notEqual(talk, words.slotOf("talk", "garden", "nina"), "and another person's");
}

// the machine that was asked puts the answer into the history itself, before it goes over the line
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-talk-"));
  const was = process.cwd();
  fs.mkdirSync(path.join(dir, "data"));
  process.chdir(dir);
  try {
    const { addEntry, keepAnswer, oneEntry } = await import("../lib/hubHistory.ts");
    const { startedSays } = await import("../lib/hubHistoryRules.ts");
    const me = {};
    const e = await addEntry({ q: "Which hens lay?", route: "fleet" }, me);
    assert.deepEqual([(await oneEntry(e.id, me)).entry.answer, (await oneEntry(e.id, me)).working], ["", false]);
    let go;
    const run = keepAnswer("fleet", e.id, async () => me, () => new Promise((r) => (go = r)), (r) => ({ answer: r.say, via: "Daedalus", card: r.card }));
    // a second window asks the same: it gets what the first is working out, and nothing is worked out twice
    const second = keepAnswer("fleet", e.id, async () => me, async () => assert.fail("asked twice"), () => ({ answer: "" }));
    assert.equal((await oneEntry(e.id, me)).working, true, "still being worked out");
    go({ say: "Three of them.", card: { id: "c-1", text: "Count again?" } });
    assert.equal((await run).say, "Three of them.");
    assert.equal((await second).card.id, "c-1", "one card, not two");
    const done = await oneEntry(e.id, me);
    assert.deepEqual([done.working, done.entry.answer, done.entry.via, done.entry.card.id], [false, "Three of them.", "Daedalus", "c-1"]);
    // it fails: said there too, and told to whoever still listens
    const bad = await addEntry({ q: "And the bell?", route: "fleet" }, me);
    await assert.rejects(keepAnswer("fleet", bad.id, async () => me, async () => Promise.reject(new Error("the model is out")), () => ({ answer: "" })), /the model is out/);
    assert.match((await oneEntry(bad.id, me)).entry.answer, /couldn't do that: the model is out/);
    // somebody else's question: neither read nor written
    const hers = await addEntry({ q: "Mine alone", route: "fleet" }, { by: "nina" });
    assert.equal((await oneEntry(hers.id, me)).entry, null);
    await keepAnswer("fleet", hers.id, async () => me, async () => ({ say: "x" }), (r) => ({ answer: r.say }));
    assert.equal((await oneEntry(hers.id, { by: "nina" })).entry.answer, "");
    assert.equal((await oneEntry("h-nothing", me)).entry, null);
    // Hermes failed, and it was answered another way: the next look at the jobs doesn't put the failure over the answer
    const job = { id: "job-1", machine: "Attic PC", status: "running", door: { who: "Hermes", label: "Attic PC", on: "ATTIC/default", from: 5 } };
    const late = await addEntry({ q: "Is the gate shut?", route: "fleet", job }, me);
    assert.deepEqual(late.job, job, "who answers at the front door is kept with it");
    await keepAnswer("fleet", late.id, async () => me, async () => ({ say: "It is." }), (r) => ({ answer: r.say }));
    const shut = (await oneEntry(late.id, me)).entry;
    assert.deepEqual([shut.answer, shut.job], ["It is.", undefined]);
    // a session was started for it: the server says so itself, for the page may be gone by then
    const mend = await addEntry({ q: "Mend the roof", route: "agent" }, me);
    await keepAnswer("start", mend.id, async () => me, async () => ({ job: { id: "job-2", status: "sent" } }), (r) => startedSays(r, { text: "Started on Attic PC.", via: "Claude Code", machine: "Attic PC" }));
    const sent = (await oneEntry(mend.id, me)).entry;
    assert.deepEqual([sent.answer, sent.via, sent.job], ["Started on Attic PC.", "Claude Code", { id: "job-2", machine: "Attic PC", status: "sent" }]);
    assert.equal(fromHistory(sent, mend.id).job.id, "job-2");
    assert.deepEqual(startedSays({ job: { status: "error", error: "no room" } }, {}), { answer: "no room" });
    assert.deepEqual(startedSays({ started: [] }, {}), { answer: "No machine could take it." });
    assert.equal(startedSays({ group: "g", started: [{ label: "Attic PC", job: { id: "a", status: "sent" } }, { label: "Shed PC", job: { id: "b", status: "sent" } }] }, {}).group.items[1].machine, "Shed PC");
    // no place in the history (an older page): it is answered all the same
    assert.equal(await keepAnswer("fleet", undefined, async () => me, async () => 7, () => ({ answer: "" })), 7);
  } finally {
    process.chdir(was);
    for (let i = 0; i < 20; i++)
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
  }
}
assert.ok(ANSWER_LOOKS * 4000 > 5 * 60e3, "longer than an old answer may take");
console.log("hub talk: all passed");
