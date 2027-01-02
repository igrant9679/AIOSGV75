/**
 * The quick search (rule 296): a page, a setting, an answer, a conversation or a project from the words someone would use.
 * The questions are of the kind that were really asked, with where their answer stands. Run: node --experimental-strip-types scripts/test-quick-find.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(s, c, next) {
    if (/^\.\.?\//.test(s) && !/\.\w+$/.test(s) && c.parentURL?.startsWith("file:")) {
      const f = path.resolve(path.dirname(fileURLToPath(c.parentURL)), `${s}.ts`);
      if (fs.existsSync(f)) return { url: pathToFileURL(f).href, shortCircuit: true };
    }
    return next(s, c);
  },
});
const { aboutNetwork, askedWords, deeperLink, findNamed, isQuestion, quickFind, readItems, stem, worthAsking } = await import("../lib/quickFindRules.ts");
const { FIND_PAGES, answerOf, findPlaces, knownItems } = await import("../lib/quickFindItems.ts");
const { SETTING_PLACES } = await import("../lib/settingsIndex.ts");

let n = 0;
const test = (name, f) => {
  f();
  n++;
  console.log(`ok ${n} ${name}`);
};
const items = knownItems();
const ix = readItems(items);
const find = (q, k = 3) => quickFind(ix, q, k).map((x) => x.item);

test("a question in the owner's words finds its answer among the first three", () => {
  const asked = [
    ["Where do I add the email recipients?", /who gets an update by email/],
    ["what model is being used for the email agent and reports?", /Which|which Claude model does the email/],
    ["where can I specify which MS Teams chat to post where?", /Teams/],
    ["how often will update Teams messages be sent?", /Teams/],
    ["trigger an update Teams message", /Teams/],
    ["where do I add the inboxes I want managed and the rules?", /Email · (Your own rules|Connect a mailbox)/],
    ["add multiple gmail accounts", /Connect a mailbox/],
    ["google app password", /Connect a mailbox/],
    ["change the model that Hermes is using", /Change the model Hermes uses/],
    ["I want to specify folders and machines for projects", /machine and folder a project lives on/],
    ["How do I pair the Hermes app?", /Hermes app/],
    ["where is the feature that tells a session to keep going without needing me", /keep going without asking me/],
    ["I want sessions to continue on autopilot until I stop them", /until I stop it/],
    ["What does On its PC vs Live too mean?", /On its PC and Live too/],
    ["how much of my claude plan is used", /how much of a Claude/],
    ["windows keep popping up", /Windows keep popping up/],
    ["what do you still need from me", /need from me/],
    ["What are the remaining setup tasks?", /Left to set up/],
    ["where do I see what changed in the last update", /last update bring/],
    ["my phone rings too much", /rings too often/],
    ["change the name of the app", /app's name/],
    ["undo what it did", /Undo/],
    ["does my assistant get my alerts", /assistant's phone get my alerts/],
    ["change the order of the menu", /menu's order/],
    ["make the text bigger", /text size/],
    ["which machines did the work", /Machine Activity/],
    ["cost and spend report", /Cost & Spend/],
  ];
  for (const [q, want] of asked) assert.ok(find(q).some((x) => want.test(x.label)), `${q}\n   got: ${find(q).map((x) => x.label).join(" | ")}`);
});

test("a question about another network finds the same place, and says which network (rule 393)", () => {
  const nets = [{ id: "home", name: "Seed" }, { id: "barn", name: "Barn Friends" }, { id: "office", name: "Office" }, { id: "plan", name: "Plan" }];
  const at = (q) => aboutNetwork(q, nets);
  for (const q of ["Where do I add the email account for the Barn Friends network?", "where do I add the email account for barnfriends?", "add an email account in BARN FRIENDS"]) {
    assert.equal(at(q).net?.id, "barn", q);
    assert.match(find(at(q).q)[0].label, /^(Add an email account|Your mailboxes)/, q);
  }
  assert.equal(at("Where do I add the email sender for the Barn Friends network?").net.id, "barn");
  assert.ok(find(at("Where do I add the email sender for the Barn Friends network?").q).some((x) => x.href === "/mail?tab=settings"));
  assert.ok(isQuestion(at("barn friends: how do I add one?").q) && isQuestion(at("where do I add one in Barn Friends").q));
  assert.deepEqual(at("Barn Friends"), { q: "Barn Friends" }, "the name alone is what is looked for");
  assert.deepEqual(at("update all"), { q: "update all" });
  assert.equal(at("how much of my plan is used").net, undefined, "an everyday word is no network");
  assert.equal(at("add a mailbox in the plan network").net?.id, "plan", "unless it says so");
});

test("the search in Settings takes a question, plurals and other words (rule 393)", () => {
  const first = (q) => findPlaces(q)[0]?.label;
  for (const q of ["Where do I add the email account?", "email accounts", "add email account", "where do I add a mailbox"]) assert.equal(first(q), "Your mailboxes", q);
  assert.equal(first("where do I add the email sender?"), "Who your emails come from");
  assert.equal(findPlaces("email model")[0].href, "/settings#daedalus-s-own-work");
  assert.equal(first("folder machine"), "Project homes");
  assert.equal(first("claude sign in"), "Claude's sign-in on each machine");
  assert.ok(findPlaces("dark").some((s) => s.label === "Look and menu"), "what every word stands in is still found");
  assert.deepEqual(findPlaces("zzz"), []);
});

test("a word or two finds the page or setting of that name first", () => {
  for (const [q, label] of [["board", "Board"], ["work", "Work"], ["sess", "Sessions"], ["fleet", "Fleet"], ["inbox", "Inbox"], ["dark mode", "Appearance"], ["power cut", "Wake and power cuts"], ["railway", "Web front"], ["update all", "Update Daedalus"], ["backup", "Backups"], ["incidents", "Incidents"], ["left to set up", "Left to set up"], ["email", "Email"], ["github", "GitHub"], ["manager", "Manager"]]) assert.equal(find(q)[0]?.label, label, `${q}: ${find(q).map((x) => x.label).join(" | ")}`);
  assert.ok(find("snooze")[0].label.includes("off until later"), "by what it is called on the button, though the answer says it otherwise");
  assert.ok(find("quiet hours").some((x) => x.label === "Alerts go to"));
});

test("each letter typed on the way keeps the page in sight", () => {
  for (const q of ["ses", "sess", "sessi", "sessio", "session", "sessions"]) assert.ok(find(q, 8).some((x) => x.href === "/sessions"), q);
  for (const q of ["mac", "mach", "machi", "machin", "machine", "machines"]) assert.ok(find(q, 8).length > 0, q);
});

test("nonsense finds nothing, and nothing typed finds nothing", () => {
  assert.deepEqual(find("asdfgh qwertz"), []);
  assert.deepEqual(find(""), []);
  assert.deepEqual(find("  ?  "), []);
});

test("one form of a word meets the others; filler says nothing", () => {
  for (const [a, b] of [["changed", "change"], ["changing", "change"], ["machines", "machine"], ["replies", "reply"], ["posting", "post"], ["stopped", "stop"], ["updates", "updated"]]) assert.equal(stem(a), stem(b), `${a} / ${b}`);
  assert.deepEqual(askedWords("How do I find the settings page for my phone?"), [stem("phone")]);
  assert.deepEqual(askedWords("signed in, log in"), ["signin"]);
  assert.ok(isQuestion("how do I add one") && isQuestion("update all?") && !isQuestion("update all"));
});

test("every page of the menu is in it, once, and under the menu's own name", () => {
  const menu = [...fs.readFileSync(new URL("../components/Sidebar.tsx", import.meta.url), "utf8").matchAll(/\{ href: "([^"]+)", label: "([^"]+)", sub:/g)].map((m) => [m[1], m[2]]);
  assert.ok(menu.length > 40);
  const chats = ["/auto", "/claude", "/openclaw", "/hermes"]; // added from the live list of agents
  for (const [href, label] of menu) if (!chats.includes(href)) assert.equal(FIND_PAGES.find((p) => p.href === href)?.label, label, href);
  const hrefs = FIND_PAGES.map((p) => p.href);
  assert.equal(new Set(hrefs).size, hrefs.length);
  assert.equal(new Set(FIND_PAGES.map((p) => p.label)).size, hrefs.length, "no two pages go by one name");
});

test("every answer has its text, and every address is a page of the app", () => {
  assert.equal(new Set(items.map((x) => x.id)).size, items.length);
  for (const x of items) {
    if (x.kind === "how") assert.ok(answerOf(x.id), x.label);
    if (!x.href) continue;
    const dir = x.href.split(/[?#]/)[0];
    assert.ok(dir === "/" || fs.existsSync(new URL(`../app${dir}/page.tsx`, import.meta.url)), `${x.label}: ${x.href}`);
  }
});

test("an answer leads to the panel it names first", () => {
  assert.equal(deeperLink("/fleet", "**Fleet → Versions → Update all** does it", SETTING_PLACES), "/fleet#versions");
  assert.equal(deeperLink(undefined, "**Fleet → Setup → Local AI**: click", SETTING_PLACES), "/fleet#setup");
  assert.equal(deeperLink("/inbox", "**Fleet → Versions**", SETTING_PLACES), "/inbox", "never away from the page the answer was given");
  assert.equal(deeperLink("/fleet", "Open it.", SETTING_PLACES), "/fleet");
  assert.equal(deeperLink("/fleet#setup", "**Fleet → Versions**", SETTING_PLACES), "/fleet#setup");
});

test("and to the tab or the part of the page the step is done on", () => {
  const to = (q, label) => find(q).find((x) => label.test(x.label))?.href;
  assert.equal(to("where do I add a gmail account?", /Connect a mailbox/), "/mail?tab=settings");
  assert.equal(to("move emails to a folder by sender", /own rules/), "/mail?tab=rules");
  assert.equal(to("my phone rings too much", /rings too often/), "/inbox#notifications");
  assert.equal(to("get notifications on my phone", /^Get notifications on my phone/), "/inbox#notifications");
});

test("conversations and projects: by name, the one used last first, and not for a question about the app", () => {
  const now = Date.UTC(2026, 11, 30);
  const row = (label, days, hint = "garden-shop · Claude Code") => ({ id: label, kind: "session", label, hint, href: "/sessions?session=x", at: now - days * 86_400_000 });
  const rows = [row("Garden shop checkout", 60), row("Garden shop newsletter", 1), row("Tax folder clean-up", 2, "taxes"), row("Fix the newsletter form", 3, "taxes")];
  assert.deepEqual(findNamed(rows, "garden shop", now).map((r) => r.label), ["Garden shop newsletter", "Garden shop checkout"]);
  assert.deepEqual(findNamed(rows, "newslet", now).map((r) => r.label), ["Garden shop newsletter", "Fix the newsletter form"]);
  assert.deepEqual(findNamed(rows, "garden checkout", now).map((r) => r.label), ["Garden shop checkout"]);
  assert.deepEqual(findNamed(rows, "where do I add a newsletter recipient?", now), []);
  assert.deepEqual(findNamed(rows, "garden-shop", now).length, 2);
  assert.deepEqual(findNamed(rows, "ga", now), [], "two letters say too little");
  const more = [...rows, { ...row("Answer needed: Garden shop newsletter", 0), minor: true }, { ...row("Which plants are in stock?", 0), minor: true }];
  assert.deepEqual(findNamed(more, "garden shop", now).map((r) => r.label), ["Garden shop newsletter", "Garden shop checkout"], "an alert about it isn't it");
  assert.deepEqual(findNamed(more, "plants", now).map((r) => r.label), ["Which plants are in stock?"], "unless nothing else is");
  assert.ok(!worthAsking("a?") && worthAsking("tax"));
});

test("a letter typed is answered at once", () => {
  const t = performance.now();
  for (let i = 0; i < 50; i++) quickFind(ix, "where do I add the people who get my weekly update by email");
  assert.ok((performance.now() - t) / 50 < 25, `${((performance.now() - t) / 50).toFixed(1)} ms each`);
});
console.log(`${n} tests passed`);
