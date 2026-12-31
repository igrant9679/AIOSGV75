// Rule 307: what the owner answered an Autopilot run stays to be seen, can be changed or taken back, and says what came of it.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const R = await import("../lib/autopilotRules.ts");
const V = await import("../lib/autopilotViewRules.ts");
const DAY = 86_400_000;
const q = (n, text, done) => ({ id: `f-aaaa${n}`, n, text, turn: 1, at: 1, ...(done ? { done } : {}) });
const yes = (o = {}) => ({ at: 10, how: "answered", text: "Yes", ...o });

// ── what the session says came of it
assert.deepEqual(R.outcomeLines("Built.\n\nOUTCOME 3: renamed it; the old address leads there.\n- **OUTCOME 12:** can't: the file is `locked`.\nThe OUTCOME 4: is prose.\nOUTCOME: none\nOUTCOME 5: …"), [
  { n: 3, text: "Renamed it; the old address leads there." },
  { n: 12, text: "Can't: the file is locked." },
]);
const list = [q(1, "May I rename it?", yes({ got: 11 })), q(2, "Which colour?"), q(3, "May I drop it?", { at: 10, how: "left" })];
assert.deepEqual(R.becameForMe(list, [{ n: 1, text: "Half." }, { n: 1, text: "Renamed." }, { n: 2, text: "x" }, { n: 3, text: "y" }]).map((x) => x.done?.became), ["Renamed.", undefined, undefined], "only an answered one, the newest word");
assert.equal(R.becameForMe(list, []), list);
assert.deepEqual(R.harvestForMe("FOR ME:\n- Which price?\n- OUTCOME 1: renamed it.\n- May I move it?"), ["Which price?", "May I move it?"], "never a question of its own");
assert.equal(R.withoutLists("Renamed the shop.\nOUTCOME 1: renamed it.\nTESTS: none"), "Renamed the shop.");

// ── the session is asked for it, a few times and no more
{
  const said = (l) => R.untilFooter({ goal: "", turns: 3, until: { live: false }, forMe: l });
  const l = [q(1, "May I rename it? I'd say yes: its sign says so.", yes({ got: 11 })), q(2, "May I move it?", yes({ became: "Moved." })), q(3, "Said in the window", { at: 9, how: "answered" }), q(4, "Left", { at: 9, how: "left" })];
  assert.match(said(l), /You have my answer to these\. When you have acted on one, or can't, .*\n1\. May I rename it\?\nLike `OUTCOME 1: …`, once for each, only when it is so\./);
  assert.doesNotMatch(said([l[1], l[2], l[3]]), /OUTCOME/);
  assert.match(R.nowText([{ q: "May I rename it?", a: "Yes" }], l), /while you work ---\n[^\n]*under FOR ME: again\.\nYou have my answer to these\./);
  let k = l;
  for (let i = 0; i < 3; i++) k = R.askedForAdvice(k);
  assert.doesNotMatch(said(k), /OUTCOME/, "three times is enough");
  assert.equal(R.askedForOutcome(k)[0].done.told, 3);
}

// ── an answer that was changed after the session had the first one
assert.equal(
  R.answersText([{ q: "May I rename it?", a: "No", was: "Yes", say: true }, { q: "Which price?", a: "12 euro" }]),
  'My answers to what you kept for me:\n- About "May I rename it?" I changed my mind: No. Before, I said "Yes". Where you acted on that already, put back what can safely be put back, and tell me what can\'t.\n- About "Which price?": 12 euro',
);

// ── how long it stays
const left = (at, how) => R.mergeForMe([q(1, "May I rename it?", { at, how, text: "Yes" })], [], 2, 4 * DAY, () => "f-x").length;
assert.deepEqual([left(1.5 * DAY, "answered"), left(0.5 * DAY, "answered"), left(3.8 * DAY, "left"), left(3 * DAY, "left"), left(3 * DAY, "settled")], [1, 0, 1, 0, 0]);
{
  // answered days ago: asked again it is a new question, as it was
  const l = R.mergeForMe([q(1, "May I rename it?", yes({ at: 3 * DAY }))], [{ text: "May I rename it?" }], 2, 4 * DAY, () => "f-bbbb2");
  assert.deepEqual(l.map((x) => [x.id, x.n, Boolean(x.done)]), [["f-aaaa1", 1, true], ["f-bbbb2", 2, false]]);
}

// ── as another machine shows it
{
  const raw = { id: "ap-abcd1", state: "running", forMe: [], answered: [{ id: "f-abcd1", text: "May I rename it?", at: 5, how: "answered", a: "Yes", got: true, became: "Renamed.", evil: 1 }, { id: "f-abcd2", text: "May I drop it?", at: 4, how: "left", a: "x" }, { id: "f-abcd3", text: "No answer", at: 3, how: "answered" }, { id: "../x", text: "no", how: "left" }, { id: "f-abcd4", text: "odd", at: 1, how: "settled" }] };
  const [p] = V.cleanPilots([raw], "PC2", "Kitchen PC");
  assert.deepEqual(p.answered, [{ id: "f-abcd1", text: "May I rename it?", at: 5, how: "answered", a: "Yes", got: true, became: "Renamed." }, { id: "f-abcd2", text: "May I drop it?", at: 4, how: "left" }]);
  assert.equal("answered" in V.cleanPilots([{ ...raw, answered: undefined }], "PC2", "Kitchen PC")[0], false, "an older version says nothing of it, and nothing can be changed there");
  assert.deepEqual([{}, { got: true }, { got: true, became: "Renamed." }].map((o) => V.answerSay({ how: "answered", a: "Yes", ...o })), ["It hasn't read this yet.", "It has your answer.", "Renamed."]);
  assert.equal(V.answerSay({ how: "left" }), "It wasn't told anything.");

  // changed while that machine is silent: it goes there when it is back, unless it was answered anew since
  const row = { item: "f-abcd1", what: "answer", at: 9 };
  assert.deepEqual([V.stillWanted(p, row), V.stillWanted(p, { ...row, at: 4 }), V.stillWanted(p, { ...row, what: "leave" }), V.stillWanted(p, { ...row, item: "f-gone1" }), V.stillWanted({ forMe: [{ id: "f-abcd1" }] }, { ...row, what: "leave", at: 1 })], [true, false, false, false, true]);
  const sent = (at) => V.withSent([p], [{ host: "PC2", id: "ap-abcd1", item: "f-abcd1", what: "answer", text: "No", at }])[0].answered[0].sent?.text;
  assert.deepEqual([sent(9), sent(4)], ["No", undefined], "one from before the answer it has says nothing");
}
console.log("ok - the owner's answers, afterwards");
