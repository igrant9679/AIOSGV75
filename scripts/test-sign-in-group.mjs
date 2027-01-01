import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Rule 356: the same sign-in on several machines is one card. Run: node scripts/test-sign-in-group.mjs
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { withGroups, groupWords, signInKind, snoozeAs } = await import("../lib/signInGroupRules.ts");
const { cardSays, cardText, cardId } = await import("../lib/signInRules.ts");
const { signInSays } = await import("../lib/hermesSignInRules.ts");
const { codexSays, codexCard } = await import("../lib/codexSignInRules.ts");

let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};
const NOW = new Date(2027, 0, 1, 9, 0).getTime(), H = 3600_000;
const claude = (host, o = {}) => ({ id: `fleet:signin:${host}:1`, machine: host, hrefLabel: "Sign in again", href: "/x", signIn: { says: "ran out" }, ...o });
const other = (id) => ({ id, title: id });

test("two machines are one card, where the first stood; one alone stays as it was", () => {
  const list = [other("a"), claude("Office PC"), other("b"), claude("Attic PC"), { id: "fleet:ultra:K:neon:out:0", machine: "Kitchen PC", signIn: { says: "x" } }];
  const d = withGroups(list);
  assert.deepEqual(d.map((x) => x.id), ["a", "signins:claude", "b", "fleet:ultra:K:neon:out:0"]);
  assert.deepEqual(d[1].items.map((i) => i.machine), ["Office PC", "Attic PC"]);
  assert.ok("one" in d[3]);
  // nothing is lost or doubled, whatever the list
  assert.deepEqual(d.flatMap((x) => ("items" in x ? x.items : [x.one])).map((i) => i.id).sort(), list.map((i) => i.id).sort());
  assert.deepEqual(withGroups([]), []);
});

test("each kind by itself, other networks' machines with them, what has ended first", () => {
  const list = [claude("Office PC", { signIn: { soon: true, says: "ends by 4 Jan" } }), { ...claude("Shed PC (Fern)"), id: "fleet:signin-net:fern:SHED:3" }, { id: "fleet:codex:A:1", machine: "A", signIn: { says: "x" } }, { id: "fleet:codex-net:fern:B:1", machine: "B (Fern)", signIn: { says: "y" } }];
  const d = withGroups(list);
  assert.deepEqual(d.map((x) => x.id), ["signins:claude", "signins:codex"]);
  assert.deepEqual(d[0].items.map((i) => i.machine), ["Shed PC (Fern)", "Office PC"]);
});

test("a card without words for a row, or about something else, is never taken in", () => {
  assert.equal(signInKind({ id: "fleet:signin:A:1" }), null, "made by an older Daedalus");
  assert.equal(signInKind({ id: "fleet:quiet:A:1", signIn: { says: "x" } }), null);
  assert.equal(withGroups([claude("A"), { ...claude("B"), signIn: undefined }]).length, 2);
});

test("the title counts machines, and says it only ends soon while every one still works", () => {
  const soon = { signIn: { soon: true, says: "ends" } };
  assert.equal(groupWords("claude", [claude("A"), claude("B"), claude("C", soon)]).title, "Sign in to Claude again on 3 machines");
  assert.equal(groupWords("claude", [claude("A", soon), claude("B", soon)]).title, "Claude's sign-in ends soon on 2 machines");
  assert.equal(groupWords("google", [claude("A"), claude("A")]).title, "Sign in to Google AI Ultra again on A", "two Bots of one machine");
  assert.equal(groupWords("codex", [claude("A"), claude("B")]).title, "Sign in to Codex again on 2 machines");
});

test("the button is explained only where there is one", () => {
  assert.match(groupWords("claude", [claude("A"), claude("B")]).text, /“Sign in again” for each: you approve on Claude's page/);
  assert.match(groupWords("claude", [claude("A"), claude("B", { hrefLabel: undefined })]).text, /where it stands/);
  assert.doesNotMatch(groupWords("claude", [claude("A", { hrefLabel: undefined }), claude("B", { hrefLabel: undefined })]).text, /Press/);
});

test("a row says how it stands, which account, what to do first, and that the machine is off", () => {
  const m = { host: "OFFICE", label: "Office PC", online: true, problem: "out", since: NOW - 3 * H, checkedAt: NOW, button: true };
  assert.deepEqual(cardSays(m, NOW), { says: "ran out 3 hours ago" });
  assert.equal(cardSays({ ...m, online: false, account: "s…@fern.example", version: "2.1.100" }, NOW).says, "ran out 3 hours ago · account s…@fern.example · update Claude Code there first (it has 2.1.100) · off right now");
  const soon = { ...m, problem: "soon", endsAt: NOW + 80 * H, latest: true };
  assert.deepEqual(cardSays(soon, NOW), { soon: true, says: "ends by 4 Jan at the latest" });
  assert.match(cardSays({ ...m, problem: "failing", since: undefined }, NOW).says, /tasks can't sign in$/);
  // the row and the card speak of the same thing
  assert.match(cardText(soon, null, NOW).body, /ends by 4 Jan at the latest/);
  assert.equal(signInKind({ id: cardId(soon, "fern"), signIn: { says: "x" } }), "claude");
  assert.equal(signInKind({ id: codexCard({ host: "A", label: "A", online: true, state: "out", at: NOW }, { id: "fern", name: "Fern" }, NOW).id, signIn: { says: "x" } }), "codex");
});

test("the same for Google's and OpenAI's", () => {
  assert.deepEqual(signInSays("neon", { state: "ok", hoursLeft: 30, at: NOW }, NOW), { soon: true, says: "Hermes · neon ends soon: at least 1 day left" });
  assert.deepEqual(signInSays("neon", { state: "expired", at: NOW }, NOW), { says: "Hermes · neon has run out" });
  assert.equal(codexSays({ host: "A", label: "A", online: false, state: "out", at: NOW, since: NOW - 5 * H }, NOW).says, "was signed out 5 hours ago · off right now");
});

test("a snooze of the whole card goes by the first of them to end", () => {
  const s = snoozeAs([claude("A"), claude("B", { ends: NOW + 50 * H }), claude("C", { ends: NOW + 20 * H, stands: NOW + 9 * H })]);
  assert.equal(s.ends, NOW + 20 * H);
  assert.equal(s.stands, NOW + 9 * H);
  assert.equal(s.id, "fleet:signin:A:1");
  assert.equal("ends" in snoozeAs([claude("A"), claude("B")]), false);
});

console.log(`${n} tests passed`);
