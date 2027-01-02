import assert from "node:assert/strict";

// Rule 306: a session on Autopilot says what it would choose. Read from its own words, kept apart from the question, and the
// button it means. Run: node --experimental-strip-types scripts/test-advice.mjs
const { adviceIn, withAdvice, adviceButton, adviceLines, adviseForMe, askedForAdvice, mergeForMe, harvestForMe, withoutLists, untilFooter } = await import("../lib/autopilotRules.ts");
const { asksToDo, quickAnswers, sureWith } = await import("../lib/needsYouRules.ts");

// ── the advice, apart from the question
for (const [line, text, advice] of [
  ["May I rename the shop to Oakfield? I'd say yes: its sign says so.", "May I rename the shop to Oakfield?", "Yes: its sign says so."],
  ["May I rename the shop to Oakfield? That is what its sign says. I’d say yes", "May I rename the shop to Oakfield? That is what its sign says.", "Yes."],
  ["Which colour? I'd go with the red one, because it is easier to read. [the blue one | the red one]", "Which colour? [the blue one | the red one]", "The red one, because it is easier to read."],
  ["Which colour? [blue | red] I would choose red.", "Which colour? [blue | red]", "Red."],
  ["Should it go out today? (I'd say no: two tests are still running.)", "Should it go out today?", "No: two tests are still running."],
  ["Should it go out today – I'd say no.", "Should it go out today", "No."],
  ["Which colour? I'd say red. [blue | red] Answer by 5 p.m. on Friday.", "Which colour? [blue | red] Answer by 5 p.m. on Friday.", "Red."],
  ["Which colour? [blue | red]. Answer by Friday. I'd say red.", "Which colour? [blue | red]. Answer by Friday.", "Red."],
  ["Before 5 PM, open the newer message. I'd say do it today: the link works for a day only.", "Before 5 PM, open the newer message.", "Do it today: the link works for a day only."],
]) assert.deepEqual(adviceIn(line), { text, advice }, line);
// …and what isn't one stays as it was
for (const line of [
  "Which colour should it be?",
  "Should the page say “I'd say yes to that”?",
  "I'd say yes: go on.", // nothing it is about
  "Is it right? I'd say yes, or do you want to look first?",
  `Is it right? I'd say ${"a long story ".repeat(30)}`,
  "Is it what I'd choose for them?",
  "The text says: I'd recommendations?",
  "May I quote Dana? She wrote: “It is great. I'd recommend it to everyone.”", // somebody else's word
  'May I quote Dana? She wrote: "It is great. I would recommend it to everyone."',
]) assert.deepEqual(adviceIn(line), { text: line }, line);

// ── which button it means: only a sure one
const YN = ["Yes", "No"], DO = ["It’s done", "No"];
for (const [advice, say, pick] of [
  ["Yes: its sign says so.", YN, "Yes"], ["yes", YN, "Yes"], ["Yes, because it helps.", YN, "Yes"], ["Yes because it helps.", YN, "Yes"], ["“No”: too early.", YN, "No"], ["No.", YN, "No"],
  ["Not yet: wait a week.", YN, undefined], ["No rush here.", YN, undefined], ["Nothing speaks against it.", YN, undefined], ["Yesterday's text was better.", YN, undefined], ["Do it today.", ["It’s done"], undefined],
  ["The red one, because it is easier to read.", ["the blue one", "the red one"], "the red one"], ["Red one: it reads better.", ["the blue one", "the red one"], "the red one"], ["Red.", ["red", "red and blue"], "red"], ["Red and blue: both.", ["red", "red and blue"], "red and blue"],
  ["Green.", ["red", "blue"], undefined], [undefined, YN, undefined], ["Yes.", [], undefined],
  ["Yes and no: it depends.", YN, undefined], ["Yes, but only after Monday.", YN, undefined], ["Yes if the test passes.", YN, undefined], ["No, unless they ask.", YN, undefined], ["Yes: but look first.", YN, "Yes"],
  // something to do, or not: "leave it" is the No; under a plain question it could mean either
  ["Leave it off, because most of it is noise.", DO, "No"], ["Leave it as it is.", DO, "No"], ["Keep it on: it helps.", DO, "No"], ["Leave it off, unless they ask.", DO, undefined], ["Leave it off until Monday.", DO, undefined], ["Leave it to me.", DO, undefined], ["Leave it off, because most of it is noise.", YN, undefined], ["Leave it off.", ["It’s done"], undefined],
  ["Do it: it stands in the shade.", YN, "Yes"], ["Do it because it helps.", YN, "Yes"], ["Do it on Friday.", YN, undefined], ["Do it, but ask first.", YN, undefined], ["Do it: it helps.", DO, undefined],
]) assert.equal(adviceButton(advice, say), pick, `${advice} / ${say}`);

// ── added later, by its number
assert.deepEqual(adviceLines("Built it.\n\nADVICE 3: I'd say yes, because it helps.\n- **ADVICE 5:** the red one\nADVICE #6. no"), [{ n: 3, text: "I'd say yes, because it helps." }, { n: 5, text: "the red one" }, { n: 6, text: "no" }]);
for (const none of ["like `ADVICE 3: I'd say yes` says", "My advice 3: yes", "ADVICE 3:", "ADVICE 3: which one?", "ADVICE: yes", undefined]) assert.deepEqual(adviceLines(none), [], String(none));
assert.equal(withoutLists("Built it.\nADVICE 3: yes\n\nFOR ME:\n- Which colour?"), "Built it.");
assert.deepEqual(harvestForMe("Done.\n\nFOR ME:\n- Which colour?\n- ADVICE 3: I'd say yes\n- SETTLED: 2\n- May I send it?"), ["Which colour?", "May I send it?"], "a line about another one is no new question");
for (const [text, advice, whole] of [
  ["May I rename it?", "I'd say yes, because it helps.", "May I rename it? I'd say yes, because it helps."],
  ["May I rename it?", "yes", "May I rename it? I'd say yes."],
  ["May I rename it? I'd say no.", "Yes: I looked again.", "May I rename it? I'd say yes: I looked again."],
  ["Which colour? [blue | red]", "red, it reads better", "Which colour? I'd say red, it reads better. [blue | red]"],
  ["Press Send a test", "do it now.", "Press Send a test. I'd say do it now."],
]) {
  assert.equal(withAdvice(text, advice), whole);
  assert.ok(adviceIn(whole).advice, whole);
}
const kept = (n, text, more = {}) => ({ id: `f-aaaa${n}`, n, text, turn: 1, at: 1, ...more });
{
  const list = [kept(1, "May I rename it?"), kept(2, "Which colour? [blue | red]"), kept(3, "May I send it?", { done: { at: 2, how: "left" } })];
  const now = adviseForMe(list, [{ n: 1, text: "yes" }, { n: 2, text: "blue" }, { n: 3, text: "yes" }, { n: 9, text: "yes" }, { n: 1, text: "no, not now" }]);
  assert.deepEqual(now.map((x) => x.text), ["May I rename it? I'd say no, not now.", "Which colour? I'd say blue. [blue | red]", "May I send it?"], "the last word counts; what is done stays as it is");
  assert.equal(adviseForMe(list, []), list);
}

assert.deepEqual(adviceIn("What are the opening times on Friday? No view; only you know them."), { text: "What are the opening times on Friday?" });
assert.deepEqual(adviceIn("Which photo? I have no strong view. [the door | the garden]"), { text: "Which photo? [the door | the garden]" });
assert.deepEqual(adviceIn("May I take the no view sign down?"), { text: "May I take the no view sign down?" });

// ── the same question again is still the same one
{
  let i = 0;
  const id = () => `f-bbbb${++i}`;
  let list = mergeForMe([], [{ text: "May I rename the shop to Oakfield? I'd say yes: its sign says so." }], 1, 10, id);
  list = mergeForMe(list, [{ text: "May I rename the shop to Oakfield?" }], 2, 20, id);
  assert.deepEqual(list.map((x) => [x.n, x.text]), [[1, "May I rename the shop to Oakfield? I'd say yes: its sign says so."]], "asked again without it: the advice stays");
  list = mergeForMe(list, [{ text: "May I rename the shop to Oakfield? I'd say no: the owner of the sign wants it back." }], 3, 30, id);
  assert.deepEqual(list.map((x) => x.text), ["May I rename the shop to Oakfield? I'd say no: the owner of the sign wants it back."]);
  assert.deepEqual(mergeForMe([], [{ text: "May I rename the shop to Oakfield? I'd say yes: its sign says so." }], 1, 10, id, [{ q: "May I rename the shop to Oakfield?" }]), [], "answered while the turn still ran");
}

// ── what the session is told: to say it with a new question, and once about those it has asked already
{
  const f = (forMe) => untilFooter({ goal: "", turns: 3, until: { live: false }, forMe });
  assert.match(f([]), /what you would choose, with the reason in a few words \(“I'd say yes: /);
  assert.doesNotMatch(f([]), /ADVICE/);
  const list = [kept(1, "May I rename it?"), kept(2, "Which colour? I'd say red. [blue | red]"), kept(3, "Press Send a test."), kept(4, "May I send it?", { done: { at: 2, how: "left" } }), kept(5, "May I move it?")];
  const said = f(list);
  assert.match(said, /what you would choose for 1, 5\. .*`ADVICE 1: I'd say yes, because …`/);
  assert.match(said, /\n2\. Which colour\? \[blue \| red\]\n/, "its own advice isn't read back to it");
  const next = askedForAdvice(list);
  assert.doesNotMatch(f(next), /ADVICE/, "asked for once");
  assert.equal(next[3].advised, undefined);
  assert.match(f([...next, kept(6, "May I drop it?")]), /choose for 6\. /);
}

// ── the buttons are those of the question without it
assert.deepEqual(quickAnswers(adviceIn("May I rename the shop to Oakfield? I'd say yes: its sign says so.").text).say, YN);
assert.deepEqual(quickAnswers(adviceIn("Which colour? I'd say red: it reads better. [blue | red]").text), { text: "Which colour?", say: ["blue", "red"] });

// ── rule 368: "I'd take those three: …" is advice as well, behind the offered answers or with its reason
{
  const a = (s) => { const r = adviceIn(s); return [r.text, r.advice]; };
  assert.deepEqual(a("Which three beds should be dug first? [the long ones | the three by the gate] I'd take those by the gate: the soil is soft there."), ["Which three beds should be dug first? [the long ones | the three by the gate]", "Take those by the gate: the soil is soft there."]);
  assert.deepEqual(quickAnswers(a("Which three beds should be dug first? [the long ones | the three by the gate] I'd take those by the gate: the soil is soft there.")[0]).say, ["the long ones", "the three by the gate"]);
  assert.deepEqual(a("May I move the shed? I'd do it: it stands in the shade."), ["May I move the shed?", "Do it: it stands in the shade."]);
  for (const s of ["May I move the shed? I'd need the key first.", "May I move the shed? I'd also paint it, because it is old.", "May I write to the shop? I'd tell them that the bell is broken: they asked.", "May I move the shed? I'd move it on Friday."])
    assert.equal(adviceIn(s).advice, undefined, s);
}
// what it would choose stands apart from the question, and still counts for what a tap may cost
{
  const ofWhole = (s) => { const r = adviceIn(s); const q = quickAnswers(r.text); return [q.say.join("|"), sureWith(q, r.advice), adviceButton(r.advice, q.say, asksToDo(r.text))]; };
  assert.deepEqual(ofWhole("Should I keep the old backups? I'd delete them: nobody opened them in a year."), ["Yes|No", "all", undefined], "there the no deletes them");
  assert.deepEqual(ofWhole("Are any of the old beds still used? I'd delete them: nobody was there in a year."), ["No", "all", undefined]);
  assert.deepEqual(ofWhole("May I tidy the shed? I'd say yes, and delete the old lists: nobody reads them."), ["Yes|No", true, "Yes"]);
  assert.deepEqual(ofWhole("May I tidy the shed? I'd say yes: it is full."), ["Yes|No", undefined, "Yes"]);
  assert.deepEqual(ofWhole("Should I keep the lists? [Yes | No] I'd delete them: nobody reads them."), ["Yes|No", "all", undefined]);
  assert.deepEqual(ofWhole("May I move the shed? I'd do it: it stands in the shade."), ["Yes|No", undefined, "Yes"]);
  assert.equal(ofWhole("Is the water bill paid already? I'd do it: it is due on Friday.")[2], undefined, "a yes there says that it is paid");
  // something else is wanted behind the answers: a tap would leave it open
  assert.deepEqual(quickAnswers("Which plan? [Free | Pro] I also need the billing address.").say, []);
  assert.deepEqual(quickAnswers("Which bed? [the long one | the round one] The size of the round one is still missing.").say, []);
  assert.deepEqual(quickAnswers("Which bed? [the long one | the round one] I found no size on either page.").say, ["the long one", "the round one"]);
}
console.log("ok - what the session would choose");
