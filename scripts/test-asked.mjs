import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Rule 258: what an alert's tap opens. The link (askHref / askedIn), the whole last message of a session, where its
// question stands, and how long one stands. Run: node --experimental-strip-types scripts/test-asked.mjs
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { endedWith, sinceAsked, standsAt, settledSay, endOf, endsAsking, saysMore } = await import("../lib/askedRules.ts");
const { askHref, askedIn } = await import("../lib/inboxRules.ts");
const { waitLasts } = await import("../lib/needsYouRules.ts");
const { frontLink, PAGE_RE } = await import("../lib/frontLinkRules.ts");

const H = 3600_000;
const key = "claude:0fb0a1b2-aaaa-4bbb-8ccc-0123456789ab";

// ── the link
{
  const id = "needs:PC-1:0fb0a1b2-aaaa-4bbb-8ccc-0123456789ab:1767000000000:waiting";
  const href = askHref({ id, sessionKey: key });
  assert.ok(PAGE_RE.test(href), href);
  assert.deepEqual(askedIn(href.slice(href.indexOf("?"))), { id, session: key }, "read back as it was");
  assert.equal(decodeURIComponent(frontLink("acme", href).split("?to=")[1]), href, "it fits a link into another network");
  assert.equal(askHref({ id: "plan:12" }), "/inbox?open=plan%3A12", "anything else that waits");
  for (const bad of ["", "a\nb", "<x>", `x${"a".repeat(200)}`]) assert.equal(askHref({ id: bad }), "/inbox", JSON.stringify(bad));
  assert.equal(askHref({ id: "needs:1", sessionKey: "https://evil" }), "/inbox?open=needs%3A1");
  for (const none of ["", "?draft=mail:1", "?open=%3Cscript%3E", "?open="]) assert.equal(askedIn(none), null, none);
  assert.deepEqual(askedIn("?open=needs%3A1&session=..%2F..%2Fx"), { id: "needs:1" }, "a key that isn't one is left out");
}
console.log("ok - the link names one thing and reads back the same");

// ── the message a turn ended with
const a = (ts, text) => ({ kind: "assistant", ts, text });
const u = (ts, text) => ({ kind: "user", ts, text });
const tool = (ts, name = "Bash") => ({ kind: "tool", ts, name });
{
  const turn = [u(1, "Do it"), a(2, "Looking."), tool(3), a(4, "Two things are left."), a(5, "1. This\n2. That\n\nWhich one first?")];
  assert.deepEqual(endedWith(turn), { text: "Two things are left.\n\n1. This\n2. That\n\nWhich one first?", at: 5 }, "every piece after the last tool");
  assert.equal(endedWith([...turn, tool(6, "mcp__ccd_turn__wrap_up")]).at, 5, "the closing card stands behind it");
  assert.equal(endedWith([u(1, "Do it"), a(2, "Before the card."), tool(3, "AskUserQuestion"), a(4, "After it.")]).text, "Before the card.\n\nAfter it.");
  assert.equal(endedWith([u(1, "Do it"), tool(2)]), null, "nothing said");
  assert.equal(endedWith([]), null);

  const s = sinceAsked([...turn, u(5000, "This"), a(6000, "On it."), tool(6500), a(7000, "Done: this."), u(9000, "Now that"), a(9900, "Done: that.")], 5);
  assert.equal(s.said.at, 5);
  assert.deepEqual(s.answer, { text: "This", at: 5000 });
  assert.deepEqual(s.after, { text: "Done: this.", at: 7000 }, "up to the next thing written to it");
  const open = sinceAsked(turn, 5);
  assert.deepEqual([open.answer, open.after, open.wentOn], [null, null, false]);
  assert.equal(sinceAsked([...turn, tool(5 + 6000)], 5).wentOn, true, "answered in its own window, or went on");
  assert.equal(sinceAsked([...turn, { kind: "note", ts: 5 + 60_000 }], 5).wentOn, false, "a note of the tool's own isn't going on");
}
console.log("ok - the whole last message, the answer, and what came of it");

// ── where a question stands
{
  const now = 100 * H;
  const ev = (id, kind, ts, more = {}) => ({ id, kind, ts, ...more });
  const at = (events, x = {}) => {
    const s = standsAt({ id: "q1", events, dismissed: () => false, lasts: () => 72 * H, answeredAt: () => null, wentOn: () => false, now, ...x });
    return [s.state, s.event?.id ?? null, s.newer, s.busy];
  };
  const q1 = ev("q1", "waiting", now - 9 * H);
  assert.deepEqual(at([q1]), ["waiting", "q1", false, false], "asked at night, still there in the morning");
  assert.deepEqual(at([q1], { lasts: () => 6 * H }), ["old", "q1", false, false]);
  assert.deepEqual(at([q1], { dismissed: () => true }), ["dismissed", "q1", false, false]);
  assert.deepEqual(at([q1], { answeredAt: () => now - H }), ["answered", "q1", false, true], "working on the answer");
  assert.deepEqual(at([q1, ev("f", "finished", now - H / 2)], { answeredAt: () => now - H }), ["answered", "q1", false, false]);
  assert.deepEqual(at([q1, ev("e", "ended", now - H)]), ["closed", "q1", false, false]);
  assert.deepEqual(at([q1, ev("f", "finished", now - H)]), ["wentOn", "q1", false, false]);
  assert.deepEqual(at([q1], { wentOn: () => true }), ["wentOn", "q1", false, true]);
  const q2 = ev("q2", "waiting", now - H);
  assert.deepEqual(at([q2, q1], { answeredAt: (since) => (since === q1.ts ? now - 2 * H : null) }), ["waiting", "q2", true, false], "the alert's question is settled; it asks something new");
  assert.deepEqual(at([]), ["unknown", null, false, false]);
  assert.deepEqual(at([ev("x", "finished", now)]), ["unknown", null, false, false]);
}
{
  const ago = () => "5m";
  const said = settledSay({ state: "answered", answer: { text: "Yes, the first  one", at: 1 }, after: { text: "Done", at: 2 } }, ago);
  assert.equal(said.title, "This one is answered");
  assert.equal(said.line, "The answer, 5m ago: “Yes, the first one”. What it said then:");
  assert.ok(settledSay({ state: "answered", answer: { text: "x".repeat(900), at: 1 }, busy: true }, ago).line.length < 300);
  for (const state of ["dismissed", "closed", "wentOn", "old", "unknown"]) {
    const s = settledSay({ state }, ago);
    assert.ok(s.title && s.line, state);
  }
}
console.log("ok - waiting, newer, answered, put away, closed, gone on, old");

// ── how long it stands
assert.equal(waitLasts({ ask: "question" }), 72 * H, "a question a turn ended on: a night and a weekend");
assert.equal(waitLasts({ ask: "question", windowOnly: true }), 6 * H, "one in the middle of a turn, in its own window");
assert.equal(waitLasts({ ask: "approve", windowOnly: true, stopped: true }), 72 * H, "a refused step the window goes on asking about (rule 284)");
assert.equal(waitLasts({}), 6 * H);
console.log("ok - a question outlives the night it was asked in");

// ── a long one: its end first
{
  const p = (n, c) => c.repeat(n);
  assert.deepEqual(endOf("short", 100), { text: "short", cut: false });
  const long = [p(900, "a"), p(900, "b"), p(700, "c"), "Which one?"].join("\n\n");
  assert.deepEqual(endOf(long, 1800), { text: [p(900, "b"), p(700, "c"), "Which one?"].join("\n\n"), cut: true });
  const list = [p(1500, "a"), "The options:", "1. One", "2. Two", "Which?"].join("\n\n");
  assert.ok(endOf(list, 25).text.startsWith("The options:"), "a list keeps the line that opens it");
  const code = [p(1500, "a"), "```\none", "two\n```", "Fine?"].join("\n\n");
  assert.ok(endOf(code, 20).text.startsWith("```\none"), "never from inside a block of code");
  const one = p(5000, "x");
  assert.deepEqual(endOf(one, 1800), { text: one, cut: false }, "one paragraph is shown whole");
  assert.equal(saysMore("**Which one first?**", "Which one first?"), false);
  assert.equal(saysMore("Two things are left: this and that. Which one first?", "Which one first?"), true);
  assert.equal(endsAsking("Two things are left.\n\n**Which one\nfirst?**", "Which one first?"), true, "not said twice");
  assert.equal(endsAsking("Which one first? I can wait.", "Which one first?"), false);
  assert.equal(endsAsking("Done.", undefined), false);
}
console.log("ok - a long message opens at its end, cut between paragraphs");
