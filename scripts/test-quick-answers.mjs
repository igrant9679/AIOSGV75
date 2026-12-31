// Rule 302: the answers a kept question has as buttons. node --experimental-strip-types scripts/test-quick-answers.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { quickAnswers, DONE_IT, YES_NO, YES_SURE } = await import("../lib/needsYouRules.ts");
const { untilFooter, harvestForMe } = await import("../lib/autopilotRules.ts");

let n = 0;
const test = (name, f) => {
  f();
  n++;
  console.log(`ok ${name}`);
};
const is = (say, sure, list) => {
  for (const q of list) {
    const a = quickAnswers(q);
    assert.deepEqual(a.say, say, q);
    assert.equal(a.sure === true, sure, q);
    assert.equal(a.text, q);
  }
};

test("a plain question has Yes and No", () =>
  is(YES_NO, false, [
    "May I rename the shop to Oakfield? That is what its sign says.",
    "Should prices end in .95, as the old shop's do?",
    "The sign is old. Shall I draw a new one?",
    "May I correct two lines on the About page that aren't right: “Open on Sunday” and “Free parking”?",
    "Is the shop closed on Monday?",
    "Should orders from people who aren't members ring the bell?",
    "The page is ready. Do you want it in the menu?",
  ]));
test("by when it has to be answered is no question of its own", () => {
  is(YES_NO, false, ["May I rename the shop to Oakfield? Answer before Monday 4 January, 8 AM.", "Should the sign be blue? Please answer by 5 PM ET on Friday.", "May I move the opening hours? Decide until noon tomorrow."]);
  is([DONE_IT], false, ["Renew the card for the domain. Answer before 9 January."]);
  is([], false, ["Which colour? Answer before Monday.", "Is the colour right? Answer by Monday and tell me which one instead.", "Confirm by Friday which page goes."]);
});
test("a yes that costs money, reaches people or can't be undone takes a second tap", () => {
  is(YES_NO, true, ["Should the newsletter go out on Monday morning?", "Should the spring offer go to all 212 customers?", "May I publish the page? Answer before Friday."]);
  is(YES_NO, true, ["May I send the letter to the supplier?", "Should the old orders be deleted?", "May I buy the domain?", "May I write one sample text, to judge how well it reads? It costs a small amount of credit.", "Should events made by hand invite only the members, as the others do?"]);
  assert.notEqual(YES_SURE, YES_NO[0]);
});
test("“any of them?” is answered whole by No only", () => is(["No"], false, ["Should any of the nine bookings come back? Three are for tomorrow.", "Do you have a logo?", "Is there a second shop?"]));
test("something to do has “It’s done”", () =>
  is([DONE_IT], false, [
    "Copy the folder from the old PC. The list can't be made without it.",
    "Before 5 PM ET on Friday, open the newer of the two letters, or sign in and press Send again once.",
    "For the order form on your website, paste the shop's number into the page and approve the two steps.",
    "Turn alerts on for your own phone: open Notifications, press \"Turn on\", then \"Send a test\". Tell me if nothing shows.",
    "Please restart the router.",
    "Printer: plug it in again.",
  ]));
test("a question whose yes is something the owner does has “It’s done” and No", () =>
  is([DONE_IT, "No"], false, [
    "Do you want card payments? If so, add the shop's number in Settings.",
    "Should the shop have a mailbox? None is connected. Connect one in Settings, or tick the shared one.",
    "Should every order ring the bell? I left it off. To turn it on, go to Settings and tick “Every order”.",
    "Would you sign in on the shop's page?",
  ]));
test("what one tap wouldn't answer whole has the box alone", () =>
  is([], false, [
    "Which price should the small box have?",
    "May I write to the supplier or call them?",
    "May I rename it? And may I move it?",
    "Who can answer the questions about the shop? Make that person a link.",
    "Please review the ten letters and tell me what to change.",
    "Choose a colour for the sign.",
    "Do you know when the shop opens?",
    "May I restart the till? Save your work first.",
    "Shouldn't the sign be blue?",
    "Should the title change? Tell me the new one.",
    "The sign is old.",
    "",
  ]));
test("answers a session writes out are its buttons, and leave the question's text", () => {
  assert.deepEqual(quickAnswers("Which colour should the sign have? [blue | red | as it is]"), { text: "Which colour should the sign have?", say: ["blue", "red", "as it is"] });
  assert.deepEqual(quickAnswers("May I hide it? [yes | no | yes, but later]").say, ["Yes", "No", "Yes, but later"], "the same Yes and No as beside every other question");
  assert.deepEqual(quickAnswers("Which street? [north | yesterday's]").say, ["north", "yesterday's"]);
  // not a list of answers: the text stays as it is
  for (const q of ["See the page [here](https://example.com/a|b)", "Which one? [blue]", "Which one? [blue | ]", `Which one? [blue | ${"x".repeat(61)}]`]) {
    assert.equal(quickAnswers(q).text, q);
    assert.deepEqual(quickAnswers(q).say, [], q);
  }
  const line = "Which colour should the sign have? [blue | red]";
  assert.deepEqual(harvestForMe(`Done.\n\nFOR ME:\n- ${line}\nTESTS: none`), [line]);
});
test("a long question is kept whole", () => {
  const long = `May I press “Look again” on the four pages? ${"It shows which of them still need a person. ".repeat(8)}Nothing is sent.`;
  assert.ok(long.length > 300 && long.length < 600);
  assert.deepEqual(harvestForMe(`Done.\n\nFOR ME:\n- ${long}`), [long]);
  const [cut] = harvestForMe(`Done.\n\nFOR ME:\n- ${"word ".repeat(200)}`);
  assert.ok(cut.length <= 600 && cut.endsWith("word…"), cut.slice(-20));
});
test("a run is told how to ask for one tap", () => assert.match(untilFooter({ goal: "", turns: 1, until: { live: false }, forMe: [] }), /yes or no answers it; is it a choice, write the answers out at its end/));
console.log(`${n} groups ok`);
