import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/alertRouteRules.ts (rule 197). Run: node --experimental-strip-types scripts/test-alert-route.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const r = await import(pathToFileURL(path.join(here, "..", "lib", "alertRouteRules.ts")).href);
const ok = (name) => console.log(`ok - ${name}`);

// the setting: anything unknown is "both", the way it always worked
assert.equal(r.cleanAlertsTo("phone"), "phone");
assert.equal(r.cleanAlertsTo("telegram"), "telegram");
assert.equal(r.cleanAlertsTo("both"), "both");
assert.equal(r.cleanAlertsTo(undefined), "both");
assert.equal(r.cleanAlertsTo("Phone"), "both", "exact values only");
assert.equal(r.cleanAlertsTo({ to: "phone" }), "both");
assert.equal(r.cleanAlertsTo("hermes"), "hermes");
assert.deepEqual(r.ALERTS_TO, ["both", "phone", "telegram", "hermes"]);
ok("an unknown or missing setting means both");

const plan = (mode, pushed, phones, test = false) => r.telegramPlan({ mode, pushed, phones, test });
// both: Telegram always; a phone copy only when the caller didn't send its own and a phone is signed up
assert.deepEqual(plan("both", false, 1), { telegram: true, mirror: true, standIn: false });
assert.deepEqual(plan("both", true, 1), { telegram: true, mirror: false, standIn: false }, "never twice on the phone");
assert.deepEqual(plan("both", false, 0), { telegram: true, mirror: false, standIn: false });
ok("both: Telegram, plus the phone once");

// phone: never Telegram while a phone is signed up; Telegram stands in when none is
assert.deepEqual(plan("phone", false, 2), { telegram: false, mirror: true, standIn: false });
assert.deepEqual(plan("phone", true, 2), { telegram: false, mirror: false, standIn: false }, "the caller's own phone note is the alert");
assert.deepEqual(plan("phone", false, 0), { telegram: true, mirror: false, standIn: true }, "nothing is lost by choosing the phone early");
assert.deepEqual(plan("phone", true, 0), { telegram: true, mirror: false, standIn: true });
ok("phone: the phone only, Telegram standing in when no phone is signed up");

// hermes (rule 206): the phone, reached through the Hermes app; the caller counts the app as one more way there
assert.deepEqual(plan("hermes", false, 1), { telegram: false, mirror: true, standIn: false });
assert.deepEqual(plan("hermes", true, 1), { telegram: false, mirror: false, standIn: false }, "the caller's own note already went to the app");
assert.deepEqual(plan("hermes", false, 0), { telegram: true, mirror: false, standIn: true }, "no phone paired and none signed up: Telegram");
assert.equal(r.pushAllowed("hermes", false), true);
assert.match(r.alertsToSay("hermes", 0, "Legion7"), /through Legion7\. When it can't be reached, they go to Telegram/);
assert.match(r.alertsToSay("hermes", 2, "Legion7"), /browser notifications \(2 phones\)/);
assert.match(r.alertsToSay("hermes", 0, null), /no machine's Hermes has a phone paired yet, so they go to Telegram/);
ok("the Hermes app: the phone's place, with the browser and then Telegram behind it");

// telegram: Telegram only, no phone copy
assert.deepEqual(plan("telegram", false, 3), { telegram: true, mirror: false, standIn: false });
assert.deepEqual(plan("telegram", true, 3), { telegram: true, mirror: false, standIn: false });
ok("telegram: Telegram only");

// an explicit Telegram test goes to Telegram whatever the setting, and only there
for (const mode of r.ALERTS_TO) assert.deepEqual(plan(mode, false, 2, true), { telegram: true, mirror: false, standIn: false });
ok("a Telegram test is sent to Telegram in every mode");

assert.equal(r.pushAllowed("both", false), true);
assert.equal(r.pushAllowed("phone", false), true);
assert.equal(r.pushAllowed("telegram", false), false);
assert.equal(r.pushAllowed("telegram", true), true, "a device's own test still works");
ok("phone notifications stop only for Telegram only, tests aside");

// a Telegram text as a phone notification
assert.deepEqual(r.mirrorNote("Health: Legion7\nDisk almost full\n\nC: 3 GB free"), { title: "Health: Legion7", body: "Disk almost full · C: 3 GB free" });
assert.deepEqual(r.mirrorNote("One line only"), { title: "One line only", body: "One line only" });
assert.deepEqual(r.mirrorNote(""), { title: "Daedalus", body: "Daedalus" });
assert.deepEqual(r.mirrorNote(undefined), { title: "Daedalus", body: "Daedalus" });
// rule 280: a text in one line isn't said twice, once cut off
assert.deepEqual(r.mirrorNote("📴 Laptop has been offline for 10 minutes. Its last report looked normal, so it was probably switched off."), { title: "📴 Laptop has been offline for 10 minutes.", body: "Its last report looked normal, so it was probably switched off." });
assert.deepEqual(r.mirrorNote("While it was quiet:\n📴 Laptop has been offline."), { title: "While it was quiet", body: "📴 Laptop has been offline." });
assert.deepEqual(r.mirrorNote("⚠️ Didn't finish on Laptop: v2.1 of the page. More."), { title: "⚠️ Didn't finish on Laptop: v2.1 of the page.", body: "More." });
assert.equal(r.mirrorNote("x".repeat(500)).title.length, 400, "cut where a word ends by the door itself (rule 363)");
assert.equal(r.mirrorNote("t\n" + "y".repeat(1900)).body.length, 1200);
assert.deepEqual(r.mirrorNote("  Title  \r\n  body  "), { title: "Title", body: "body" });
ok("a Telegram text becomes a short title and body");

// the sentence the Inbox and Health show
assert.match(r.alertsToSay("telegram", 2), /Telegram only/);
assert.match(r.alertsToSay("phone", 1), /your phone only \(1 phone,/);
assert.match(r.alertsToSay("phone", 2), /\(2 phones,/);
assert.match(r.alertsToSay("phone", 0), /no phone or tablet of yours is signed up .*so they still go to Telegram/);
assert.match(r.alertsToSay("both", 0), /once one is signed up/);
assert.match(r.alertsToSay("both", 3), /Telegram and to your phone \(3 phones,/);
ok("the setting says what it does now");

// only a phone or tablet counts as "your phone": a computer's browser shows notifications only while it runs
assert.equal(r.isPhoneLabel("iPhone (Safari)"), true);
assert.equal(r.isPhoneLabel("iPad"), true);
assert.equal(r.isPhoneLabel("Android (Chrome)"), true);
assert.equal(r.isPhoneLabel("Windows (Edge)"), false);
assert.equal(r.isPhoneLabel("Mac (Safari)"), false);
assert.equal(r.isPhoneLabel("A device"), false);
assert.equal(r.isPhoneLabel(undefined), false);
assert.equal(r.isPhoneLabel("iPhoneX"), false, "a whole word");
// with only computers signed up (phones = 0), choosing the phone leaves Telegram standing in
assert.deepEqual(r.telegramPlan({ mode: "phone", pushed: false, test: false, phones: 0 }), { telegram: true, mirror: false, standIn: true });
ok("only phones and tablets count, so computers alone never replace Telegram");

// rule 219: a phone or tablet that says it is a Mac is told apart by its touch screen
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
assert.equal(r.deviceName(MAC, 0, 900), "Mac (Safari)");
assert.equal(r.deviceName(MAC, 5, 440), "iPhone (Safari)", "an iPhone asking for desktop sites");
assert.equal(r.deviceName(MAC, 5, 834), "iPad (Safari)");
assert.equal(r.deviceName(MAC, 5, 0), "iPad (Safari)", "no screen size: still not a Mac");
assert.equal(r.deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", 5, 440), "iPhone", "opened from the home screen");
assert.equal(r.deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0", 10, 1080), "Windows (Edge)", "a touch laptop is no phone");
assert.equal(r.deviceName("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36", 5, 412), "Android (Chrome)");
for (const w of [440, 834]) assert.equal(r.isPhoneLabel(r.deviceName(MAC, 5, w)), true, "and counts as the owner's phone");
ok("an iPhone or iPad that says it is a Mac gets its own name");

// the page says On only when Daedalus has the device, and says when the alerts go elsewhere
assert.equal(r.deviceState({ mine: false, known: null, sameNetwork: true }), "off");
assert.equal(r.deviceState({ mine: true, known: true, sameNetwork: true }), "on");
assert.equal(r.deviceState({ mine: true, known: null, sameNetwork: true }), "on", "couldn't ask: the browser's word stands");
assert.equal(r.deviceState({ mine: true, known: false, sameNetwork: true }), "lost");
assert.equal(r.deviceState({ mine: true, known: false, sameNetwork: false }), "elsewhere");
assert.match(r.deviceBypassed("hermes", "Main PC"), /go to the Hermes app/);
assert.match(r.deviceBypassed("telegram"), /go to Telegram/);
assert.equal(r.deviceBypassed("hermes", null), null, "no app paired: the device does get them");
assert.equal(r.deviceBypassed("phone", "Main PC"), null);
assert.equal(r.deviceBypassed("both", null), null);
ok("On means the alerts really come here");

// rule 221: a managed network says that its alerts come through the owner's own one, whatever the setting says
for (const mode of ["phone", "hermes", "telegram", "both"]) assert.equal(r.alertsToSay(mode, 0, null, true), r.VIA_HOME);
assert.match(r.VIA_HOME, /through your own network.*nothing to switch on here.*a device follows one network/);
assert.doesNotMatch(r.alertsToSay("phone", 0, null, false), /your own network/);
ok("a managed network doesn't ask for a phone of its own");

// rule 223: a "Mac" from before the page could tell may be an iPad; the device or the owner says which
assert.equal(r.maybePhone({ label: "Mac (Safari)" }), true);
assert.equal(r.maybePhone({ label: "Mac (Safari)", touch: false }), false, "its own page said: no touch screen");
assert.equal(r.maybePhone({ label: "Windows (Edge)" }), false);
assert.equal(r.maybePhone({ label: "iPad (Safari)", touch: true }), false);
assert.equal(r.maybePhone({}), false);
assert.equal(r.saidLabel("Mac (Safari)", "phone"), "iPad or iPhone (Safari)");
assert.equal(r.isPhoneLabel(r.saidLabel("Mac (Safari)", "phone")), true, "and counts as the owner's phone");
assert.equal(r.saidLabel("Mac (Safari)", "computer"), "Mac (Safari)");
assert.deepEqual(r.deviceTestNote({ label: "Mac (Safari)", at: new Date(2026, 11, 8, 23, 51).getTime() }), { title: "This is the one", body: "Daedalus lists this device as Mac (Safari), signed up Dec 8." });
assert.match(r.alertsToSay("phone", 0, null, false, "Mac (Safari)"), /Mac \(Safari\) gets them.*Telegram as well until you say which/);
assert.doesNotMatch(r.alertsToSay("phone", 1, null, false, "Mac (Safari)"), /until you say/, "a phone is signed up: nothing to settle");
assert.match(r.alertsToSay("phone", 0, null, false, null), /no phone or tablet of yours is signed up/);
ok("a Mac that may be an iPad is asked about, not counted as a computer for good");

console.log("all alert-route tests passed");
