// node --experimental-strip-types scripts/test-needs-you.mjs : the "waiting on you" rule (lib/needsYouRules.ts, rule 68)
import assert from "node:assert/strict";
const { asksOwner } = await import("../lib/needsYouRules.ts");

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log("ok", name);
};
const r = (s) => asksOwner(s)?.reason ?? null;

t("the WordPress sign-in that started this", () => {
  const reply =
    "I haven't deleted anything yet, because the WordPress sign-in has expired again. The browser pane is open on the sign-in page for `skb.nwm.temporary.site`.\n\nOnce you're signed in, I'll first confirm that nothing on the site uses the two images. Then I'll delete the old share image and HostGator's automatic WebP copy, and check that every image and link preview still loads.";
  assert.equal(r(reply), "sign-in");
  assert.match(asksOwner(reply).text, /sign/i);
});
t("sign in asked plainly", () => {
  assert.equal(r("Please sign in to LinkedIn in the browser pane, then tell me and I'll carry on."), "sign-in");
  assert.equal(r("The login has expired. You'll need to log in again before I can publish."), "sign-in");
});
t("a real question at the end", () => {
  assert.equal(r("I found two old images that nothing links to.\n\nShould I delete them?"), "approve");
  assert.equal(r("There are three folders called Vault.\n\nWhich one is the live one?"), "question");
});
t("an approval asked", () => {
  assert.equal(r("The plan is ready. Ready to place the order: laptop stand, $51.25. Confirm and I'll go ahead."), "approve");
});
t("an action asked of the owner", () => {
  assert.equal(r("The firewall rule needs an administrator. Please run admin-fixes.ps1 on that PC, then let me know."), "action");
  assert.equal(r("Once you've clicked Send to my other machines, I'll check that both connect."), "action");
});
t("finished replies are not waits", () => {
  assert.equal(r("Done. All six machines are on 6459710 and linked through the web front."), null);
  assert.equal(r("Fixed the bug and the tests pass.\n\nWant me to also update the docs?"), null);
  assert.equal(r("Everything is deployed.\n\nLet me know if you need anything else."), null);
  assert.equal(r("Done — the report is in the vault. If you'd like, I can also send it to Telegram."), null);
  assert.equal(r(""), null);
  assert.equal(r(null), null);
});
t("a sign-in mentioned in passing in finished work is not a wait", () => {
  assert.equal(r("Added passkey sign-in to the web front; the tests pass and it's deployed."), null);
});
t("code blocks don't count", () => {
  assert.equal(r("Here is the fix:\n\n```js\nif (loggedIn) login()\n```\n\nIt's committed."), null);
});
t("reports that nothing waits are not waits", () => {
  assert.equal(r("All six machines are up.\n\nNothing is waiting on you and there are no pending approvals."), null);
  assert.equal(r("I haven't asked it yet, so I can't say whether anything is waiting on you."), null);
  assert.equal(r("Two designs are ready.\n\nWant either?"), null);
});
t("what a reply only reports about other sessions is not this session's wait (rule 214, 2026-12-25)", () => {
  // the reply that raised the false alarm: a list of what other sessions and pages wait for
  const report =
    "When it arrives, I'll check that its title is right.\n\nThese were still waiting on you when I last looked this afternoon:\n- **Publisher app session (WINAI5):** needs your go-ahead.\n- **Website session (Idris-2):** has a question for you.\n- **Updates page:** two site updates each need a Yes.";
  assert.equal(asksOwner(report), null);
  for (const s of [
    "Publisher app session (WINAI5): needs your go-ahead.",
    "The Publisher app session on WINAI5 is still waiting for your go-ahead.",
    "On WINAI5, the Publisher app session needs your go-ahead.",
    "Everything is deployed. Another session is waiting for your approval.",
    'Two other sessions are still waiting for your go-ahead: Legion7 "Push the pages?" and WINAI5 "Push the lists?".',
    "All done.\n\nYour other sessions:\n- Website on Idris-2: waiting for your approval\n- Shop on Legion7: needs your go-ahead",
    "All done.\n\nWaiting on you:\n- Publisher app session (WINAI5): needs your go-ahead.\n- Website session (Idris-2): needs your sign-in to WordPress.",
    "All done.\n\nThese are waiting for you:\n\n- Publisher app session (WINAI5): needs your go-ahead.",
    "The Publisher session's handoff on WINAI5 still says the Railway sign-in has expired.",
    "No session has started waiting on you since the update.",
  ])
    assert.equal(asksOwner(s), null, s);
});
t("a real ask that mentions a session is still a wait", () => {
  for (const [s, why] of [
    ["This session needs your go-ahead to delete the folder.", "approve"],
    ["The Publisher session needs your go-ahead, so please approve it there.", "approve"],
    ["The Velocity session needs you to log in again.", "sign-in"],
    ["The Railway session has expired. Please log in and I'll carry on.", "sign-in"],
    ["The Chrome session needs your approval to install the extension.", "approve"],
    ["Restarting the Publisher session needs your go-ahead.", "approve"],
    ["Closing the other sessions needs your approval.", "approve"],
    ["Idle sessions need your go-ahead to be closed.", "approve"],
    ["The plan for the Publisher session needs your approval.", "approve"],
    ["The Publisher session's draft needs your approval before I can publish it.", "approve"],
    ["The Publisher session needs your approval so that I can merge its branch.", "approve"],
    ["Should I tell the Publisher session it has your go-ahead?", "approve"],
    ["Which Publisher session wants the update?", "question"],
    ["No reply has come yet, and the release is waiting on you to approve it.", "approve"],
  ])
    assert.equal(r(s), why, s);
  // a mixed list keeps this session's own part, and says only that
  const mixed = asksOwner("Waiting on you:\n- Approve the invoice draft: it needs your go-ahead.\n- Publisher app session (WINAI5): needs your go-ahead.");
  assert.equal(mixed.reason, "approve");
  assert.equal(mixed.text.includes("Publisher"), false);
  // its own ask stands above a closing report: that is what waits, not the report
  const above = asksOwner("The sign-in page is open on WINAI5. Sign in there, then click Signed in.\n\nTwo other sessions are waiting for your go-ahead:\n- **Legion7 · Shop:** \"Push the ten corrected pages?\" (Yes, push / Not yet)\n- **Idris-2 · Website:** \"Push the lists to main?\" (Yes, push to main / Not yet)");
  assert.equal(above.reason, "sign-in");
  assert.match(above.text, /sign-in page is open/);
});
t("a session that waits for its own work goes on by itself: not a wait (2026-12-26)", () => {
  for (const s of [
    "The new release is going onto the machines now. I'll carry on when the machines report they're updated.",
    "I counted the files first, so I can compare. I'll continue once the build has finished.",
    "I'll resume after the test suite passes.",
    "Two agents are still reading the logs. I will continue as soon as both agents are done.",
    "I'll wait until then, and I'll carry on when the last render job completes.",
  ])
    assert.equal(asksOwner(s), null, s);
  // the owner may be the one who does it: still an ask
  for (const s of [
    "I'll carry on when it's done.",
    "Press Update all on Fleet. I'll carry on when the update is done.",
    "I'll continue once the update is approved.",
    "I'll continue once you've run the tests and the tests are done.",
    "I'll carry on when the machine is back on.",
    "I'll continue once the file is there.",
    "Open PowerShell on the laptop and start the script. I'll continue when the script has finished.",
    "I'll carry on when the checks are done and the plan is confirmed.",
  ])
    assert.ok(asksOwner(s), s);
  assert.equal(asksOwner("Please restart the router. I'll carry on when the machines report they're updated.")?.reason, "action", "asked first, then waiting: still an ask");
});
t("a CLI whose login expired needs a sign-in", () => {
  assert.equal(r("Failed to authenticate: OAuth session expired and could not be refreshed"), "sign-in");
});
const { askFromTool, turnAsk } = await import("../lib/needsYouRules.ts");
t("the Claude app's wrap-up question (the ACF JV card)", () => {
  const input = { recap: "The SEWP page now shows business size…", ask: "Is acfjvllc.com the domain this site will move to?", actions: [{ label: "Yes, acfjvllc.com" }, { label: "Not decided yet" }] };
  const a = askFromTool("mcp__ccd_turn__wrap_up", input);
  assert.equal(a.reason, "question");
  assert.deepEqual(a.options, ["Yes, acfjvllc.com", "Not decided yet"]);
  assert.equal(askFromTool("mcp__ccd_turn__wrap_up", JSON.stringify(input)).text, input.ask);
  assert.equal(askFromTool("mcp__ccd_turn__wrap_up", { recap: "Done." }), null);
  assert.equal(askFromTool("mcp__ccd_turn__wrap_up", { recap: "x", ask: "Commit and push the crash logging?", actions: [{ label: "Commit & push" }] }).reason, "approve");
});
t("AskUserQuestion", () => {
  const a = askFromTool("AskUserQuestion", { questions: [{ question: "Which files should I delete?", options: [{ label: "Just the scratch file" }, { label: "All of them" }] }] });
  assert.equal(a.reason, "question");
  assert.deepEqual(a.options, ["Just the scratch file", "All of them"]);
  assert.equal(askFromTool("Bash", { command: "ls" }), null);
});
t("the last turn of a thread", () => {
  const wrap = { kind: "tool", name: "mcp__ccd_turn__wrap_up", input: JSON.stringify({ recap: "r", ask: "Is acfjvllc.com the domain?", actions: [{ label: "Yes" }] }) };
  // the app's order: the wrap-up tool, then the reply text
  assert.equal(turnAsk([{ kind: "user", text: "go" }, wrap, { kind: "assistant", text: "If acfjvllc.com is where the site is moving, I can fill that in." }]).text, "Is acfjvllc.com the domain?");
  // answered: the owner has the last word
  assert.equal(turnAsk([wrap, { kind: "assistant", text: "…" }, { kind: "user", text: "Yes" }]), null);
  assert.equal(turnAsk([{ kind: "user", text: "go" }, { kind: "assistant", text: "Done, all deployed." }]), null);
  assert.equal(turnAsk([{ kind: "user", text: "go" }, { kind: "assistant", text: "Please sign in to WordPress, then tell me." }]).reason, "sign-in");
});
t("the Claude app's branch, folder and plan cards", () => {
  const b = askFromTool("mcp__ccd_directory__propose_branch", { suggested: "fix/new-note-link-picker" });
  assert.equal(b.reason, "question");
  assert.match(b.text, /separate branch.*fix\/new-note-link-picker/);
  assert.deepEqual(b.options, ["New branch fix/new-note-link-picker", "Stay on the current branch"]);
  assert.equal(askFromTool("mcp__ccd_directory__request_directory", {}).reason, "action");
  assert.equal(askFromTool("ExitPlanMode", { plan: "x" }).reason, "approve");
});
t("an answered tool question no longer waits", () => {
  const q = { kind: "tool", name: "AskUserQuestion", input: JSON.stringify({ questions: [{ question: "Which one?", options: [{ label: "A" }] }] }) };
  assert.equal(turnAsk([{ kind: "user", text: "go" }, q]).text, "Which one?");
  assert.equal(turnAsk([{ kind: "user", text: "go" }, { ...q, output: "User chose A" }, { kind: "assistant", text: "Done with A." }]), null);
  // the wrap-up's result means nothing: the answer comes as the next message
  const wrap = { kind: "tool", name: "mcp__ccd_turn__wrap_up", input: JSON.stringify({ recap: "r", ask: "Ship it?" }), output: "shown" };
  assert.equal(turnAsk([{ kind: "user", text: "go" }, wrap]).text, "Ship it?");
});
const { suggestsNext } = await import("../lib/needsYouRules.ts");
t("a suggested next prompt (2026-12-03: the Daedalus Enhancements plan offer)", () => {
  const hub = "There's no output to see.\n\nIf you want the plan the note asks for, I can start a Claude session on Idris-2-16gb for it. Tell me the folder, or I'll use the MeYouSocial repository.";
  assert.equal(r(hub), null); // an offer, not a wait
  assert.equal(suggestsNext(hub).prompt, "Start a Claude session on Idris-2-16gb for it. Use the MeYouSocial repository.");
  assert.equal(suggestsNext("To get the plan, approve or re-send it in LevelUp. Or ask the Hub to start a planning session on Idris-2; it offers to do that now.").prompt, "Start a planning session on Idris-2");
  assert.equal(suggestsNext("Fixed the bug and the tests pass.\n\nWant me to also update the docs?").prompt, "Update the docs");
  assert.equal(suggestsNext("Done — the report is in the vault. If you'd like, I can also send it to Telegram.").prompt, "Send it to Telegram");
  assert.equal(suggestsNext("Everything is deployed.\n\nLet me know if you need anything else."), null);
  assert.equal(suggestsNext("Done. All six machines are on 6459710."), null);
  assert.equal(suggestsNext("Two designs are ready.\n\nWant either?"), null);
  assert.equal(suggestsNext(null), null);
});
const { checkFailureText, checkFixPrompt, ASK_LABEL } = await import("../lib/needsYouRules.ts");
t("a check that failed after a turn says what broke (2026-12-05: it showed only as a job named check: test)", () => {
  const nodeTail = [
    "> app@1.0.0 test",
    "> node test.js",
    "",
    "node:assert:152",
    "  throw new AssertionError(obj);",
    "  ^",
    "",
    "AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:",
    "",
    "-1 !== 5",
    "",
    "    at Object.<anonymous> (C:\\Users\\x\\Projects\\app\\test.js:3:8)",
    "    at node:internal/main/run_main_module:36:49 {",
    "  generatedMessage: true,",
    "  code: 'ERR_ASSERTION',",
    "  actual: -1,",
    "  expected: 5,",
    "  operator: 'strictEqual'",
    "}",
    "",
    "Node.js v24.22.3",
  ].join("\n");
  const m = checkFailureText("test", '"npm test" exited with code 1.', nodeTail);
  assert.match(m, /^The "test" check failed after this session's last turn: "npm test" exited with code 1\./);
  assert.match(m, /ERR_ASSERTION|AssertionError/, "the line that names the failure, not the stack or the version line");
  assert.ok(m.includes("Expected values to be strictly equal: -1 !== 5"), "a line ending in a colon carries on: " + m);
  assert.equal(m.includes("expected: 5,"), false, "not a line of the property dump");
  assert.equal(/Node\.js v|run_main_module/.test(m), false);
  assert.ok(m.length <= 400);
  // a compiler: the last error line
  const tsc = checkFailureText("types", '"npx tsc --noEmit" exited with code 2.', "src/a.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.\n\nFound 1 error in src/a.ts:3\n");
  assert.match(tsc, /Found 1 error|TS2322/);
  assert.match(checkFailureText("test", "x", " FAIL  src/sum.test.ts > adds" + String.fromCharCode(10) + "AssertionError: expected -1 to be 5" + String.fromCharCode(10) + " Test Files  1 failed (1)"), /1 failed|AssertionError: expected -1 to be 5/);
  // nothing printed: the reason alone; no reason: still a sentence
  assert.equal(checkFailureText("lint", '"npm run lint" exited with code 1.', ""), 'The "lint" check failed after this session\'s last turn: "npm run lint" exited with code 1.');
  assert.equal(checkFailureText("lint", undefined, ""), 'The "lint" check failed after this session\'s last turn.');
  // colour codes from a test runner don't reach a phone
  assert.equal(checkFailureText("test", "x", "\x1b[31mFAIL\x1b[0m sum.test.js").includes("\x1b"), false);
  assert.ok(checkFailureText("test", "x", "y".repeat(2000) + " error").length <= 400);
  const p = checkFixPrompt(m);
  assert.match(p, /after your last turn/, "the prompt speaks to the session");
  assert.match(p, /find the cause and fix it/);
  assert.equal(ASK_LABEL.check, "Its check failed");
});
const { answerOptions, autoModeStopped, permissionSays, stoppedStep } = await import("../lib/needsYouRules.ts");
t("a question's choices become one-tap answers, said exactly as sent", () => {
  assert.deepEqual(answerOptions(["Build Inbox", "Build Settings"]), ["Build Inbox", "Build Settings"]);
  assert.deepEqual(answerOptions(["  Yes,   acfjvllc.com ", "Not decided yet"]), ["Yes, acfjvllc.com", "Not decided yet"], "tidied, not reworded");
  assert.deepEqual(answerOptions(["Yes", "yes", "YES", "No"]), ["Yes", "No"], "no duplicates");
  assert.deepEqual(answerOptions(["Dismiss", "Open", "Ask it to fix this", "Keep going"]), ["Keep going"], "never one that reads like Daedalus's own button");
  assert.deepEqual(answerOptions(["x".repeat(61), "Short one"]), ["Short one"], "too long to read whole on a button: left out, never shortened");
  assert.equal(answerOptions(["a", "b", "c", "d", "e", "f", "g", "h"]).length, 6);
  assert.deepEqual(answerOptions(["ok", 5, null, { label: "x" }, "", "   "]), ["ok"], "only plain text");
  assert.deepEqual(answerOptions(["two" + String.fromCharCode(10) + "lines"]), ["two lines"], "one line");
  assert.deepEqual(answerOptions(["bell" + String.fromCharCode(7)]), [], "no control characters");
  assert.deepEqual(answerOptions("Build Inbox"), []);
  assert.deepEqual(answerOptions(undefined), []);
});

// ─── rule 241: an ask that can be answered from a phone, and what "they" are ───
const { opening, tapAnswers, namedWords, turnSays, ownersWord, actionsFor } = await import("../lib/needsYouRules.ts");
t("a short ask brings the sentence before it", () => {
  const a = asksOwner("I checked every form on the site.\n\nThe contact form loses the phone number when it is sent from a tablet. Shall I fix it?");
  assert.equal(a?.reason, "approve");
  assert.equal(a?.text, "The contact form loses the phone number when it is sent from a tablet. Shall I fix it?");
  // in a paragraph of its own: the end of the one above
  assert.equal(asksOwner("The logo on the start page is the old one.\n\nShould I put the new one there?")?.text, "The logo on the start page is the old one. Should I put the new one there?");
  // one that says it all stays as it is
  const long = "Do you want the new price list on the start page, or only on the page with the prices?";
  assert.equal(asksOwner(`The list is ready.\n\n${long}`)?.text, long);
});
t("a choice names what is offered", () => {
  const a = asksOwner("Three things are left:\n\n1. The menu on a phone: it covers the logo.\n2. The search page - no results show.\n3. The footer.\n\nWhich one first?");
  assert.equal(a?.reason, "question");
  assert.equal(a?.text, "The menu on a phone / The search page / The footer. Which one first?");
});
t("an ask that opens a list isn't cut at its number", () => {
  const a = asksOwner("The page is online.\n\nStill waiting on you:\n1. Sign in to the mail account again so the form can send.\n2. Pick a photo.");
  assert.ok(a);
  assert.doesNotMatch(a.text, /\b\d[.)]$/);
  assert.match(a.text, /Sign in to the mail account again/);
  assert.doesNotMatch(asksOwner("Waiting on you:\n- Please run the installer on the laptop.")?.text ?? "", /^(?:waiting|-)/i);
});
t("it never grows past what an alert holds", () => {
  for (const s of [`${"The first part of the plan is done and the second one is nearly there, with all its pages. ".repeat(9)}Shall I go on?`, `${"word ".repeat(200)}. Shall I go on?`]) {
    const a = asksOwner(s);
    assert.ok(a.text.length <= 240, String(a.text.length));
    assert.match(a.text, /Shall I go on\?$/);
  }
});
t("'as soon as they finish' is the session's own work when the sentence before says what runs", () => {
  for (const s of [
    "The release checks are running. I'll carry on as soon as they finish.",
    "The plan needs the two research reports, which are still running. I'll continue as soon as they come back.",
    "I'm waiting on the check of the new address. I'll continue as soon as it lands.",
    "Waiting for the build to finish. I'll resume when it's ready.",
    "Waiting for the build to finish — I'll resume when it's ready.",
    "Nothing else can start until then. I'll continue when the notification arrives.",
    "One last check in 4 minutes, then I'll hand it over to you.",
  ])
    assert.equal(asksOwner(s), null, s);
  for (const s of [
    "The sign-in page is open on the laptop. I'll carry on as soon as it is done.",
    "The installer is running and asks for your approval. I'll carry on as soon as it finishes.",
    "Press Update all, then the checks are running. I'll carry on as soon as they finish.",
    "The two photos are still missing. I'll carry on as soon as they come back.",
    "It's over to you.",
  ])
    assert.ok(asksOwner(s), s);
});
t("a reply's opening words on one line", () => {
  assert.equal(opening("## Done\n\nThe **header** is fixed in `head.html`:\n- the logo\n- the menu", 300), "Done. The header is fixed in head.html: the logo · the menu");
  assert.equal(opening("one two three four", 12), "one two…");
  assert.equal(opening("```\nonly code\n```", 40), "``` only code ```");
  assert.equal(opening("", 40), "");
});
t("a plain yes / no question gets Yes and No (rule 242)", () => {
  const yes = (s) => assert.deepEqual(tapAnswers(asksOwner(`The fix is ready and tested.\n\n${s}`)), ["Yes", "No"], s);
  yes("Shall I commit this change and deploy it to producerstudio.app?");
  yes("Should I add a warning on the step?");
  yes("Close it and reopen it normally when convenient. Should I commit and push this to main so it goes live?");
  yes("Items 1 and 2 can go into today's page. Shall I build those two now?");
  yes("This fits the page from my last message. Shall I build it?");
  yes("Do you want it in the next release?");
  yes("Is that OK?");
  yes("Does that sound right?");
  yes("The plan stands: shall I start?");
});
t("no buttons when a yes could mean more than one thing", () => {
  const box = (s) => {
    const a = asksOwner(`The fix is ready and tested.\n\n${s}`);
    assert.ok(a, `still an ask: ${s}`);
    assert.deepEqual(tapAnswers(a), [], s);
  };
  box("Should I use the blue logo or the green one?");
  box("Which one shall I build first?");
  box("Shall I commit and push, and do I have your go-ahead for the checks?");
  box("1. Is the address right?\n2. Shall I publish it?");
  box("Which machine is that?\n\nAnd to be sure: shall I remove Hermes there?");
  box("Could you paste the log here?");
  box("What would you like next?");
  box("Confirm and I'll go ahead.");
  box("Please sign in to the site, then I'll carry on.");
});
t("no one-tap yes for what can't be taken back, costs money or reaches people", () => {
  for (const s of ["Should I delete them?", "Shall I send the note to the client?", "Shall I turn off the backup?", "It removes the 26 accounts for good. Shall I go ahead?", "Shall I score it on the live server, for about 40 cents?", "Shall I buy the domain?", "Shall I force-push it?"]) {
    const a = asksOwner(`The fix is ready.\n\n${s}`);
    assert.ok(a, s);
    assert.deepEqual(tapAnswers(a), [], s);
  }
});
t("a question cut short has no buttons: a yes to what isn't shown is no answer", () => {
  const long = `Shall I ${"change the header on every page and the footer below it and ".repeat(5)}publish it?`;
  const a = asksOwner(`Ready.\n\n${long}`);
  assert.ok(a && !a.text.endsWith("?"));
  assert.deepEqual(tapAnswers(a), []);
});
t("a card's own choices are tapped only when the turn is over", () => {
  const card = askFromTool("mcp__ccd_turn__wrap_up", { recap: "Done", ask: "Which next?", actions: [{ label: "Build Inbox" }, { label: "Build Settings" }] });
  assert.deepEqual(tapAnswers(card), ["Build Inbox", "Build Settings"]);
  assert.deepEqual(tapAnswers(askFromTool("AskUserQuestion", { questions: [{ question: "Which?", options: [{ label: "A" }, { label: "B" }] }] })), []);
  assert.deepEqual(tapAnswers({ reason: "check", text: "The check failed", yesNo: true }), []);
  assert.deepEqual(tapAnswers(null), []);
  assert.deepEqual(tapAnswers(turnAsk([{ kind: "user", text: "go" }, { kind: "assistant", text: "Built.\n\nShall I commit it?" }])), ["Yes", "No"]);
});
t("rule 251: an offer of new work is a suggestion, not a wait", () => {
  for (const s of ['When you want the next improvement, say "go ahead with the next one".', 'When you\'re ready for another, just say "next".', "If you want something new built, tell me what."]) assert.equal(asksOwner(`Both networks run it.\n\n${s}`), null, s);
  assert.deepEqual(suggestsNext('Both networks run it.\n\nWhen you want the next improvement, say "go ahead with the next improvement".').prompt, "go ahead with the next improvement");
  assert.equal(suggestsNext('It is built and tested.\n\nFor you:\n1. Say "push the release now" when you want this live.').prompt, "push the release now");
  assert.equal(suggestsNext('Done.\n\nCards without a figure now say "Not enough data".'), null, "what a screen says is no order");
  assert.ok(asksOwner('It is built and tested.\n\nWhen you want this live, say "push it" and please confirm the time.'));
  assert.ok(asksOwner("Built.\n\nWhen you're ready, press Update all. I'll carry on when you have."));
});
t("rule 251: what a screen or a list says about waiting is a report", () => {
  assert.equal(asksOwner('Its report shows up as one line ("1 filed, 0 waiting for you"), and the schedule is set for Monday.'), null);
  assert.equal(asksOwner('The write-up is updated, with the update listed under "Waiting on you".'), null);
  assert.equal(asksOwner("Seven are filed and 0 are waiting for you."), null);
  assert.ok(asksOwner("Seven are filed and two are waiting for you."));
});
t("rule 251: its own recording is work, and another session's question is that session's", () => {
  assert.equal(asksOwner("The first recording is under way.\n\nI'll carry on when the first recording is done."), null);
  assert.equal(asksOwner("The three checks are running. I'll carry on as soon as they finish."), null);
  assert.equal(asksOwner('Still open:\n- **Acme session on PC-06:** it asks "Push the sign-in fix live?" The buttons are in that network\'s Inbox.'), null);
  const a = asksOwner('**Waiting on you**\n- **Acme session on PC-06:** it asks "Push the fix live?" The buttons are in its Inbox.\n- **The mail sign-in on PC-1:** it runs out tomorrow. Press **Sign in again** on its card.');
  assert.equal(a.reason, "sign-in");
  assert.match(a.text, /^The mail sign-in on PC-1/);
  // a session that is named without its machine, for a web sign-in, still counts
  assert.ok(asksOwner("The Acme session needs you to log in to the site."));
});
t("rule 257: carrying on when its own checks finish is work, however it is put", () => {
  assert.equal(asksOwner("Full run is going (about four minutes). I'll carry on as soon as it reports."), null);
  assert.equal(asksOwner("The longest check suites are still running, and I'll carry on when they finish: a last look at the phone layout, then saving the work."), null);
  assert.ok(asksOwner("The checks are going well. Please sign in to the site; I'll carry on when you have."));
  assert.ok(asksOwner("I'm going to need the site's password reset. I'll carry on as soon as you say it's done."));
});
t("rule 262: a permission alert says what the yes is for", () => {
  const ask = "Claude needs your permission to use Bash";
  const bash = { name: "Bash", what: "npm test -- shop" };
  assert.equal(permissionSays(ask, [bash]), `${ask}: npm test -- shop`);
  assert.equal(permissionSays(`${ask}.`, [{ name: "Read", what: "a.txt" }, bash]), `${ask}: npm test -- shop`);
  assert.equal(permissionSays("Claude needs your permission to use Send Message", [{ name: "mcp__mail__send_message", what: "to: the shop" }]), "Claude needs your permission to use Send Message: to: the shop");
  assert.equal(permissionSays(ask, [bash, { name: "Bash", what: "git push" }]), ask, "two at once: neither is claimed");
  assert.equal(permissionSays(ask, [{ name: "Bash", what: " " }]), ask, "one that must not be shown");
  assert.equal(permissionSays(ask, []), ask);
  assert.equal(permissionSays("Shall I go on?", [bash]), "Shall I go on?");
  assert.ok(permissionSays(ask, [{ name: "Bash", what: "x".repeat(900) }]).length < 260);
});
t("rule 284: a step auto mode refused is named, not called \"Bash\"", () => {
  const ask = "Claude needs your permission to use Bash";
  assert.equal(stoppedStep(ask, { name: "Bash", what: "Merge pull request 12 and confirm it is live." }), "Auto mode stopped a step: Merge pull request 12 and confirm it is live. Allow or refuse it in the session's own window.");
  assert.equal(stoppedStep(ask, { name: "Bash", what: "" }), "Auto mode stopped a step (Bash). Allow or refuse it in the session's own window.", "one that holds a key is not shown");
  assert.ok(stoppedStep(ask, { name: "Bash", what: "x".repeat(900) }).length < 300);
  assert.equal(stoppedStep(ask, { name: "Read", what: "a.txt" }), null, "the notice is about another call");
  assert.equal(stoppedStep(ask, null), null);
  assert.equal(stoppedStep("Shall I go on?", { name: "Bash", what: "x" }), null);
  const denied = "Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Destructive or Unwanted Actions].";
  assert.equal(autoModeStopped("automode-blocked", "whatever it says"), true);
  assert.equal(autoModeStopped(undefined, denied), true, "a version that doesn't mark it");
  assert.equal(autoModeStopped("user-rejected", denied), false);
  assert.equal(autoModeStopped(undefined, `the log says: ${denied}`), false, "a command that printed it");
});
const says = (s) => namedWords(s)?.say ?? null;
t("rule 263: the words a reply names are the buttons, exactly", () => {
  const push = 'The checkout page is built and tested.\n\n**For you:**\n1. Say "push the release now", then press Update all.\n2. Try it on your phone.';
  assert.deepEqual(suggestsNext(push), { text: 'Say "push the release now", then press Update all.', prompt: "push the release now", say: ["push the release now"] });
  for (const [s, want] of [
    ['Say "go" and I\'ll start.', ["go"]],
    ["Say **Go** and I'll write it.", ["Go"]],
    ['Just say **"continue"** whenever you\'re ready.', ["continue"]],
    ['It goes out tomorrow unless you say "release now".', ["release now"]],
    ['Nothing changes until you say "push it."', ["push it"]],
    ['To act: say "pin the ten" and I\'ll run it.', ["pin the ten"]],
    ['It is waiting for your "push the release now".', ["push the release now"]],
    ['I\'m holding it for your "go live".', ["go live"]],
    ['The change is still waiting on your word: "push it" to release today.', ["push it"]],
    ['To put this live: 1. Say "push the release now". 2. Press Update all.', ["push the release now"]],
    ['It isn\'t live yet; say "push it" when you want it.', ["push it"]],
    ['Come back here and say "carry on with the shop".', ["carry on with the shop"]],
    ['I\'ll hold it for you to say "send the plan".', null], // writing to people: typed (below)
  ]) assert.deepEqual(says(`Built.\n\n${s}`)?.length ? says(`Built.\n\n${s}`) : null, want, s);
});
t("rule 263: several, in the order they stand, each once", () => {
  assert.deepEqual(says('Reply "go" to start, or "hold" if you want to test it first.'), ["go", "hold"]);
  assert.deepEqual(says('Say "phase 1", "phase 2" or "both".'), ["phase 1", "phase 2", "both"]);
  assert.deepEqual(says("Say **a**, **b**, or **c**."), ["a", "b", "c"]);
  assert.deepEqual(says('It goes live when you say "push it".\n\nDetails.\n\nSay "Push it" for that, or say "next one" for the next.'), ["push it", "next one"]);
  assert.equal(says(`Say ${Array.from({ length: 9 }, (_, k) => `"step ${k + 1}"`).join(", ")}.`).length, 6);
});
t("rule 263: what something shows, or a program asks, is no order", () => {
  for (const s of [
    'The page may still say "up to date" for a minute.',
    'Pages will say "updating".',
    'The button used to say "Sent".',
    'Cards without a figure now say "No data".',
    'The cards, once refreshed, say "No data".',
    'They are shown as chips, and say "new this week".',
    'Health will also say "all well".',
    'In the menu, type "Teams updates".',
    'Each has a quick action; you said "keep building".',
    'If it asks about the gallery, answer "Y".',
    'Administrator prompt: say "Yes" once.',
    'It can now answer "how do I" questions.',
    'Two things would help: tell me "which page" you were on.',
    'Say "not enough signal yet" rather than guess.',
    'Reply "pin ids 7, 9, …" for some of them.',
    'Say "push to <owner>/<name>" with yours.',
    'The other session is told not to push until you say "push".',
    'Its short answer: **the page is fine**.',
    '> Say "yes please" to our offer\n\nThat is the draft.',
    'For example, say "remind me on Friday".',
    'On your "Yes": that one was for the test card.',
  ]) assert.equal(says(`Done.\n\n${s}`), null, s);
});
t("rule 263: what can't be taken back is the owner's to type", () => {
  const s = suggestsNext('Say "delete the old copies" and they are gone.');
  assert.deepEqual([s.say, s.prompt], [[], "delete the old copies"]);
  assert.deepEqual(says('Say "go" and I\'ll delete the 40 old copies.'), [], "a bare go says nothing of what it does");
  assert.deepEqual(says('Say "clear the test copies" and I\'ll delete the 40 old ones.'), ["clear the test copies"]);
});
t("rule 263: words said after doing something are waited for", () => {
  const a = asksOwner('The plugin is built.\n\nSign in there and say "done", and I\'ll put it on the site.');
  assert.deepEqual([a.reason, a.say, tapAnswers(a)], ["sign-in", ["done"], ["done"]]);
  assert.equal(r('Add the shop\'s address there, then say "retry" and I\'ll go straight in.'), "action");
  assert.equal(r('Say "go" and I\'ll start on it.'), null, "an offer stays an offer");
});
t("rule 263: a wait shows the words beside its question", () => {
  const a = asksOwner('The sign-in on the shop\'s site runs out tomorrow, so please sign in again.\n\nSay "push it" when you want the fix live.');
  assert.deepEqual([a.reason, tapAnswers(a)], ["sign-in", ["push it"]]);
  assert.match(a.text, /sign in again\. Say "push it"/);
  const b = asksOwner('To put it live:\n1. Say "push the release now".\n\nOptional: I could add a switch for this. Do you want it?');
  assert.deepEqual(tapAnswers(b), ["Yes", "No", "push the release now"]);
  assert.match(b.text, /^Say "push the release now"\. .*Do you want it\?$/);
  assert.deepEqual(tapAnswers(asksOwner('It is built. Say "go" to start.\n\nShall I commit it?')), ["Yes", "No"], "a bare go beside Yes and No would leave open what for");
  const c = asksOwner('Please sign in to the shop.\n\nWhen you want the next one, say "go ahead with the next one".');
  assert.deepEqual(tapAnswers(c), [], "the next piece of work isn't the answer to this one");
});
t("rule 263: a thread's own page, and what Autopilot may not say", () => {
  const u = { kind: "user", text: "build it" };
  assert.deepEqual(turnSays([u, { kind: "assistant", text: 'Built. Say "push it" and it goes live.' }, { kind: "note", text: "x" }]).say, ["push it"]);
  assert.equal(turnSays([{ kind: "assistant", text: 'Say "push it".' }, u]), null);
  assert.equal(ownersWord(suggestsNext('Built. Say "push the release now" when you want this live.')), true);
  assert.equal(ownersWord(suggestsNext("Built.\n\nWant me to also merge it into the main line?")), true);
  assert.equal(ownersWord(suggestsNext('Say "phase 2" and I\'ll add the search box.')), false);
  assert.equal(ownersWord(suggestsNext("Done.\n\nWant me to also update the docs?")), false);
});
t("rule 263: an assistant doesn't get a button that puts something live", () => {
  const b = (prompt, answers = 1) => ({ path: "/api/hub/sessions", body: { action: "reply", prompt, ...(answers ? { answers } : {}) } });
  const dismiss = { path: "/api/board", body: { action: "dismiss", ids: ["next:1"] } };
  const all = [b("push the release now"), b("go ahead with the product pages"), dismiss];
  assert.deepEqual(actionsFor(all, "owner"), all);
  assert.deepEqual(actionsFor(all, "member"), [all[1], dismiss]);
  assert.deepEqual(actionsFor([b("go")], "member", 'Say "go" and I will publish it.'), []);
  assert.equal(actionsFor([b("go")], "member", 'Say "go" and I will add the search box.').length, 1);
  assert.equal(actionsFor([b("Yes"), b("No")], "member").length, 2, "a plain question is still theirs to answer");
  assert.equal(actionsFor([b("Fix it, then push the branch", 0)], "member").length, 1, "Daedalus's own prompts aren't judged");
  assert.equal(actionsFor(undefined, "member"), undefined);
});

t("rule 281: a sign-in is asked for, not mentioned", () => {
  const signIn = [
    "Your move: sign in at shop.example.com in the Browser pane and open the Orders app.",
    "Sign in inside the Browser pane yourself, then tell me to begin.",
    "Sign in to the web front in Chrome (the tab is already open there) and tell me.",
    "- PC-04: sign in to Claude again, on that machine.",
    "On PC-1, run claude auth login.",
    "Two scheduled jobs will keep failing until you run claude in a terminal and type /login.",
    "The remaining step, a live test, just needs you logged into the shop in the browser.",
    "The prompts still need your sign-in on the browser pane so I can apply them.",
    "I can't enter passwords for you, so please sign in to the shop and let me know.",
    "What I need from you: open the Browser pane and sign in with your owner account in both tabs.",
    "The Chrome tab I use is still on the sign-in page.",
    "The pane's sign-in has since expired.",
    "Tell me when the tool is installed on PC-06 and signed in, and I'll connect it.",
  ];
  for (const s of signIn) assert.equal(r(s), "sign-in", s);
  const mentioned = [
    "I'd change three things:\n- Someone already confirmed is told so and pointed to sign in.\n- Every link of the last 24 hours works.\n- An expired link offers a button to send a new one.",
    "Nothing is published yet: the FAQ preview (you need to be signed in to WordPress).",
    "The fixes are ready to review. The links need you signed in to WordPress.",
    "When you're signed in to GitHub, the three drafts still appear on the Releases page.",
    "If the machine is off or its sign-in has run out, the usual rules place the tasks.",
    "I'd make it one account only, sign it in with its own login, and put it on staging first.",
    "I'm waiting for the site to serve the new sign-in page and will report when it's live.",
    "Once a visitor's session has expired, they land on the sign-in page.",
    "One expired sign-in no longer stops everything.",
    "You can renew a machine's sign-in from any browser now.",
  ];
  for (const s of mentioned) assert.notEqual(r(s), "sign-in", s);
  for (const s of mentioned.slice(0, 2)) assert.equal(r(s), null, s);
  // a question at the end comes before a sign-in in the list above it, unless that one is asked of the owner outright
  assert.equal(r("To get more of them working:\n- PC-3: sign in to Hermes again.\n\nDo you want those fixed too, or is PC-6 alone enough?"), "question");
  assert.equal(r("Please sign in to the shop first. Which of the two colours do you want?"), "sign-in");
});

t("rule 281: a closing list of what is the owner's is a wait", () => {
  for (const s of ["Still yours: the secret on the server, and whether quotes go out by themselves.", "What I need from you:\n- Read the draft on the updates page.", "It is released. Your step: press Update all on both networks."]) assert.equal(r(s), "action", s);
  assert.equal(r("Reply with a yes on the project and your choice of address, and I'll begin."), "approve");
  assert.equal(r("The shop is yours to change from here."), null);
});

console.log(`${n} passed`);
