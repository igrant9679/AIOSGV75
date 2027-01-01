// Rule 342: what somebody is writing and hasn't sent yet is still there when the page loads again; and which key sends it.
//   node --experimental-transform-types scripts/test-kept-words.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { afterSent, asideOf, leaveOn, leftAgo, leftOn, openBox, sendsNow, slotOf, tidy, WORDS_DAYS, WORDS_MOST } = await import("../lib/keptWords.ts");

let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log(`ok  ${name}`);
};
const DAY = 86_400_000;
const NOW = Date.UTC(2027, 0, 1, 12);
/** a browser's shelf; `room`: so many signs fit */
function shelf(room = Infinity) {
  const m = new Map();
  const size = () => [...m].reduce((a, [k, v]) => a + k.length + v.length, 0);
  return {
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => {
      const was = m.get(k);
      m.set(k, String(v));
      if (size() <= room) return;
      if (was === undefined) m.delete(k);
      else m.set(k, was);
      throw new Error("QuotaExceededError");
    },
  };
}
const slot = slotOf("ask", "home", "owner");

test("words that weren't sent come back with the time they were left", () => {
  const s = shelf();
  leaveOn(s, slot, "Fix the sign-up form\nand try it on a phone", NOW);
  assert.deepEqual(leftOn(s, slot, NOW + 5 * 60_000), { text: "Fix the sign-up form\nand try it on a phone", at: NOW });
});
test("an emptied box forgets them, and spaces aren't words", () => {
  const s = shelf();
  leaveOn(s, slot, "Half a job", NOW);
  leaveOn(s, slot, "", NOW);
  assert.equal(s.length, 0);
  leaveOn(s, slot, "  \n ", NOW);
  assert.equal(s.length, 0);
  assert.equal(leftOn(s, slot, NOW), null);
});
test("each box, network and person has its own", () => {
  const s = shelf();
  leaveOn(s, slotOf("ask", "home", "owner"), "for home", NOW);
  leaveOn(s, slotOf("ask", "garden", "owner"), "for the garden shop", NOW);
  assert.equal(leftOn(s, slotOf("ask", "home", "owner"), NOW).text, "for home");
  assert.equal(leftOn(s, slotOf("ask", "garden", "owner"), NOW).text, "for the garden shop");
  assert.equal(leftOn(s, slotOf("ask", "home", "p2"), NOW), null);
  assert.equal(leftOn(s, slotOf("reply:claude:1", "home", "owner"), NOW), null);
});
test(`after ${WORDS_DAYS} days they are gone, and tidying takes them off the shelf`, () => {
  const s = shelf();
  leaveOn(s, slot, "old", NOW);
  assert.equal(leftOn(s, slot, NOW + (WORDS_DAYS - 1) * DAY).text, "old");
  assert.equal(leftOn(s, slot, NOW + WORDS_DAYS * DAY), null);
  s.setItem("mc-theme", "dark");
  tidy(s, NOW + WORDS_DAYS * DAY);
  assert.equal(s.length, 1);
  assert.equal(s.getItem("mc-theme"), "dark");
});
test(`no more than ${WORDS_MOST}; the newest stay`, () => {
  const s = shelf();
  for (let i = 0; i < WORDS_MOST + 25; i++) leaveOn(s, slotOf(`reply:${i}`, null, null), `reply ${i}`, NOW + i);
  tidy(s, NOW + DAY);
  assert.equal(s.length, WORDS_MOST);
  assert.equal(leftOn(s, slotOf("reply:24", null, null), NOW + DAY), null);
  assert.equal(leftOn(s, slotOf("reply:25", null, null), NOW + DAY).text, "reply 25");
});
test("a full shelf gives up the oldest for what is typed now, and never breaks the page", () => {
  const s = shelf(6_000);
  for (let i = 0; i < 50; i++) leaveOn(s, slotOf(`reply:${i}`, null, null), "x".repeat(60), NOW + i);
  leaveOn(s, slot, "y".repeat(1_500), NOW + 100);
  assert.equal(leftOn(s, slot, NOW + 100).text.length, 1_500);
  leaveOn(s, slot, "z".repeat(50_000), NOW + 101); // never fits
  assert.equal(leftOn(s, slot, NOW + 101).text.length, 1_500);
});
test("a damaged entry is no words, and goes", () => {
  const s = shelf();
  for (const bad of ["{", "null", '{"text":5,"at":1}', '{"text":"a"}', "[]"]) {
    s.setItem(slot, bad);
    assert.equal(leftOn(s, slot, NOW), null);
    tidy(s, NOW);
    assert.equal(s.length, 0);
  }
});
test("when it was, in words", () => {
  assert.equal(leftAgo(NOW, NOW - 5), "just now");
  assert.equal(leftAgo(NOW, NOW + 5 * 60_000), "5 min ago");
  assert.equal(leftAgo(NOW, NOW + 60 * 60_000), "1 h ago");
  assert.equal(leftAgo(NOW, NOW + 3 * DAY), "3 days ago");
});

const enter = { key: "Enter" };
test("at a computer Enter sends where the box says so; Shift adds a line", () => {
  assert.equal(sendsNow(enter, { enter: "send", touch: false }), true);
  assert.equal(sendsNow({ ...enter, shiftKey: true }, { enter: "send", touch: false }), false);
  assert.equal(sendsNow(enter, { enter: "line", touch: false }), false);
  assert.equal(sendsNow({ key: "a" }, { enter: "send", touch: false }), false);
});
test("on a phone the return key never sends", () => {
  assert.equal(sendsNow(enter, { enter: "send", touch: true }), false);
});
test("Ctrl or Cmd with Enter sends everywhere, a keyboard at a tablet too", () => {
  for (const o of [{ enter: "send", touch: true }, { enter: "line", touch: false }]) {
    assert.equal(sendsNow({ ...enter, ctrlKey: true }, o), true);
    assert.equal(sendsNow({ ...enter, metaKey: true }, o), true);
  }
});
test("Enter that ends a word being put together sends nothing", () => {
  assert.equal(sendsNow({ ...enter, composing: true }, { enter: "send", touch: false }), false);
  assert.equal(sendsNow({ ...enter, ctrlKey: true, composing: true }, { enter: "send", touch: false }), false);
});

test("what is written on while a message is being sent stays", () => {
  assert.equal(afterSent("Fix the gate")("Fix the gate"), "");
  assert.equal(afterSent("Fix the gate")("Fix the gate\nAnd the fence"), "And the fence");
  assert.equal(afterSent("Fix the gate")("Water the roses"), "Water the roses");
});

test("words that come in by a link don't write over what was left there", () => {
  const s = shelf();
  leaveOn(s, slot, "A long job, half written", NOW);
  assert.deepEqual(openBox(s, slot, "Update the docs", NOW + DAY), { text: "Update the docs", since: null, other: { text: "A long job, half written", at: NOW } });
  // and the next time the page opens, both are still there
  assert.deepEqual(openBox(s, slot, "", NOW + 2 * DAY), { text: "Update the docs", since: NOW + DAY, other: { text: "A long job, half written", at: NOW } });
});
test("the same words again, or an empty box, put nothing aside", () => {
  const s = shelf();
  assert.deepEqual(openBox(s, slot, "", NOW), { text: "", since: null, other: null });
  leaveOn(s, slot, "Update the docs", NOW);
  assert.equal(openBox(s, slot, "Update the docs ", NOW + 1).other, null);
  assert.equal(leftOn(s, asideOf(slot), NOW + 1), null);
  assert.deepEqual(openBox(s, slot, "", NOW + 2), { text: "Update the docs ", since: NOW + 1, other: null });
});

// ─── every box ───
const root = path.join(import.meta.dirname, "..", "components");
const files = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith(".tsx"));
test("no box sends on Enter by a rule of its own", () => {
  const own = files.filter((f) => /"Enter" && !\w+\.shiftKey/.test(fs.readFileSync(path.join(root, f), "utf8")));
  assert.deepEqual(own, [], "use WriteBox or enterSends (components/ui/WriteBox.tsx): a phone has no Shift+Enter");
});
test("where a job, a reply or an answer is written, unsent words are kept", () => {
  for (const f of ["HubSection", "hub/SessionPanel", "hub/WaitingCard", "hub/Pilot", "hub/RunsSection", "hub/NewProject", "hub/LivePanels", "hub/TeamPanel"]) {
    const s = fs.readFileSync(path.join(root, `${f}.tsx`), "utf8");
    assert.match(s, /useWords\(/, f);
    assert.match(s, /<WriteBox/, f);
  }
});
test("a suggestion, an example or a link's words are given, not typed", () => {
  for (const [f, no] of [["HubSection", /setText\((q|ask)/], ["hub/SessionPanel", /setText\(prefill/]]) assert.doesNotMatch(fs.readFileSync(path.join(root, `${f}.tsx`), "utf8"), no, `${f}: the fourth of useWords puts them in`);
});
console.log(`${n} passed`);
