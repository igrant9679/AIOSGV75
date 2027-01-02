// node --experimental-strip-types scripts/test-inbox.mjs : the Inbox's brief and notifications (lib/inboxRules.ts, lib/pushCrypto.ts)
import assert from "node:assert/strict";
import crypto from "node:crypto";
const { briefFrom, clipAsk, foldBoard, foldFinished, isLook, waitingNote, briefNote, freshWaiting, inWindow, audienceOf, mayTell, ALERT_TITLE_MAX, waitingLine } = await import("../lib/inboxRules.ts");
const { ASK_LABEL } = await import("../lib/needsYouRules.ts");
const { chatName, datedName } = await import("../lib/chatNameRules.ts");
const { newVapidKeys, vapidHeader, encryptPush, pushEndpointOk } = await import("../lib/pushCrypto.ts");

const now = 1_800_000_000_000;
const h = 3600e3;
const items = [
  { id: "perm:A:1", kind: "permission", kindLabel: "AI asks permission", title: "$ npm test", state: "waiting", machine: "Legion7", at: now - 60_000 },
  { id: "needs:2", kind: "session", kindLabel: "Needs a sign-in", title: "WordPress build", state: "waiting", machine: "Raider18", at: now - 5 * h },
  { id: "job:3", kind: "job", kindLabel: "Reply", title: "Fix the header", state: "done", machine: "Legion7", at: now - 2 * h },
  { id: "job:4", kind: "job", kindLabel: "Reply", title: "Old thing", state: "done", machine: "Legion7", at: now - 40 * h },
  { id: "next:5", kind: "session", kindLabel: "Suggested next", title: "Docs", state: "done", at: now - 1 * h },
  { id: "job:6", kind: "job", kindLabel: "New session", title: "Build the report", state: "failed", machine: "Area51", at: now - 3 * h },
  { id: "run:7", kind: "run", kindLabel: "Project run", title: "Site refresh", state: "running" },
  { id: "mission:8", kind: "mission", kindLabel: "Mission", title: "No time on it", state: "done" },
];
const machines = [{ label: "Legion7", online: true }, { label: "Raider18", online: false }];

// the brief: the last 16 hours, counts and titles
let b = briefFrom({ items, machines, yours: 3 }, now);
assert.equal(b.waiting, 2);
assert.equal(b.finishedCount, 1, "only what finished in the window; an offered next step isn't finished work; no time = not counted");
assert.equal(b.finished[0].title, "Fix the header");
assert.equal(b.failedCount, 1);
assert.equal(b.running, 1);
assert.deepEqual(b.machinesDown, ["Raider18"]);
assert.equal(b.yours, 3);
assert.match(b.line, /^2 things are waiting on you · 1 finished · 1 didn't finish · 1 running now · Raider18 is off\.$/);
// since: a longer window takes in older work; a nonsense one falls back
assert.equal(briefFrom({ items }, now, now - 48 * h).finishedCount, 2);
assert.equal(briefFrom({ items }, now, now + h).finishedCount, 1);
assert.equal(briefFrom({ items }, now, 5).finishedCount, 1);
assert.match(briefFrom({ items: [] }, now).line, /^Nothing is waiting on you\.$/);
assert.match(briefFrom({ items: [items[0]] }, now).line, /^1 thing is waiting on you/);
// updates and checks that worked are counted apart, not listed; a failed one is still named
const upkeep = [
  { id: "job:u1", kind: "job", kindLabel: "Update", title: "Update Daedalus", state: "done", at: now - h },
  { id: "job:u2", kind: "job", kindLabel: "Check", title: "check: build", state: "done", at: now - h },
  { id: "job:u3", kind: "job", kindLabel: "Update", title: "Update Daedalus", state: "failed", at: now - h },
  { id: "job:r1", kind: "job", kindLabel: "New session", title: "You are reviewing changes another coding session made. Be strict.", state: "done", at: now - h },
];
b = briefFrom({ items: upkeep }, now);
assert.equal(b.finishedCount, 1);
assert.equal(b.upkeep, 2);
assert.equal(b.finished[0].title, "Second opinion on the changes");
assert.equal(b.failed[0].title, "Update Daedalus");
b = briefFrom({ items, machines, yours: 3 }, now);

// notifications: one named, several counted
assert.equal(waitingNote([]), null);
let n = waitingNote([items[0]]);
assert.equal(n.title, "AI asks permission: $ npm test (Legion7)");
assert.equal(n.body, "Waiting on you");
assert.equal(n.url, `/inbox?open=${encodeURIComponent(items[0].id)}`, "rule 258: the Inbox with that one on top");
n = waitingNote([items[0], items[1], items[0], items[1], items[0]]);
assert.equal(n.title, "5 things are waiting on you");
assert.equal(n.body, "$ npm test (Legion7) · $ npm test (Legion7) · $ npm test (Legion7) · and 2 more", "what runs out in minutes comes first (rule 264)");
assert.ok(waitingNote([{ ...items[0], title: "x".repeat(900) }]).body.length <= 180);
assert.ok(waitingNote(Array.from({ length: 9 }, () => ({ ...items[0], title: "x".repeat(900), machine: "LSI-CF1-WINAI5" }))).body.length <= 300, "the Hermes app's note holds 300");

// rule 213: a waiting session's alert says what it needs, which session and which machine, in its title
const wait = (kindLabel, title, machine) => waitingNote([{ id: "needs:x", kind: "session", kindLabel, title, machine, state: "waiting" }]);
n = wait(ASK_LABEL.approve, "Publisher app session", "LSI-CF1-WINAI5");
assert.equal(n.title, "Go-ahead needed: Publisher app session (LSI-CF1-WINAI5)");
assert.equal(n.body, "Waiting for your go-ahead");
// every way a session can wait has its short words, and none of them is the long label
for (const label of Object.values(ASK_LABEL)) {
  const t = wait(label, "Site", "Legion7");
  assert.match(t.title, /^[A-Z][a-z -]{5,16}: Site \(Legion7\)$/, label);
  assert.equal(t.body, label);
}
// a long name is shortened and the machine is still there; the whole name is under it
const longName = "Move the member pages to the new layout and check every form on a phone before Friday";
n = wait(ASK_LABEL.question, longName, "IdrisMSIRaider18");
assert.match(n.title, /^Answer needed: Move the member pages .+… \(IdrisMSIRaider18\)$/);
assert.ok([...n.title].length <= ALERT_TITLE_MAX);
assert.equal(n.body, `${longName} (IdrisMSIRaider18)`);
// rule 219: what it asks is in the alert; rule 258: the link opens the Inbox with that one thing on top
const asks = (x) => waitingNote([{ id: "needs:x", kind: "session", kindLabel: ASK_LABEL.question, title: "Site", machine: "Legion7", state: "waiting", detail: "Shall I use the\n  blue logo or the green one?", href: "/projects?session=claude%3Aabc", sessionKey: "claude:abc", ...x }]);
assert.equal(asks({}).body, "Shall I use the blue logo or the green one?");
assert.equal(asks({}).url, "/inbox?open=needs%3Ax&session=claude%3Aabc");
assert.equal(asks({ title: longName }).body, `${longName} (Legion7) · Shall I use the blue logo or the green one?`);
assert.ok(asks({ title: "x".repeat(900), detail: "y".repeat(900) }).body.length <= 300);
assert.equal(asks({ href: "//elsewhere.test" }).url, "/inbox?open=needs%3Ax&session=claude%3Aabc", "never another site");
assert.equal(asks({ sessionKey: undefined }).url, "/inbox?open=needs%3Ax");
assert.equal(asks({ id: "<odd>" }).url, "/inbox");
assert.equal(waitingNote([items[0], items[1]]).url, `/inbox?one=${[items[0], items[1]].map((i) => encodeURIComponent(i.id)).join(",")}`, "several: one at a time, these first (rule 262)");
// the machine isn't said twice, and none is made up
assert.equal(wait("Sign in again", "Claude on WIN-AI1 needs you", "WIN-AI1").title, "Sign in again: Claude on WIN-AI1 needs you");
assert.equal(wait("Bill due", "Hosting").title, "Bill due: Hosting");
// the name the alert's chat gets in the Hermes app keeps all of it, with its time, within Hermes's 100 characters
for (const t of ["Publisher app session", longName, "📣".repeat(90)]) {
  const title = wait(ASK_LABEL.approve, t, "LSI-CF1-WINAI5").title;
  const chat = datedName(chatName(title, ALERT_TITLE_MAX), new Date(2026, 11, 25, 15, 21).getTime());
  assert.equal(chat, `${title} · 25 Dec 15:21`);
  assert.ok([...chat].length <= 100);
}
assert.equal(briefNote(b).title, "Morning brief");
// rule 238: the written brief's first points stand in for the counts, except what waits
assert.equal(briefNote({ ...b, waiting: 2 }, ["Neon ends on Tuesday.", "Approve step 5."]).body, "2 waiting on you · Neon ends on Tuesday. · Approve step 5.");
assert.equal(briefNote({ ...b, waiting: 0 }, ["One."]).body, "One.");
assert.ok(briefNote({ ...b, waiting: 9 }, ["x".repeat(400), "y".repeat(400)]).body.length <= 281);

// rule 383: without a written brief (a weekend) the phone names what to do first, in whole lines
{
  const it = (id, kind, kindLabel, title, o = {}) => ({ id, kind, kindLabel, title, state: "waiting", holds: true, ...o });
  const sign = (m) => it(`fleet:signin:${m}`, "fleet", "Sign in again", `Sign in to Claude again on ${m}`, { machine: m });
  const shop = it("needs:1", "session", "Waiting for your answer", "Garden shop", { machine: "Office PC" });
  const news = { id: "job:3", kind: "job", kindLabel: "Reply", title: "Fix the header", state: "done", at: now - 2 * h };
  const body = (list, o = {}) => briefNote({ ...briefFrom({ items: list, ...o }, now), ...(o.agents ? { agents: o.agents } : {}) }).body;
  const draft = (n) => it(`agent:mail:${n}`, "agent", "Email agent", `Email ${n}`, { holds: undefined });
  const many = [sign("Attic PC"), it("agent:incident:1", "agent", "Incident: fix ready", "Garden shop: the till is failing"), sign("Shed PC"), it("agent:spend:1", "agent", "Renewal soon", "Garden Cloud renews about Saturday, January 2."), sign("Kitchen PC"), draft(1), draft(2), news];
  assert.equal(body(many, { agents: { lines: [], short: "2 meetings" } }), ["7 things are waiting on you, 5 hold something up. First:", "• Sign in to Claude again on Attic PC, and 2 more like it", "• Garden shop: the till is failing", "• Garden Cloud renews about Saturday, January 2", "Today: 2 meetings.", "1 finished."].join("\n"));
  // few enough: one a line, each with what it needs and where
  assert.equal(body([sign("Attic PC"), shop, sign("Shed PC")]), "3 things are waiting on you:\n• Sign in to Claude again on Attic PC\n• Answer needed: Garden shop (Office PC)\n• Sign in to Claude again on Shed PC");
  assert.equal(body([shop, draft(1)]), "2 things are waiting on you, 1 holds something up. First:\n• Answer needed: Garden shop (Office PC)");
  // a member's question on the forum is a title too: what it needs stands before it
  assert.match(body([it("agent:community:1", "agent", "MeYouSocial: first reply overdue", "How do I water ferns?")]), /\n• MeYouSocial: first reply overdue: How do I water ferns\?$/);
  // nothing stands still: the count, and no word on how urgent the rest is
  assert.equal(body([draft(1), draft(2), news]), "2 things are waiting on you.\n1 finished.");
  assert.equal(body([news]), "Nothing is waiting on you.\n1 finished.");
  // what was snoozed or is done isn't named
  assert.equal(body([{ ...shop, state: "snoozed" }]), "Nothing is waiting on you.");
  // long names: cut at a word, and a line that no longer fits is left out whole
  const long = (n) => it(`needs:${n}`, "session", "Waiting for your go-ahead", `The garden shop's new till with the bell and the cart and the very long list of ferns number ${n}`, { machine: "Kitchen PC" });
  const out = body([long(1), long(2), long(3), long(4)].map((x, i) => ({ ...x, kindLabel: `Kind ${i}` })), { agents: { lines: [], short: "1 meeting" } });
  assert.ok(out.length <= 300, String(out.length));
  for (const l of out.split("\n").slice(1)) assert.match(l, /^(• Kind \d: The garden .*\S… \(Kitchen PC\)|Today: 1 meeting\.)$/);
  console.log("ok - the phone's brief names what to do first, in whole lines");
}
assert.equal(waitingLine({ id: "q", kind: "session", kindLabel: ASK_LABEL.question, title: "Site", machine: "Legion7", state: "waiting", detail: "Blue\n or green?" }), "Answer needed: Site (Legion7): Blue or green?");

// each waiting item is told once; what stopped waiting is forgotten after two weeks
const seen = {};
assert.equal(freshWaiting(items, seen, now).length, 2);
assert.equal(freshWaiting(items, seen, now + 60_000).length, 0);
assert.equal(freshWaiting([...items, { id: "card:9", kind: "card", kindLabel: "Confirm", title: "Restart", state: "waiting" }], seen, now + 120_000).length, 1);
seen["gone:1"] = now - 15 * 24 * h;
freshWaiting(items, seen, now);
assert.equal(seen["gone:1"], undefined);
assert.ok(seen["perm:A:1"]);

// rule 251: a session that asks again by itself doesn't ring again; the owner's next message, another kind of ask or an hour does
{
  const min = 60_000;
  const q = (n, at, wroteAt, kindLabel = ASK_LABEL.action, key = "claude:a") => ({ id: `needs:${n}`, kind: "session", kindLabel, title: "Site", state: "waiting", at, sessionKey: key, wroteAt });
  const s = {};
  const told = (items, at) => freshWaiting(items, s, at).map((i) => i.id);
  const wrote = now - 30 * min;
  assert.deepEqual(told([q(1, now, wrote)], now), ["needs:1"]);
  assert.deepEqual(told([q(2, now + min, wrote)], now + min), [], "the same session, nothing written since");
  assert.deepEqual(told([q(3, now + 10 * min, wrote)], now + 10 * min), []);
  assert.deepEqual(told([q(3, now + 10 * min, wrote), q(9, now, wrote, ASK_LABEL.action, "claude:b")], now + 11 * min), ["needs:9"], "another session rings");
  assert.deepEqual(told([q(4, now + 12 * min, wrote, ASK_LABEL["sign-in"])], now + 12 * min), ["needs:4"], "another kind of ask rings");
  assert.deepEqual(told([q(3, now + 10 * min, wrote)], now + 61 * min), ["needs:3"], "still there an hour after the alert: told");
  assert.deepEqual(told([q(3, now + 10 * min, wrote)], now + 62 * min), [], "once");
  assert.deepEqual(told([q(5, now + 70 * min, now + 65 * min)], now + 70 * min), ["needs:5"], "the owner wrote: a new question rings at once");
  assert.deepEqual(told([q(6, now + 71 * min, undefined)], now + 71 * min), ["needs:6"], "a card that doesn't say when the owner wrote always rings");
  const old = {};
  assert.equal(freshWaiting([q(1, now, wrote)], old, now).length, 1);
  freshWaiting([], old, now + 15 * 24 * h);
  assert.deepEqual(old, {}, "forgotten like the rest");
}

// quiet hours, across midnight
assert.equal(inWindow("23:10", "22:00", "07:00"), true);
assert.equal(inWindow("06:59", "22:00", "07:00"), true);
assert.equal(inWindow("07:00", "22:00", "07:00"), false);
assert.equal(inWindow("12:00", "09:00", "17:00"), true);
assert.equal(inWindow("12:00", "08:00", "08:00"), false);

// only the browser makers' push services are ever called
assert.ok(pushEndpointOk("https://fcm.googleapis.com/fcm/send/abc"));
assert.ok(pushEndpointOk("https://web.push.apple.com/QGz"));
assert.ok(pushEndpointOk("https://updates.push.services.mozilla.com/wpush/v2/x"));
assert.ok(pushEndpointOk("https://wns2-by3p.notify.windows.com/w/?token=x"));
for (const bad of ["http://fcm.googleapis.com/x", "https://127.0.0.1:3000/api/terminal", "https://fcm.googleapis.com.evil.example/x", "https://evil.example/fcm.googleapis.com", "https://user@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "file:///c:/x", 7, null])
  assert.equal(pushEndpointOk(bad), false, String(bad));

// the sender's signature (RFC 8292): a token for that service only, signed with the network's key
const keys = newVapidKeys();
assert.equal(Buffer.from(keys.publicKey, "base64url").length, 65);
const head = vapidHeader("https://fcm.googleapis.com/fcm/send/abc", keys, "https://front.example", now);
const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(head);
assert.ok(m);
const claims = JSON.parse(Buffer.from(m[2], "base64url").toString());
assert.equal(claims.aud, "https://fcm.googleapis.com");
assert.equal(claims.sub, "https://front.example");
assert.ok(claims.exp > now / 1000 && claims.exp <= now / 1000 + 24 * 3600);
const pt = Buffer.from(m[4], "base64url");
const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: pt.subarray(1, 33).toString("base64url"), y: pt.subarray(33).toString("base64url") }, format: "jwk" });
assert.ok(crypto.verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(m[3], "base64url")));

// the message (RFC 8291): decrypt it the way the browser does, with the browser's own private key
const ua = crypto.createECDH("prime256v1");
ua.generateKeys();
const auth = crypto.randomBytes(16);
const text = JSON.stringify({ title: "Waiting on you", body: "Approve the plan — ünïcode ✓" });
const body = encryptPush(text, ua.getPublicKey().toString("base64url"), auth.toString("base64url"));
const salt = body.subarray(0, 16);
assert.equal(body.readUInt32BE(16), 4096);
const idlen = body[20];
assert.equal(idlen, 65);
const asPublic = body.subarray(21, 21 + idlen);
const ct = body.subarray(21 + idlen);
const hk = (ikm, s, info, len) => Buffer.from(crypto.hkdfSync("sha256", ikm, s, info, len));
const ikm = hk(ua.computeSecret(asPublic), auth, Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic]), 32);
const d = crypto.createDecipheriv("aes-128-gcm", hk(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), hk(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
d.setAuthTag(ct.subarray(ct.length - 16));
const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
assert.equal(plain[plain.length - 1], 2, "the last record's mark");
assert.equal(plain.subarray(0, plain.length - 1).toString("utf8"), text);
assert.throws(() => encryptPush("x", "AAAA", auth.toString("base64url")));
// two messages never share a key
assert.notDeepEqual(encryptPush(text, ua.getPublicKey().toString("base64url"), auth.toString("base64url")), body);

// failures a later job put right leave the "didn't finish" list (2026-12-05: three old failed updates to one machine)
{
  const { supersededFailures } = await import("../lib/inboxRules.ts");
  const J = (id, x) => ({ id, mode: "update", status: "error", host: "IDRIS2", createdAt: 1000, ...x });
  const ids = (jobs) => [...supersededFailures(jobs)].sort().join(",");
  assert.equal(ids([J("a"), J("b", { createdAt: 2000 }), J("c", { createdAt: 3000, status: "done" })]), "a,b", "a later update that worked settles the earlier failures");
  assert.equal(ids([J("a", { createdAt: 5000 }), J("c", { createdAt: 3000, status: "done" })]), "", "a failure AFTER the last success still stands");
  assert.equal(ids([J("a"), J("c", { createdAt: 3000, status: "done", host: "SABINE" })]), "", "another machine's update settles nothing here");
  assert.equal(ids([J("a"), J("c", { createdAt: 3000, status: "running" })]), "a", "a newer update on its way stands for the failed one (if it fails, it shows itself)");
  assert.equal(ids([J("a"), J("c", { createdAt: 3000, status: "sent" })]), "a", "sent counts as on its way");
  assert.equal(ids([J("a", { createdAt: 5000 }), J("c", { createdAt: 3000, status: "running" })]), "", "an OLDER one still running doesn't");
  assert.equal(ids([J("a"), J("c", { createdAt: 3000, status: "queued", host: "SABINE" })]), "", "nor one for another machine");
  assert.equal(ids([J("a", { status: "expired" }), J("c", { createdAt: 3000, status: "done" })]), "a", "an unanswered one counts as a failure too");
  const C = (id, x) => ({ id, mode: "check", status: "error", exitCode: 1, host: "RAIDER", cwd: "C:" + String.fromCharCode(92) + "Projects" + String.fromCharCode(92) + "App", check: "test", createdAt: 1000, ...x });
  assert.equal(ids([C("f"), C("p", { status: "done", exitCode: 0, createdAt: 2000, cwd: "c:/projects/app".split("/").join(String.fromCharCode(92)) + String.fromCharCode(92) })]), "f", "the same check passing later in the same folder, however the path is spelled");
  assert.equal(ids([C("f"), C("p", { status: "done", exitCode: 0, createdAt: 2000, check: "lint" })]), "", "a different check passing settles nothing");
  assert.equal(ids([C("f"), C("p", { status: "done", exitCode: 0, createdAt: 2000, cwd: "C:" + String.fromCharCode(92) + "Projects" + String.fromCharCode(92) + "Other" })]), "", "nor the same check in another folder");
  assert.equal(ids([C("f"), C("p", { status: "error", exitCode: 1, createdAt: 2000 })]), "", "failing again settles nothing");
  assert.equal(ids([{ id: "r", mode: "reply", status: "error", host: "RAIDER", createdAt: 1000 }, { id: "s", mode: "reply", status: "done", host: "RAIDER", createdAt: 2000 }]), "", "a failed reply is never put right by a different one");
  assert.equal(ids([J("a", { createdAt: undefined }), J("c", { createdAt: 3000, status: "done" })]), "", "no time, no judgement");
  const S = (id, x) => ({ id, mode: "setup", status: "error", host: "LEGION7", setupAction: "model-add", setupTarget: "qwen4", createdAt: 1000, ...x });
  assert.equal(ids([S("f"), S("ok", { status: "done", createdAt: 2000 })]), "f", "the same setup change working later");
  assert.equal(ids([S("f"), S("ok", { status: "done", createdAt: 2000, setupTarget: "gpt-oss:20b" })]), "", "another model settles nothing");
  assert.equal(ids([S("f"), S("ok", { status: "done", createdAt: 2000, setupAction: "ollama-update", setupTarget: "ollama" })]), "", "nor another kind of change");
  assert.equal(ids([S("f"), S("ok", { status: "done", createdAt: 2000, host: "RAIDER" })]), "", "nor the same change on another machine");
  const G = (id, x) => S(id, { setupAction: "claude-signin", setupTarget: "claude/code", ...x });
  assert.equal(ids([G("f"), G("ok", { status: "done", createdAt: 2000, setupTarget: "claude" })]), "f", "a sign-in is the same one wherever its page was opened (rule 256)");
  assert.equal(ids([G("f"), S("ok", { status: "done", createdAt: 2000, setupAction: "cli-update", setupTarget: "claude" })]), "", "an update of that tool is not a sign-in");
  // the answer was lost but the machine built newer code since: it updated (2026-12-08, Idris-2 caught up by itself)
  const built = (jobs, b) => [...supersededFailures(jobs, b)].sort().join(",");
  assert.equal(built([J("a", { status: "expired" })], { idris2: 1500 }), "a", "built after it was asked");
  assert.equal(built([J("a", { status: "expired" })], { idris2: 900 }), "", "built before it was asked");
  assert.equal(built([J("a", { status: "expired" })], { sabine: 1500 }), "", "another machine's build");
  assert.equal(built([S("f")], { legion7: 5000 }), "", "a build settles updates only");
  // an update owed to a machine that is off stands for the unanswered one (rule 88)
  const owed = (jobs, hosts) => [...supersededFailures(jobs, {}, new Set(hosts))].sort().join(",");
  assert.equal(owed([J("a", { status: "expired" })], ["idris2"]), "a", "owed: it goes when the machine is back");
  assert.equal(owed([J("a", { status: "expired" })], ["sabine"]), "", "owed to another machine");
  assert.equal(owed([S("f")], ["legion7"]), "", "an owed update settles updates only");
}

// a wait the owner has answered leaves at once; a failed reply brings it back
{
  const { answeredSince } = await import("../lib/inboxRules.ts");
  const K = "claude:edde25fd-d2b3-46d6-9ec0-dd91ab0d1255";
  const R = (x) => ({ mode: "reply", status: "queued", key: K, createdAt: 2000, ...x });
  assert.equal(answeredSince([R()], K, 1000), true, "in line");
  assert.equal(answeredSince([R({ status: "running" })], K, 1000), true);
  assert.equal(answeredSince([R({ status: "done" })], K, 1000), true, "taken (or handed to its window)");
  assert.equal(answeredSince([R({ status: "error" })], K, 1000), false, "a reply that failed answered nothing");
  assert.equal(answeredSince([R({ status: "expired" })], K, 1000), false);
  assert.equal(answeredSince([R({ createdAt: 500 })], K, 1000), false, "a reply from before it asked");
  assert.equal(answeredSince([R({ key: "claude:another-session" })], K, 1000), false, "another session's reply");
  assert.equal(answeredSince([R({ mode: "new" })], K, 1000), false, "only a reply");
  assert.equal(answeredSince([], K, 1000), false);
}

// who a device belongs to, and what it may be told (rule 86, 2026-12-21)
{
  const people = [
    { id: "sam", name: "Sam", role: "member" },
    { id: "vic", name: "Vic", role: "viewer" },
    { id: "ola", name: "Ola", role: "owner" },
    { id: "gone", name: "Gone", role: "member", off: true },
  ];
  assert.equal(audienceOf({}, people), "owner", "a device that names nobody is the owner's");
  assert.equal(audienceOf({ pid: "sam", person: "Sam" }, people), "member");
  assert.equal(audienceOf({ person: "Sam" }, people), "member", "older devices carry the name only");
  assert.equal(audienceOf({ pid: "vic", person: "Old name" }, people), "viewer", "the id wins over a renamed person's old name");
  assert.equal(audienceOf({ pid: "ola", person: "Ola" }, people), "owner", "a person given the owner's role");
  assert.equal(audienceOf({ pid: "gone", person: "Gone" }, people), "none", "switched off: nothing");
  assert.equal(audienceOf({ pid: "left", person: "Sam" }, people), "none", "removed: nothing, even if someone else has the name");
  assert.equal(audienceOf({ person: "Nobody" }, people), "none");
  assert.equal(audienceOf({ person: "Sam" }, []), "none");

  const OWNER_ONLY = ["owner"];
  assert.equal(mayTell("owner", OWNER_ONLY, false), true);
  assert.equal(mayTell("member", OWNER_ONLY, false), false, "the owner's alerts stay off an assistant's phone");
  assert.equal(mayTell("viewer", OWNER_ONLY, false), false);
  assert.equal(mayTell("none", ["owner", "member", "viewer"], false), false);
  assert.equal(mayTell("member", ["member"], true), true, "Telegram-only stops the owner's devices, not a member's");
  assert.equal(mayTell("owner", OWNER_ONLY, true), false);
  assert.equal(mayTell("viewer", ["member", "viewer"], false), true);
}

// rule 224: what finished, as a person would list it
{
  const at = (m) => now - m * 60_000;
  const upd = (machine, m, to = "32a8a82") => ({ id: `job:u${machine}${to}`, kind: "job", kindLabel: "Update", title: "Update Daedalus", detail: `Updated 86c00b3 → ${to} and restarted.`, state: "done", machine, at: at(m) });
  const job = (id, title, m, extra = {}) => ({ id: `job:${id}`, kind: "job", kindLabel: "New session", title, state: "done", machine: "Legion7", at: at(m), ...extra });
  const list = [
    upd("Legion7", 5),
    upd("WINAI5", 6),
    upd("Raider18", 7),
    upd("Legion7", 60, "86c00b3"),
    job("a", "When this PC's network dropped (read only): A read-only look for the owner on this machine.", 8),
    job("b", "Checking the Hub after an update: Which machine is the backup?", 9),
    job("c", "Naming Hermes chats: a test: A test for the owner on this machine", 10),
    job("d", "A read-only look for the owner on this machine. Change nothing.", 11, { kindLabel: "Reply" }),
    job("e", "Publisher app session", 12, { kindLabel: "Reply", machine: "WINAI5" }),
    job("f", "Publisher app session", 30, { kindLabel: "Reply", machine: "WINAI5" }),
    job("g", "Write the read-only mode of the editor", 31),
  ];
  const f = foldFinished(list);
  assert.equal(f.looks, 4);
  assert.deepEqual(f.items.map((i) => i.title), ["Daedalus updated 2 times, now 32a8a82 on 3 machines", "Publisher app session (2 replies)", "Write the read-only mode of the editor"]);
  assert.equal(f.items[0].machine, undefined);
  assert.equal(f.items[0].detail, "Legion7, WINAI5, Raider18");
  assert.equal(f.items[1].machine, "WINAI5");
  // rule 289: a day of releases is one line, so what sessions finished stays on the list
  const busy = foldFinished([...Array.from({ length: 11 }, (_, k) => upd("Raider18", k, `a0000${10 + k}`)), job("z", "Write the page", 700)]);
  assert.deepEqual(busy.items.map((i) => [i.title, i.machine]), [["Daedalus updated 11 times, now a000010", "Raider18"], ["Write the page", "Legion7"]]);
  assert.deepEqual(foldFinished([upd("Legion7", 60, "86c00b3")]).items.map((i) => [i.title, i.machine]), [["Daedalus updated to 86c00b3", "Legion7"]], "one machine keeps its name");
  assert.equal(list[0].title, "Update Daedalus", "the Board's own items stay as they are");
  assert.equal(isLook({ kind: "session", title: "Notes (read only)" }), false, "a session on the Board is never a look");
  assert.equal(isLook({ kind: "job", title: "Look at the logs", asked: "A read-only look for the owner on this machine: …" }), true);
  const b = briefFrom({ items: list, machines: [], yours: 0 }, now);
  assert.equal(b.finishedCount, 2);
  assert.equal(b.upkeep, 8, "4 updates and 4 looks");
  assert.match(b.line, /2 finished/);
  // a look that fails is listed like anything else
  assert.equal(briefFrom({ items: [{ ...list[4], state: "failed" }], machines: [], yours: 0 }, now).failedCount, 1);
  assert.deepEqual(foldFinished([]), { items: [], looks: 0 });
  // rule 241: the Board shows the same shorter list, says what stands behind it, and keeps every other state as it is
  const made = (id, kindLabel, title, machine, x = {}) => ({ id, kind: "job", kindLabel, title, machine, state: "done", at: now - h, ...x });
  const all = [...list, { id: "job:w", kind: "job", kindLabel: "Reply", title: "Publisher app session", state: "waiting" }, { id: "job:f", kind: "job", kindLabel: "Update", title: "Update Daedalus", state: "failed", at: now }];
  const board = foldBoard({ items: all, counts: { waiting: 1, pending: 0, running: 0, done: list.length, failed: 1 }, notes: ["kept"] });
  assert.equal(board.counts.done, f.items.length);
  assert.deepEqual([board.counts.waiting, board.counts.failed, board.notes[0]], [1, 1, "kept"]);
  assert.deepEqual(board.items.filter((i) => i.state !== "done").map((i) => i.id), ["job:w", "job:f"]);
  assert.deepEqual(board.folded, { updates: list.filter((i) => i.kindLabel === "Update").length, lines: 1, looks: f.looks });
  // one request on several machines; an update line keeps no machine's own answer; the names stay searchable
  const many = foldFinished([made("a", "New session", "Read the logs", "Legion7"), made("b", "New session", "Read the logs", "WINAI5"), made("c", "Update", "Update Daedalus", "Legion7", { detail: "abc1234 -> 32a8a82", answer: "abc1234 -> 32a8a82" }), made("d", "Update", "Update Daedalus", "WINAI5", { detail: "abc1234 -> 32a8a82" })]).items;
  assert.deepEqual(many.map((i) => i.title), ["Read the logs (on 2 machines)", "Daedalus updated to 32a8a82 on 2 machines"]);
  assert.deepEqual(many.map((i) => i.machines), [["Legion7", "WINAI5"], ["Legion7", "WINAI5"]]);
  assert.equal(many[1].answer, undefined);
  // a card with a button of its own is never folded into another: its Dismiss is for itself
  const next = (id) => ({ id, kind: "session", kindLabel: "Suggested next", title: "Site", state: "done", at: now, actions: [{ label: "Dismiss" }] });
  assert.equal(foldFinished([next("next:1"), next("next:2")]).items.length, 2);
  // a long ask is cut before its question, not in it
  const long = `${"The plan has a lot of parts that were looked at one after the other. ".repeat(5)}Shall I publish the new page now?`;
  assert.match(clipAsk(long, 160), /^The plan has .+… Shall I publish the new page now\?$/);
  assert.ok(clipAsk(long, 160).length <= 160);
  assert.equal(clipAsk("Short. Shall I?", 160), "Short. Shall I?");
  assert.match(clipAsk(`${"x ".repeat(200)}. Which one? (Blue / Green)`, 100), /… Which one\? \(Blue \/ Green\)$/);
  assert.equal(clipAsk("y".repeat(300), 100).length, 100);
  assert.ok(waitingLine({ id: "x", kind: "session", kindLabel: "Waiting for your answer", title: "Site", state: "waiting", detail: long }).endsWith("Shall I publish the new page now?"));
}

console.log("inbox: all tests pass");
