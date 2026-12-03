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
console.log(`${n} passed`);
