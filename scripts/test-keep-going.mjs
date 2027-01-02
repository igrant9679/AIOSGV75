// Rule 250: "Yes, and keep going": the words, when they are added, and how they are recognised again.
import assert from "node:assert/strict";
const K = await import("../lib/keepGoingRules.ts");
const { GOING_WORDS, withGoing, saysNo, goingOf, goingIn, goingLabel, shortGoing, cleanGoing, toldLine, sentLine, goingWordsOf } = K;

// 1. nothing is added unless it was picked
assert.equal(withGoing(" Yes ", "ask"), "Yes");
assert.equal(withGoing("Yes", "ask", null), "Yes");
assert.equal(withGoing("", "live"), "");
const pc = withGoing("Yes", "pc");
const live = withGoing("Yes", "live");
assert.ok(pc.startsWith("Yes\n\nThen keep going without me, on this PC only:"));
assert.ok(live.startsWith("Yes\n\nThen keep going without me, and put it live too:"));
console.log("ok - added only when picked");

// 2. what both levels still stop for, and that the lower one never goes live
for (const w of [GOING_WORDS.pc, GOING_WORDS.live]) {
  for (const re of [/costs money/, /reaches other people/, /deletes something or can't be undone/, /a sign-in, a key or a safety setting/, /only I can make/, /this project's own rules/, /don't make up new work/, /didn't check/]) assert.match(w, re);
  assert.ok(w.length < 1200, "short enough to read on a phone");
}
assert.match(GOING_WORDS.pc, /don't push, publish or release anything/);
assert.doesNotMatch(GOING_WORDS.pc, /live once/);
assert.match(GOING_WORDS.live, /once every check has passed: one at a time/);
console.log("ok - what it still asks for");

// 3. a no, a wait or a stop gets nothing under it; an answer to work on does
for (const s of ["No", "no.", "Not yet", "Not now", "Leave it", "Keep planning", "Stop", "Don't push it", "Later", "Skip", "Wait for me"]) {
  assert.ok(saysNo(s), s);
  assert.equal(withGoing(s, "live"), s);
  assert.equal(goingLabel(s, "live"), s);
}
for (const s of ["Yes", "Approve", "Commit and push", "Nothing to add, go", "No, start with the second one instead", "The blue one", "Notify them", "Norton first"]) {
  assert.ok(!saysNo(s), s);
  assert.notEqual(withGoing(s, "pc"), s);
}
assert.equal(goingLabel("Yes", "pc"), "Yes, and keep going");
assert.equal(goingLabel("Merge it.", "live"), "Merge it, and keep going");
assert.equal(goingLabel("Yes", "ask"), "Yes");
console.log("ok - never under a no");

// 4. recognised again, the last word counts, and a quote of it is no order
assert.equal(goingOf(pc), "pc");
assert.equal(goingOf(live), "live");
assert.equal(goingOf("Yes"), null);
assert.equal(goingOf(undefined), null);
assert.equal(goingOf(`It wrote: "Then keep going without me, on this PC only: …"`), null);
const back = withGoing("Yes", "ask", { level: "live", at: 1 });
assert.equal(back, "Yes\n\nFrom now on, ask me before each next step again.");
assert.equal(goingOf(back), "ask");
assert.equal(goingIn([]), null);
assert.deepEqual(goingIn([{ text: "Build it", ts: 1 }, { text: pc, ts: 2 }, { text: "thanks", ts: 3 }]), { level: "pc", at: 2 });
assert.deepEqual(goingIn([{ text: pc, ts: 2 }, { text: live, ts: 5 }]), { level: "live", at: 5 });
assert.equal(goingIn([{ text: live, ts: 2 }, { text: back, ts: 5 }, { text: "go on", ts: 6 }]), null, "taken back");
console.log("ok - found in the thread, and taken back");

// 5. in lists and from other machines
assert.equal(shortGoing("Fix the header"), "Fix the header");
assert.equal(shortGoing(live), "Yes (and keep going, live too)");
assert.equal(shortGoing(pc), "Yes (and keep going on its PC)");
assert.equal(shortGoing(back), "Yes (and ask me first again)");
assert.deepEqual(cleanGoing({ level: "live", at: 5, x: "y" }), { level: "live", at: 5 });
for (const bad of [null, "live", { level: "ask", at: 1 }, { level: "live" }, { level: "root", at: 1 }, { level: "pc", at: NaN }]) assert.equal(cleanGoing(bad), undefined);
assert.equal(toldLine({ level: "live", at: 0 }, "3h"), "You told it to keep going (live too) 3h ago. It stopped for this.");
assert.match(sentLine("Yes", "pc"), /and to keep going/);
assert.match(sentLine("Yes", "ask"), /carries on with your answer/);
assert.match(sentLine("Yes", "ask", { level: "pc", at: 1 }), /asks you before each next step again/);
assert.match(sentLine("No", "live"), /carries on with your answer/);
console.log("ok - lists, reports and what is said after");
assert.equal(goingWordsOf("Fix the header"), "");
assert.equal(goingWordsOf(live), GOING_WORDS.live);
assert.equal(goingWordsOf(pc), GOING_WORDS.pc);

// 6. how a session told to go on ends: it needs the owner, or it doesn't (three real endings, 2026-12-28). The first
//    words asked for "what waits for me": it answered with a list, and Daedalus took a session that had stopped for the
//    owner for a finished one.
const { asksOwner } = await import("../lib/needsYouRules.ts");
for (const k of ["pc", "live"]) assert.match(GOING_WORDS[k], /very last line one plain question/);
assert.equal(asksOwner("Steps 2 to 4 are done and live.\n\n**Not checked:** a real phone.\n\nShould I run `node tell-customers.mjs` to email all 40 customers now?")?.reason, "approve");
const both = "- **Not run:** steps 4 and 5.\n- **Not checked:** I only ran the tests on this PC.\n\nDo you want me to run step 4 (push) and step 5 (email all 40 customers), or only one of them?";
assert.equal(asksOwner(both), null, "after ordinary work that is an offer (rule 68)");
assert.equal(asksOwner(both, true)?.reason, "approve", "told to keep going, it stopped for this");
assert.ok(!asksOwner(both, true)?.yesNo, "a choice, and it reaches people: typed");
assert.ok(asksOwner("All 44 tests pass.\n\nDo you want me to push it?", true)?.yesNo);
assert.equal(asksOwner("Everything is live.\n\nWant me to also tidy the old pictures?", true), null, "an extra is still an offer");
assert.equal(asksOwner("All the steps are done and live.\n\n**Not checked:**\n- I didn't run the tests against the live copy.\n\nNothing waits for you."), null);
// a report in Autopilot's form has a list for what it needs: that a sign-in ran out is then news, no question (rule 281)
const report = "The page is shorter now.\n\nYou picked oak-4 for the barn, and the barn's sign-in has run out. The other one stands in until you sign in to the barn again.\n\n**Next:** the shop's page goes out at 1:34, and I tell you what came of it once it is there, with the figures of both pages.";
assert.equal(asksOwner(report, true)?.reason, "sign-in", "it may stand still in front of one");
assert.equal(asksOwner(report, true, true), null);
assert.equal(asksOwner("The page is ready.\n\nSign in to the shop in Chrome, then I can put it there.", true, true)?.reason, "sign-in", "an order stays one");
assert.equal(asksOwner("All 44 tests pass.\n\nShould I push it?", true, true)?.reason, "approve");
const { inTheForm } = await import("../lib/autopilotRules.ts");
assert.ok(inTheForm(`${report}\n\nTESTS: none`) && inTheForm("Built it.\n\n**FOR ME:**\n- Which colour?") && !inTheForm(report) && !inTheForm(undefined));
assert.ok(inTheForm("Built it.\n\nTESTS:\n- open the page") && !inTheForm("Built it.\n\nTests: 212 pass") && !inTheForm("Built it.\n\nTests to run:\n- open the page"));
assert.equal(asksOwner("I stopped here: the barn's sign-in has expired, and I can't deploy without it.", true, true)?.reason, "sign-in", "it stands still for it");
console.log("ok - its ending says whether it needs the owner");
