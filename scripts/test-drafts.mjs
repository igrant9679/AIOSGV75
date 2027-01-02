// Unit test for lib/draftRules.ts (rule 247: what goes out in the owner's name is read whole, then answered). Run: node scripts/test-drafts.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const R = await import("../lib/draftRules.ts");
const W = await import("../lib/agentWaitingRules.ts");
const D = await import("../lib/drafts.ts");
const T = await import("../lib/teamsUpdatesRules.ts");
const V = await import("../lib/webWatchRules.ts");
let n = 0;
const t = async (name, fn) => {
  await fn();
  console.log(`ok ${++n} - ${name}`);
};
const NOW = Date.UTC(2026, 11, 27, 12);
const run = { id: "r1", streamName: "App One", chatName: "Team chat", ranAt: NOW, since: NOW - 86_400_000, commits: [{ title: "Add a button" }, { title: "Fix a crash" }], text: "What's new\n\n- A button", hash: "abc", state: "drafted" };
const people = [{ address: "pat@example.org", name: "Pat" }, { address: "sam@example.org" }];

await t("a ref names one draft; anything else is no ref", () => {
  assert.deepEqual(R.parseRef("update:r1"), { kind: "update", id: "r1" });
  assert.deepEqual(R.parseRef("meeting:uid@host:2026-12-27T10:00"), { kind: "meeting", id: "uid@host:2026-12-27T10:00" });
  for (const x of ["", "update:", "job:1", "update", null, 5, `update:${"x".repeat(301)}`, "update:a\nb"]) assert.equal(R.parseRef(x), null, String(x));
});
await t("the link: the Inbox on that draft, the same from the Board's items; too long for an alert = the Inbox itself", () => {
  assert.equal(R.draftHref("update:r1"), "/inbox?draft=update%3Ar1");
  assert.equal(R.draftHref(`meeting:${"k".repeat(290)}`), "/inbox");
  for (const key of ["k1", "uid@host/x?y&z", "k".repeat(290)]) {
    const it = W.agentItems({ meetings: [{ key, title: "Kickoff", end: NOW, to: "", subject: "S", text: "Hi" }] }, NOW)[0];
    assert.equal(it.href, R.draftHref(`meeting:${key}`));
    assert.equal(it.draft, `meeting:${key}`);
  }
});
await t("an update: where it goes, what it covers, who is ticked, and a Yes that names the text and the people", () => {
  const v = R.updateDraft({ ...run, emailTo: ["pat@example.org"] }, people);
  assert.match(v.to, /Teams chat .Team chat./);
  assert.deepEqual(v.covers.titles, ["Add a button", "Fix a crash"]);
  assert.deepEqual(v.people.map((p) => p.on), [true, false]);
  assert.equal(v.yes.label, "Yes, post and email it");
  assert.deepEqual(R.yesBody(v), { action: "approve", id: "r1", hash: "abc", to: ["pat@example.org"] });
  assert.equal(v.no.ask, "update");
  assert.equal(R.yesProblem(v), null);
  assert.equal(R.updateDraft(run, []).yes.label, "Yes, post it");
  assert.equal(R.updateDraft(run, []).people, undefined);
});
await t("an update by email only: nobody ticked = no Yes, in words", () => {
  const v = (emailTo, list = people) => R.updateDraft({ ...run, via: "email", emailTo }, list);
  assert.equal(R.yesProblem(v([])), "Tick who gets it.");
  assert.match(R.yesProblem(v([], [])), /Nobody is on its email list/);
  assert.equal(R.yesProblem(v(["pat@example.org"])), null);
  // taken off the stream's list after it was written: not counted, not sent to, and alone = no Yes (rule 391)
  assert.equal(R.yesProblem(v(["gone@example.org"])), "Tick who gets it.");
  assert.deepEqual(v(["pat@example.org", "gone@example.org"]).yes.body.to, ["pat@example.org"]);
  assert.equal(v(["pat@example.org"]).yes.label, "Yes, email it");
});
await t("a held draft can't be sent, and a question for members covers no changes", () => {
  const v = R.updateDraft({ ...run, problems: ["it names a customer"] }, []);
  assert.match(R.yesProblem(v), /^Held: it names a customer/);
  const q = R.updateDraft({ ...run, kind: "question", target: "site", gist: "Would you use it?", commits: [] }, []);
  assert.equal(q.covers, undefined);
  assert.equal(q.asked, "Would you use it?");
  assert.equal(q.no.ask, "reason");
  assert.match(q.to, /MeYouSocial forums/);
});
await t("a client's update: shown as it goes out, an address asked for when none is saved", () => {
  const v = R.pulseDraft({ id: "p1", client: "Client A", at: NOW, subject: "Week 52", text: "**Done** this week" }, "", "h1");
  assert.equal(v.sent, "Done this week");
  assert.equal(v.text, "**Done** this week", "what is edited keeps its marks");
  assert.equal(R.yesProblem(v), "Add who it goes to.");
  assert.match(R.yesProblem(v, "pat"), /isn't an email address/);
  assert.equal(R.yesProblem(v, "pat@example.org; sam@example.org"), null);
  assert.deepEqual(R.yesBody(v, "pat@example.org; sam@example.org"), { action: "send", id: "p1", hash: "h1", to: "pat@example.org, sam@example.org" });
  assert.match(R.yesProblem(R.pulseDraft({ id: "p1", client: "A", at: NOW, text: "x" }, "pat@example.org", "h")), /no subject/);
});
await t("a follow-up with gaps is held; its words travel with the Yes", () => {
  const m = { key: "k", title: "Kickoff", end: NOW, to: "pat@example.org", subject: "Thanks", text: "We agreed [what we agreed]." };
  assert.match(R.yesProblem(R.meetingDraft(m)), /gaps/);
  const v = R.meetingDraft({ ...m, text: "We agreed to start." });
  assert.equal(R.yesProblem(v), null);
  assert.deepEqual(R.yesBody(v), { action: "send", key: "k", subject: "Thanks", text: "We agreed to start.", to: "pat@example.org" });
});
await t("a watcher's message for a website has no Yes: it is copied; an email's last failure is said", () => {
  const c = { id: "c1", at: NOW, summary: "New lot", draft: { kind: "message", to: "", text: "Hi" } };
  const m = R.watchDraft(c, "Auction", "h");
  assert.equal(m.yes, null);
  assert.equal(R.yesProblem(m), null);
  const e = R.watchDraft({ ...c, draft: { kind: "email", to: "pat@example.org", text: "Hi", error: "no mailbox" } }, "Auction", "h");
  assert.match(e.note, /didn't go: no mailbox/);
  assert.deepEqual(R.yesBody(e), { action: "draft", change: "c1", decision: "send", hash: "h" }, "its address is the watch's own");
});
await t("a note after an incident: asks for the address, says who it hit", () => {
  const v = R.noteDraft({ id: "i1", title: "Down", appName: "Portal", affected: ["Pat", "Sam"], note: { subject: "S", text: "Hi", draftedAt: NOW } }, "h");
  assert.match(v.to, /it hit Pat, Sam/);
  assert.equal(R.yesProblem(v), "Add who it goes to.");
  assert.deepEqual(R.yesBody(v, " pat@example.org "), { action: "note-send", id: "i1", hash: "h", to: "pat@example.org" });
});
await t("why not: the first two mean the changes never come back", () => {
  assert.deepEqual(R.DECLINE_CHOICES.map((c) => [c.label, c.skip]), [["Already posted", true], ["Not worth a post", true], ["Not now", false]]);
});
await t("a draft from another machine: kept whole, and its buttons may call only the drafts' own addresses", () => {
  const v = R.updateDraft({ ...run, emailTo: ["pat@example.org"], docs: ["notes.md"], dropped: ["x"] }, people);
  for (const x of [v, R.pulseDraft({ id: "p", client: "A", at: NOW, subject: "S", text: "**b**" }, "", "h"), R.meetingDraft({ key: "k", title: "T", end: NOW, to: "", subject: "S", text: "x" }), R.watchDraft({ id: "c", at: NOW, summary: "s", draft: { kind: "message", to: "", text: "t" } }, "W", "h"), R.noteDraft({ id: "i-1", title: "t", appName: "A", affected: [], note: { subject: "S", text: "x", draftedAt: NOW } }, "h")])
    assert.deepEqual(R.cleanDraft(JSON.parse(JSON.stringify(x))), x, x.ref);
  assert.equal(R.cleanDraft({ ...v, yes: { ...v.yes, path: "/api/hub/sessions" } }), null);
  assert.equal(R.cleanDraft({ ...v, no: { ...v.no, path: "https://evil.example" } }), null);
  assert.equal(R.cleanDraft({ ...v, edit: { path: "/api/terminal", body: {} } }).edit, undefined);
  assert.equal(R.cleanDraft({ ...v, page: "https://evil.example" }).page, "/inbox");
  for (const x of [null, "x", {}, { ...v, ref: "job:1" }, { ...v, text: 5 }]) assert.equal(R.cleanDraft(x), null);
});
await t("a Yes counts for the words it was given for, and a draft is sent once", async () => {
  const h = D.draftHash("S", "Hello");
  assert.doesNotThrow(() => D.sameWords(h, "S", "Hello"));
  assert.doesNotThrow(() => D.sameWords(undefined, "S", "Other"), "a page that sends the words themselves");
  assert.throws(() => D.sameWords(h, "S", "Hello!"), (e) => e.status === 409);
  assert.throws(() => D.sameWords("", "S", "Hello"), (e) => e.status === 409);
  assert.notEqual(D.draftHash("S", "Hello"), D.draftHash("T", "Hello"), "the subject counts too");
  let sent = 0;
  let free;
  const slow = () => new Promise((r) => { sent++; free = r; });
  const first = D.sendOnce("x", slow);
  await assert.rejects(D.sendOnce("x", slow), (e) => e.status === 409);
  free();
  await first;
  assert.equal(sent, 1);
  await assert.rejects(D.sendOnce("x", async () => { throw new Error("no mailbox"); }), /no mailbox/);
  await D.sendOnce("x", async () => {}); // a failure lets go
});
await t("the text a card shows as a post is our own HTML: nothing in it can be markup", () => {
  const h = T.textToHtml('Hi <img src=x onerror=alert(1)> **bold** & "q"\n\n- <script>x</script>');
  assert.ok(!/<img|<script/.test(h));
  assert.match(h, /<b>bold<\/b>/);
});
await t("a watch's alert says what happened to its draft", () => {
  const d = { kind: "email", to: "pat@example.org", text: "x", status: "waiting" };
  assert.match(V.draftNote(d), /is drafted and waits for your Yes/);
  assert.match(V.draftNote({ ...d, status: "sent" }), /went out by itself/);
  assert.match(V.draftNote({ ...d, error: "no mailbox" }), /didn't go out \(no mailbox\): it waits for your Yes/);
  assert.match(V.draftNote({ ...d, kind: "message", to: "" }), /copy it and send it there/);
  assert.equal(V.draftNote(undefined), "");
  assert.equal(V.draftNote({ ...d, status: "dismissed" }), "");
});
