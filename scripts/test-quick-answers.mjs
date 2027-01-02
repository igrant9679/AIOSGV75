// Rule 302: the answers a kept question has as buttons. node --experimental-strip-types scripts/test-quick-answers.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { quickAnswers, twoTaps, sureWords, isCostly, DONE_IT, YES_NO, YES_SURE, NO_SURE } = await import("../lib/needsYouRules.ts");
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
    assert.equal(a.sure ?? false, sure, q);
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
    "Is it all right that the till keeps who opened the drawer and when? If not, I'll turn it off.",
    "May I note where each box stands and how?",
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
    "Should the shop open on Sunday, and when?",
    "Should the shop open on Sunday and when?",
    "Do you know who opened the drawer and when?",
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
test("a list of answers with the time behind it, or a word of ours in it, is still that list", () => {
  assert.deepEqual(quickAnswers("Should the sign change? [to blue | to red | leave it] Answer before Friday."), { text: "Should the sign change? Answer before Friday.", say: ["to blue", "to red", "leave it"] });
  assert.deepEqual(quickAnswers("What is the shop on Monday? [open | closed]."), { text: "What is the shop on Monday?", say: ["open", "closed"] });
  // …and one that can't be buttons isn't answered by yes or no
  for (const q of ["Should the sign [front | back] be painted?", `Should it change? [to blue | ${"x".repeat(61)}]`, "Should it change? [to blue | to red] If not, call the painter."]) assert.deepEqual(quickAnswers(q), { text: q, say: [] }, q);
});
test("“Would you like …?” asks yes or no; only a task is “done”", () => {
  is(YES_NO, true, ["Would you like me to delete the old orders for good?"]);
  is(YES_NO, false, ["Would you like the sign in blue?", "Would you prefer the small box?", "Can you see the new page?", "Would you like me to rename the shop?", "Should the list be cleaned? Open orders stay as they are."]);
  is([DONE_IT, "No"], false, ["Could you please restart the router?", "So, can you plug the printer in again?"]);
  is([DONE_IT], false, ["Connect Gmail so mail can come in.", "Approve the change that is waiting.", "Order 200 boxes."]);
  is([], false, ["Order 1042 is still unpaid: the customer says they paid.", "Could you check whether the light is on?", "Could you describe the sign?", "Would you like me to clean the list? Check it first."]);
});
test("no button where a no would let it happen", () =>
  is([], false, ["Would you mind if I move it?", "Do you mind if I delete the old photos?", "Is there any reason not to delete the old backups?", "Do you have any objection to me sending the newsletter?", "Does anything speak against deleting them?"]));
test("where a no may cost as much as a yes, both take a second tap", () => {
  is(YES_NO, "all", ["May I keep the old photos? If not, I delete them for good.", "May I keep the old photos? Otherwise they are deleted on Monday.", "Is the old list still needed? If it isn't, I delete it.", "Should the old photos stay? I would delete them."]);
  is(["No"], "all", ["Is there anything I should keep before I delete them?"]);
  is(YES_NO, true, ["I merge it and push it to the main branch. Sound right?", "I send the letter to all members. Does that look good to you?"]);
  assert.deepEqual(["Yes", "No"].map((w) => [twoTaps("all", w), twoTaps(true, w), twoTaps(undefined, w)]), [[true, true, false], [true, false, false]]);
  assert.deepEqual(["Yes", "yes", "No", "the red one"].map(sureWords), [YES_SURE, YES_SURE, NO_SURE, "the red one"]);
});
test("written-out answers take the second tap too", () => {
  const taps = (q) => { const a = quickAnswers(q); return a.say.filter((w) => twoTaps(a.sure, w)); };
  assert.deepEqual(taps("Should I delete the old orders for good? [yes | no]"), ["Yes"]);
  assert.deepEqual(taps("What about the old list? [keep it | delete it]"), ["delete it"]);
  assert.deepEqual(taps("Which sign should I order? [the blue one | the red one | none]"), ["the blue one", "the red one"]);
  assert.deepEqual(taps("Which colour? [blue | red | as it is]"), []);
  assert.deepEqual(taps("What about the photos? [No, delete them all | leave them]"), ["No, delete them all"]);
});
test("money, other people and no way back, in other words", () => {
  is(YES_NO, true, ["May I post it on the shop's page?", "May I reply to the customer?", "May I write to Dana?", "May I remove the old customer records?", "May I order 200 boxes?", "May I put the page live?", "May I roll it out to everyone?", "Should the 40 photos be removed? They can’t be brought back.", "May I cancel the booking?", "May I share the folder with the painter?", "May I push the change?"]);
  is(YES_NO, false, ["May I remove the extra space?", "May I order the list by date?", "Should the post on the About page be blue?", "Should the live chart show the week?", "May I call the page “News”?", "Should the order of the names change?"]);
  assert.equal(isCostly("May I tell the customers page to load faster?"), false);
});
test("a plain remark behind the offered answers leaves them buttons (rule 368)", () => {
  assert.deepEqual(quickAnswers("Which bed first? [the long one | the round one] The round one gets the most sun."), { text: "Which bed first? The round one gets the most sun.", say: ["the long one", "the round one"] });
  for (const s of ["Which bed first? [the long one | the round one] If not, name another.", "Which bed first? [the long one | the round one] And which one second?", "Which bed first? [the long one | the round one] Send me the plan."])
    assert.deepEqual(quickAnswers(s), { text: s, say: [] }, s);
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
