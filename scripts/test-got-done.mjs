/** Rule 345: what the owner's sessions got done, for the Hub and the brief. node --experimental-transform-types scripts/test-got-done.mjs */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { countOf, doneSay, gotDone, lastDay, looked, newSince, opens, plainLine, sinceSay, VISIT_GAP_MS } = await import("../lib/gotDoneRules.ts");
const { briefFrom, briefNote } = await import("../lib/inboxRules.ts");
const { finishedOf } = await import("../lib/gotDone.ts");
const { didParts } = await import("../lib/autopilotRules.ts");

const now = new Date(2027, 0, 5, 8, 30).getTime();
const h = 3600e3;
const pilot = (id, more = {}) => ({ id, host: "PC1", label: "Study", key: `claude:${id}`, tool: "claude", folder: "C:/work/shop", title: `Session ${id}`, goal: "", state: "running", turns: 3, maxTurns: 0, maxHours: 0, startedAt: now - 30 * h, did: [], forMe: [], log: [], ...more });
const shop = pilot("ap-shop", {
  title: "Garden shop",
  did: [
    { turn: 1, at: now - 26 * h, text: "The day before yesterday's work." },
    { turn: 2, at: now - 9 * h, text: "The basket keeps what people put in it (rule 12).", steps: ["Basket keeps its lines (rule 12)", "And its prices"] },
    { turn: 3, at: now - 5 * h, text: "Six pages load twice as fast.", steps: ["Home (rules 13, 14)", "Plants", "Pots", "Seeds"] },
  ],
  sofar: { said: { at: now - h, text: "Looking at the till." }, steps: [{ at: now - 1 * h, text: "The till  says what is\nmissing (rule 15)" }] },
});
const reply = { id: "job:1", kind: "job", kindLabel: "Reply", title: "Price list", answer: "The list is in the folder. It has 40 rows. Ask me for a shorter one.", state: "done", at: now - 2 * h, machine: "Laptop", sessionKey: "claude:list" };

{
  const d = lastDay([shop], [reply, { id: "pilot:1", kindLabel: "On Autopilot", title: "Garden shop", state: "running", at: now }], now);
  assert.deepEqual(d.groups.map((g) => [g.title, g.machine, g.on, g.lines.length]), [["Garden shop", "Study", true, 3], ["Price list", "Laptop", false, 1]], "what is older than a day is out");
  assert.deepEqual(d.groups[0].lines.map((l) => l.text), ["The till says what is missing", "Six pages load twice as fast.", "The basket keeps what people put in it (rule 12)."], "newest first, on one line, without the rule at the end");
  assert.deepEqual(d.groups[0].lines.map((l) => l.steps?.length ?? 0), [0, 4, 0], "the parts of a long turn only");
  assert.deepEqual(d.groups[0].lines[1].steps[0], "Home");
  assert.equal(d.total, 8, "a turn of four parts is four things, and one of two parts two");
  const over = { ...shop, sofar: undefined, did: [...shop.did, { turn: 4, at: now, text: "The till.", steps: ["The till says what is missing"] }] };
  assert.equal(lastDay([over], [reply], now).total, d.total, "and when the turn is over it is still as many");
  const many = Array.from({ length: 20 }, (_, i) => ({ text: `Part ${i + 1}` }));
  assert.deepEqual([didParts(many).steps.length, didParts(many).made, didParts(many).steps.at(-1), didParts(many.slice(0, 3)).made, didParts([])], [12, 20, "Part 20", undefined, {}]);
  const [big] = lastDay([{ ...shop, sofar: undefined, did: [{ turn: 1, at: now - h, text: "A long turn.", ...didParts(many) }] }], [], now).groups;
  assert.deepEqual([countOf(big.lines), big.lines[0].steps.length], [20, 12], "also of a very long one, of which the newest dozen is kept");
  console.log("ok - a block for each session, its lines newest first");
}
{
  const ended = pilot("ap-old", { key: shop.key, state: "stopped", endedAt: now - 10 * h, did: [{ turn: 1, at: now - 12 * h, text: "The sign over the door." }] });
  const old = { ...reply, id: "job:2", sessionKey: undefined, href: `/session?key=${encodeURIComponent(shop.key)}`, answer: "Built, but not live yet.", at: now - 11 * h };
  const d = gotDone([shop, ended], [{ id: "pilot-done:1", kindLabel: "Autopilot finished", title: "Garden shop", state: "done", at: now - 10 * h, href: old.href, detail: "After 1 turn." }, old], now - 24 * h);
  assert.equal(d.groups.length, 1);
  assert.deepEqual([d.groups[0].on, d.groups[0].lines.length, d.groups[0].lines.at(-1).text], [true, 4, "The sign over the door."], "two runs of one session are one block, and what it answered before is not said again");
  assert.equal(lastDay([{ ...shop, quiet: now - 20 * 60e3 }], [], now).groups[0].on, false, "whether it still works isn't known while its machine is silent");
  const rests = "Autopilot rests until Sun 6:01 PM";
  assert.deepEqual(lastDay([{ ...shop, rests }], [], now).groups.map((g) => [g.on, g.rests]), [[true, rests]], "one that rests isn't called at work (rule 368)");
  assert.equal(lastDay([shop], [], now).groups[0].rests, undefined);
  const [g] = lastDay([ended], [], now).groups;
  assert.deepEqual([g.on, g.lines.length], [false, 1], "a run that was stopped keeps what it got done");
  const later = { ...old, id: "job:4", answer: "The sign is blue now.", at: now - 3 * h };
  assert.deepEqual(lastDay([ended], [later], now).groups[0].lines.map((l) => l.text), ["The sign is blue now.", "The sign over the door."], "what it did for the owner after the run was over is there as well");
  assert.equal(lastDay([shop], [{ ...later, at: now }], now).groups[0].lines.length, 3, "while it is on Autopilot its own turns say it");
  assert.equal(lastDay([ended], [{ ...later, answer: undefined, detail: undefined }], now).other.length, 0);
  const alone = lastDay([], [{ id: "pilot-done:PC2:ap-2", kindLabel: "Autopilot finished", title: "Garden gate", state: "done", at: now - h, href: "/session?key=claude%3Agate", detail: "After 3 turns." }], now);
  assert.deepEqual([alone.groups.length, alone.other.map((o) => o.title), alone.total], [0, ["Garden gate"], 1], "a run whose lines aren't known is there by its name");
  console.log("ok - one session, one block, whatever runs it had, also when it was stopped");
}
{
  const d = lastDay(
    [],
    [
      { id: "job:u", kindLabel: "Update", title: "Daedalus updated 3 times", state: "done", at: now - h },
      { id: "report:d", kindLabel: "Project reports", title: "8 daily project reports", state: "done", at: now - h },
      { id: "work:1", kind: "work", kindLabel: "Work", title: "Water the ferns", state: "done", at: now - h, machine: "Study", href: "/work" },
      { id: "next:1", kindLabel: "Suggested next", title: "Shall I go on?", state: "done", at: now - h, sessionKey: "claude:x", answer: "Shall I?" },
      { id: "work:2", kindLabel: "Work", title: "Long ago", state: "done", at: now - 40 * h },
      { id: "work:3", kindLabel: "Work", title: "Not finished", state: "failed", at: now - h },
    ],
    now,
  );
  assert.deepEqual([d.groups.length, d.other.map((o) => o.title), d.upkeep, d.total], [0, ["Water the ferns"], ["Daedalus updated 3 times", "8 daily project reports"], 1]);
  assert.deepEqual(lastDay([], [], now), { groups: [], other: [], upkeep: [], total: 0 });
  assert.equal(lastDay([pilot("ap-new")], [], now).total, 0, "a run that has nothing to tell yet is no empty block");
  console.log("ok - what has no words of its own by its title, what comes by itself apart, an offer isn't work done");
}
{
  // the Board folds for reading: here each answer counts, a look doesn't, and the same thing on three machines is one
  const job = (id, title, more = {}) => ({ id, kind: "job", kindLabel: "Reply", title, state: "done", at: now - h, ...more });
  const list = [
    job("a", "Price list", { sessionKey: "claude:list", answer: "Done." }),
    job("b", "Price list", { sessionKey: "claude:list", answer: "And shorter.", at: now - 2 * h }),
    job("c", "Shop totals (read only)", { sessionKey: "claude:look", answer: "I looked." }),
    ...["PC1", "PC2", "PC3"].map((m) => ({ id: m, kind: "work", kindLabel: "Work", title: "Water the ferns", state: "done", at: now - h, machine: m })),
    job("d", "Still at it", { state: "running" }),
  ];
  const d = lastDay([], finishedOf(list), now);
  assert.deepEqual([d.groups.map((g) => [g.title, g.lines.length]), d.other.map((o) => o.title), d.total], [[["Price list", 2]], ["Water the ferns (on 3 machines)"], 3]);
  console.log("ok - each answer, no looks, and one thing on several machines once");
}
{
  const twice = pilot("ap-two", { did: [{ turn: 1, at: now - 3 * h, text: "All tests pass." }, { turn: 2, at: now - 2 * h, text: "All tests pass." }] });
  const [g] = lastDay([twice], [], now).groups;
  assert.deepEqual(g.lines, [{ at: now - 2 * h, text: "All tests pass." }]);
  assert.equal(plainLine("Prices (rule 3) in the list"), "Prices (rule 3) in the list", "only at the end");
  assert.equal(opens("Short."), "Short.");
  const long = opens(`First one is here. ${"Second goes on and on ".repeat(12)}.`);
  assert.equal(long, "First one is here.");
  const one = opens("word ".repeat(80));
  assert.ok(one.length <= 220 && one.endsWith("word…"), one);
  console.log("ok - the same words once, whole sentences where they fit");
}
{
  // since you were last here
  assert.deepEqual(looked(null, now), { at: now, since: 0 }, "a first visit marks nothing");
  for (const bad of ["x", 5, [], {}, { at: "1" }, { at: now + h }, { at: NaN }, { at: 0 }]) assert.deepEqual(looked(bad, now), { at: now, since: 0 }, JSON.stringify(bad));
  let k = looked(null, now - 10 * h);
  k = looked(k, now - 10 * h + 5 * 60e3);
  assert.deepEqual(k, { at: now - 10 * h + 5 * 60e3, since: 0 }, "still the first visit");
  const left = k.at;
  k = looked(k, now);
  assert.deepEqual(k, { at: now, since: left }, "back in the morning: since the last touch of the evening");
  k = looked(k, now + 20 * 60e3);
  assert.equal(k.since, left, "it stays marked while somebody reads");
  assert.equal(looked(k, now + 20 * 60e3 + VISIT_GAP_MS).since, left, "half an hour exactly is the same visit");
  assert.equal(looked(k, now + 20 * 60e3 + VISIT_GAP_MS + 1).since, now + 20 * 60e3);
  assert.deepEqual(looked({ at: now - 60e3, since: now + h }, now), { at: now, since: 0 });
  const lines = [{ at: now - h }, { at: now - 9 * h }, { at: now - 20 * h }];
  assert.deepEqual([newSince(lines, left), newSince(lines, 0)], [2, 0]);
  assert.equal(sinceSay(now - 2 * h, now), "at 6:30 AM");
  assert.equal(sinceSay(now - 9 * h, now), "yesterday at 11:30 PM");
  assert.equal(sinceSay(now - 3 * 24 * h, now), "on Saturday at 8:30 AM");
  assert.equal(sinceSay(now - 12 * 24 * h, now), "on December 24 at 8:30 AM");
  console.log("ok - a visit ends after half an hour without a touch, and what came since is new");
}
{
  // the brief: the same lines, one a session
  const items = [{ id: "pilot:1", kindLabel: "On Autopilot", title: "Garden shop", state: "running", at: now }, reply, { id: "w", kindLabel: "Work", title: "Water the ferns", state: "done", at: now - h }, { ...reply, id: "job:3", sessionKey: shop.key, title: "Garden shop" }];
  const b = briefFrom({ items }, now, undefined, (from) => doneSay(gotDone([shop], items, from)));
  assert.deepEqual(b.did.map((d) => [d.title, d.n, d.text]), [["Garden shop", 7, "The till says what is missing"], ["Price list", 1, "The list is in the folder. It has 40 rows. Ask me for a shorter one."]]);
  assert.deepEqual(b.finished.map((f) => f.title), ["Water the ferns"], "what stands there isn't under Finished as well");
  assert.match(b.line, /^Nothing is waiting on you · 9 things got done · 1 running now\.$/);
  assert.match(briefNote(b).body, /9 things got done/);
  const eight = Array.from({ length: 8 }, (_, i) => pilot(`ap-n${i}`, { did: [{ turn: 1, at: now - (i + 1) * 60e3, text: `Bed ${i}.` }] }));
  const long = briefFrom({ items }, now, undefined, (from) => doneSay(gotDone(eight, items, from)));
  assert.deepEqual([long.did.length, long.didMore], [6, { sessions: 4, n: 4 }], "six are listed, all are counted");
  assert.match(long.line, /11 things got done/);
  const plain = briefFrom({ items }, now);
  assert.deepEqual([plain.did, plain.finishedCount], [undefined, 3], "without the lines it is as it was");
  console.log("ok - the brief says what each session got done, and nothing twice");
}
{
  const { restsSay } = await import("../lib/autopilotViewRules.ts");
  const friday = new Date(2027, 0, 1, 19, 0).getTime();
  const r = (more) => restsSay({ ...shop, ...more }, friday);
  assert.equal(r({}), undefined, "at work");
  assert.equal(r({ state: "stopped" }), undefined, "over");
  assert.match(r({ rest: { kind: "plan", why: "The week's share is used.", at: friday - h, until: new Date(2027, 0, 3, 18, 1).getTime() } }), /^Autopilot rests until \S.*6:01/);
  assert.equal(r({ rest: { kind: "plan", why: "x", at: friday - h, until: friday - 60e3 } }), "Autopilot rests", "a time that has passed isn't said");
  assert.equal(r({ rest: { kind: "you", why: "x", at: friday - h } }), "waits for you");
  assert.equal(r({ state: "held" }), "the fleet is paused");
  assert.equal(r({ stuck: { since: friday - h, why: "x" } }), "Autopilot stands still");
  console.log("ok - one that rests says so");
}
console.log("got done: all passed");
