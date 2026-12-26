import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/hermesPushRules.ts (rule 206). Run: node --experimental-strip-types scripts/test-hermes-push.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const r = await import(pathToFileURL(path.join(here, "..", "lib", "hermesPushRules.ts")).href);
const n = await import(pathToFileURL(path.join(here, "..", "lib", "notifyLogRules.ts")).href);
const ok = (name) => console.log(`ok - ${name}`);

// what Hermes 0.23.6 prints (Raider18, 23 Dec 2026): nothing paired = exit 1 and a sentence
assert.equal(r.pushListed(1, "hermes send: no targets found for platform 'push'. Configured: (none)"), false);
assert.equal(r.pushListed(0, '{\n  "platforms": {\n    "push": []\n  }\n}\n'), true);
assert.equal(r.pushListed(0, 'a warning line\n{"platforms": {"push": [{"id": "device"}]}}'), true);
assert.equal(r.pushListed(0, '{"platforms": {"telegram": []}}'), false);
assert.equal(r.pushListed(0, "push:"), false, "only its own JSON counts");
assert.equal(r.pushListed(null, '{"platforms": {"push": []}}'), false, "stopped half way");
ok("whether Hermes can reach a phone");

assert.deepEqual(r.sendResult(0, '{"success": true, "platform": "push"}', ""), { ok: true });
assert.equal(r.sendResult(0, '{"error": "push relay HTTP 401"}', "").ok, false, "an error in the answer wins over the exit code");
assert.match(r.sendResult(1, '{"error": "push relay delivery failed"}', "").error, /delivery failed/);
assert.match(r.sendResult(null, "", "").error, /didn't finish/);
assert.match(r.sendResult(2, "", "usage: hermes").error, /usage/);
assert.equal(r.sendResult(1, "", "x".repeat(900)).error.length, 200);
assert.equal(r.sendResult(0, "", "Traceback").ok, false);
ok("whether a note was sent");

assert.deepEqual(r.cleanNote({ title: " Health:\nLegion7 ", body: "Disk\u0000 full", url: "https://x.example/inbox", extra: 1 }), { title: "Health: Legion7", body: "Disk full", url: "https://x.example/inbox" });
assert.deepEqual(r.cleanNote({ body: "Only a body" }), { title: "Only a body", body: "" });
assert.equal(r.cleanNote({ title: "  ", body: 3 }), null);
assert.equal(r.cleanNote("x"), null);
for (const url of ["http://x.example/a", "javascript:alert(1)", "https://x y", "/inbox"]) assert.equal(r.cleanNote({ title: "t", url }).url, undefined, url);
assert.equal(r.cleanNote({ title: "t".repeat(500), body: "b".repeat(900) }).body.length, 300);
assert.equal(r.noteText({ title: "A", body: "A" }), "A", "a one-line alert is said once");
// rule 219: an alert that waits for a press says where to press; one that only tells something has no such line
assert.match(r.howTo("wait-perm:PC-1:x"), /^Press Allow or Deny in Daedalus: a reply here doesn't count\./);
assert.match(r.howTo("wait-missed:PC-1:x"), /^Press Allow or Deny/);
assert.match(r.howTo("teams-updates"), /^Press Yes or No/);
assert.match(r.howTo("wait-card:9"), /^Press Yes or No/);
assert.match(r.howTo("wait-needs:ev-1"), /^Answer it in Daedalus\./);
assert.match(r.howTo("wait-many"), /^Answer them in Daedalus\./);
assert.match(r.howTo("wait-fleet:x"), /^Open it in Daedalus\./);
for (const t of ["update", "machine-quiet", "net-acme", "brief", undefined]) assert.equal(r.howTo(t), undefined);
assert.equal(r.noteText(r.cleanNote({ title: "A", body: "B", how: "C\nD", url: "https://x.example/inbox" })), "A\nB\nC D\nhttps://x.example/inbox");
assert.equal(r.noteText({ title: "A", body: "B", url: "https://x.example/inbox" }), "A\nB\nhttps://x.example/inbox");
ok("a note is a title, a line and a link");

const H = 3_600_000;
const rec = { at: 100 * H, ready: false, sig: "" };
assert.equal(r.askAgain(null, "", 0), true);
assert.equal(r.askAgain(rec, "", 101 * H), false);
assert.equal(r.askAgain(rec, "default:5", 100 * H + 1), true, "a phone was paired: at once");
assert.equal(r.askAgain(rec, "", 125 * H), true);
assert.equal(r.askAgain({ ...rec, ready: true, sig: "default:5" }, "default:5", 105 * H), false);
assert.equal(r.askAgain({ ...rec, ready: true, sig: "default:5" }, "default:5", 107 * H), true);
assert.equal(r.askAgain({ ...rec, ready: true, sig: "default:5" }, "", 100 * H + 1), true, "unpaired");
ok("when Hermes is asked again");

const m = (host, ready = true, online = true) => ({ host, ready, online });
assert.deepEqual(r.pushOrder([m("C"), m("ME"), m("DOOR"), m("OFF", true, false), m("NO", false)], "me", "door").map((x) => x.host), ["ME", "DOOR", "C"]);
assert.deepEqual(r.pushOrder([m("B"), m("A")], "me", null).map((x) => x.host), ["A", "B"]);
assert.deepEqual(r.pushOrder([m("ME", false)], "ME"), []);
ok("which machine sends");

// Telegram: what is left
const bots = [{ label: "Legion7", telegram: "false" }, { label: "WINAI5", telegram: "true" }, { label: "Raider18" }];
const st = (o) => Object.fromEntries(r.telegramRetire({ telegramSet: true, to: "both", phones: 0, bots, ...o }).map((s) => [s.id, s.state]));
assert.deepEqual(r.telegramRetire({ telegramSet: false, to: "both", phones: 0, bots }), [], "nothing to do without Telegram");
assert.deepEqual(st({}), { reach: "todo", route: "todo", hermes: "todo", talos: "check", token: "todo" });
assert.deepEqual(st({ to: "hermes", hermes: "Legion7", bots: [bots[0]] }), { reach: "done", route: "done", hermes: "done", talos: "check", token: "todo" });
assert.equal(st({ to: "telegram", phones: 1 }).route, "todo");
assert.equal(st({ to: "phone", phones: 1 }).route, "done");
assert.equal(st({ to: "phone", phones: 0, hermes: "Legion7" }).route, "todo", "Phone without a phone: Telegram still stands in (25 Dec)");
assert.equal(st({ phones: 1, bots: [bots[2]] }).hermes, "check", "not said is not off");
assert.match(r.telegramRetire({ telegramSet: true, to: "both", phones: 0, bots }).find((s) => s.id === "hermes").text, /on WINAI5:/);
ok("what is left before Telegram can go");

// Health: the app counts as the phone, and a network that left Telegram isn't told it misses it
assert.equal(n.notifyHealth([], [], true).level, "info");
const app = n.notifyHealth([], [], true, "Legion7");
assert.equal(app.level, "ok");
assert.match(app.detail, /Hermes app is reached through Legion7/);
const bad = n.notifyHealth([], [{ at: 1, channel: "phone", what: "x", ok: false, detail: "the Hermes app wasn't reached (Legion7: HTTP 401)" }], true, "Legion7");
assert.equal(bad.level, "warn");
assert.match(bad.fix, /test to the Hermes app/);
ok("Health knows the app");
