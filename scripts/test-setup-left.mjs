// Rule 229: what is left to set up. Run: node --experimental-strip-types scripts/test-setup-left.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { setupItems, setupLine, cleanSkips } = await import(pathToFileURL(path.join(root, "lib", "setupLeftRules.ts")).href);

const now = 1_800_000_000_000;
const full = {
  managed: false, home: "Home",
  alerts: { to: "phone", phones: 1, app: false, unsure: null, telegram: true },
  mail: [{ label: "Work", signedIn: true, trial: false }],
  calendars: 1, projectHomes: 2, incidents: { apps: 1, signature: true }, streams: { total: 2, on: 1 }, testerLogins: 1, community: true, assistants: 1,
  levelup: true, autoInstall: true, backup: { on: true, lastAt: now - 3_600_000 }, waitAtSignIn: [], startMemory: { on: true, there: true, waiting: [] },
};
const by = (f, skips) => Object.fromEntries(setupItems({ ...full, ...f }, skips, now).map((i) => [i.id, i]));
const todo = (f, skips) => setupItems({ ...full, ...f }, skips, now).filter((i) => i.state === "todo").map((i) => i.id);

assert.deepEqual(todo({}), [], "everything set up: nothing to do");
assert.equal(setupLine(setupItems(full, [], now)), "Nothing is waiting on you.");

// nothing set up at all: what alerts and safety depend on comes first
const empty = { alerts: { to: "phone", phones: 0, app: false, unsure: null, telegram: true }, mail: [], calendars: 0, projectHomes: 0, incidents: { apps: 0, signature: false }, streams: { total: 0, on: 0 }, testerLogins: 0, community: false, assistants: 0, levelup: false, autoInstall: false, backup: { on: false }, waitAtSignIn: ["Main"], startMemory: { on: false, there: true, waiting: [] } };
assert.deepEqual(todo(empty).slice(0, 2), ["phone", "backup"]);
assert.equal(todo(empty).length, 14);
assert.equal(setupLine(setupItems({ ...full, ...empty }, [], now)), "2 need you now, 12 when you like.");
assert.match(by(empty).phone.why, /Until then Telegram gets them/);
assert.doesNotMatch(by({ alerts: { ...empty.alerts, telegram: false } }).phone.why, /Telegram/);
assert.match(by({ alerts: { ...empty.alerts, unsure: "Mac (Safari)" } }).phone.how, /^“Mac \(Safari\)” on the list may be your iPad or iPhone: press Test/);
assert.equal(by({ alerts: { ...empty.alerts, to: "hermes", app: true } }).phone.state, "done", "the Hermes app is a phone too");
assert.equal(by({ alerts: { ...empty.alerts, to: "hermes" } }).phone.state, "todo", "chosen, but no phone is paired with it");
assert.equal(by({ alerts: { ...empty.alerts, app: true } }).phone.state, "todo", "paired, but alerts don't go there");

// begun but not finished is "now"
assert.equal(by({ streams: { total: 2, on: 0 } }).updates.when, "now");
assert.match(by({ streams: { total: 2, on: 0 } }).updates.how, /^The 2 you made are off/);
assert.equal(by({ streams: { total: 9, on: 4 } }).updates.state, "done");
assert.match(by({ streams: { total: 9, on: 4 } }).updates.how, /^4 of the 9 you made are on\./, "never says they are off when some are on");
assert.equal(by({ streams: { total: 2, on: 2 } }).updates.how, "Every one you made is on.");
assert.equal(by({ streams: { total: 0, on: 0 } }).updates.when, "later");
assert.deepEqual(todo({ mail: [{ label: "Work", signedIn: false, trial: true }, { label: "Home", signedIn: true, trial: true }] }), ["mail-sign-in", "mail-trial"]);
assert.match(by({ mail: [{ label: "Work", signedIn: true, trial: true }, { label: "Home", signedIn: true, trial: true }] })["mail-trial"].title, /Work and Home/);
assert.equal(by({ incidents: { apps: 2, signature: false } }).incidents.title, "Your name under incident notes");
assert.match(by({ backup: { on: true, lastAt: now - 5 * 86_400_000 } }).backup.title, /stopped/);
assert.equal(by({ backup: { on: true } }).backup.state, "done", "switched on today, no copy yet");
assert.match(by({ waitAtSignIn: ["Main", "Spare"] })["power-cut"].title, /^Main and Spare after a restart$/);
assert.match(by({ waitAtSignIn: ["Main"] })["power-cut"].how, /anyone who can reach the PC/, "its price is said");

// rule 362: the switch is the owner's, and so is each approval in Codex
assert.equal(by({ startMemory: { on: false, there: true, waiting: ["Main"] } })["start-memory"].when, "later");
assert.equal(by({ startMemory: { on: true, there: true, waiting: ["Main", "Spare"] } })["start-memory"].when, "now");
assert.match(by({ startMemory: { on: true, there: true, waiting: ["Main", "Spare"] } })["start-memory"].title, /in Codex on Main and Spare$/);
assert.equal(by({ startMemory: { on: false, there: false, waiting: [] } })["start-memory"], undefined, "nobody has any of the three");

// "Not for me" puts a line away; a part that is off has none; one that couldn't be read is never "to do"
assert.equal(by(empty, ["tester"]).tester.state, "skipped");
assert.equal(by({}, ["tester"]).tester.state, "done", "set up after all");
assert.equal(by({ testerLogins: undefined }).tester, undefined);
assert.equal(by({ calendars: null }).calendars.state, "unknown");
assert.equal(by({ mail: null }).mail.state, "unknown");

// a managed network: what belongs to the owner is set up in their own network; its emails go from a mailbox of its own (rule 393)
assert.equal(setupItems({ ...full, ...empty, managed: true }, [], now).find((i) => i.id === "mail").title, "A mailbox for this network");
assert.deepEqual(setupItems({ ...full, ...empty, managed: true }, [], now).map((i) => i.id).sort(), ["assistants", "auto-install", "backup", "mail", "power-cut", "project-homes", "start-memory", "tester"]);

assert.deepEqual(cleanSkips({ skips: ["tester", "tester", "../x", 5] }), ["tester"]);
assert.deepEqual(cleanSkips(null), []);

// every line opens a page of the app
for (const i of setupItems({ ...full, ...empty }, [], now)) {
  const p = i.href.split(/[?#]/)[0];
  assert.ok(fs.existsSync(path.join(root, "app", p, "page.tsx")), `${i.id} opens ${p}`);
  assert.ok(i.why.endsWith(".") && i.how.endsWith("."), i.id);
}
console.log("setup-left: ok");
