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
console.log(`${n} passed`);
