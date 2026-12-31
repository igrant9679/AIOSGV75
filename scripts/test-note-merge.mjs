// Rule 319: two hands in one note. Run: node --experimental-strip-types scripts/test-note-merge.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { caretIn, mergeText, mergeTicks } from "../lib/noteMergeRules.ts";

let n = 0;
const ok = (what) => console.log(`ok ${++n} ${what}`);
const t = (text, done = false) => ({ text, done });

{
  const was = [t("a"), t("b"), t("c")];
  assert.deepEqual(mergeTicks(was, [t("a"), t("b", true), t("c")], was), [t("a"), t("b", true), t("c")]);
  assert.deepEqual(mergeTicks(was, [t("a"), t("b", true), t("c")], [...was, t("from an agent")]), [t("a"), t("b", true), t("c"), t("from an agent")]);
  assert.deepEqual(mergeTicks(was, [t("a"), t("c")], [...was, t("new")]), [t("a"), t("c"), t("new")], "removed here, added there");
  assert.deepEqual(mergeTicks(was, [...was, t("mine")], [...was, t("theirs")]), [...was, t("theirs"), t("mine")]);
  assert.deepEqual(mergeTicks(was, [...was, t("same")], [...was, t("same")]), [...was, t("same")], "added on both sides: once");
  assert.deepEqual(mergeTicks(was, was, [t("c"), t("a", true)]), [t("c"), t("a", true)], "nothing done here: the note as it is");
  assert.deepEqual(mergeTicks(was, [t("a", true), t("b"), t("c")], [t("c"), t("b"), t("a")]), [t("c"), t("b"), t("a", true)], "their order stays");
  assert.deepEqual(mergeTicks(was, [t("a", true), t("b"), t("c")], [t("b"), t("c")]), [t("b"), t("c")], "removed there: ticking it here doesn't bring it back");
  assert.deepEqual(mergeTicks(was, [], [...was, t("new")]), [t("new")]);
  assert.deepEqual(mergeTicks([], [t("x")], [t("y")]), [t("y"), t("x")]);
  ok("goals: a tick, a removal and an addition go into the list as it is now");
}
{
  const was = [t("x"), t("x", true), t("x")];
  assert.deepEqual(mergeTicks(was, [t("x"), t("x")], was), [t("x"), t("x")], "the ticked one of three equal ones was removed");
  assert.deepEqual(mergeTicks(was, [t("x"), t("x", true)], was), [t("x"), t("x", true)]);
  assert.deepEqual(mergeTicks([t("x")], [t("x"), t("x")], [t("x")]), [t("x"), t("x")]);
  assert.deepEqual(mergeTicks([t("x"), t("x")], [t("x"), t("x", true)], [t("x"), t("x"), t("z")]), [t("x"), t("x", true), t("z")]);
  ok("goals with the same words");
}
{
  // whatever the page did, with nobody else about, is what is saved
  const rnd = ((s) => () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff))(7);
  for (let i = 0; i < 3000; i++) {
    const was = Array.from({ length: Math.floor(rnd() * 6) }, () => t("abc"[Math.floor(rnd() * 3)], rnd() < 0.5));
    let mine = was.map((x) => ({ ...x }));
    const k = Math.floor(rnd() * mine.length);
    if (rnd() < 0.4 && mine.length) mine[k].done = !mine[k].done;
    else if (rnd() < 0.5 && mine.length) mine.splice(k, 1);
    else mine.push(t("abc"[Math.floor(rnd() * 3)]));
    const got = mergeTicks(was, mine, was);
    const key = (l) => l.map((x) => `${x.text}${x.done}`).sort().join();
    assert.equal(key(got), key(mine), JSON.stringify({ was, mine, got }));
    // and somebody else's addition is still there afterwards
    assert.equal(key(mergeTicks(was, mine, [...was, t("other")])), key([...mine, t("other")]));
  }
  ok("goals: 3,000 random steps, alone and beside an addition");
}
{
  const day = "Morning: called the bank.\n\n**09:10 · [[claude]]:** Report sent.\n";
  const agent = `${day.trimEnd()}\n\n**11:00 · [[talos]]:** Backup done.\n`;
  assert.equal(mergeText(day, `${day}Lunch with the team.`, day), `${day}Lunch with the team.`);
  assert.equal(mergeText(day, day, agent), agent);
  assert.equal(mergeText(day, `${day}Lunch with the team.`, agent), `${day}Lunch with the team.\n\n**11:00 · [[talos]]:** Backup done.\n`, "typed at the end, an entry added at the end: both, as two paragraphs");
  assert.equal(mergeText(day, day.replace("called", "rang"), agent), agent.replace("called", "rang"), "a word changed further up");
  assert.equal(mergeText("One line", "One line and more", "One line\n\n**10:00 · [[x]]:** Entry\n"), "One line and more\n\n**10:00 · [[x]]:** Entry\n");
  assert.equal(mergeText("", "hel", "**10:00 · [[x]]:** Entry\n"), "hel\n\n**10:00 · [[x]]:** Entry\n", "an empty day: what is typed stays where it is typed");
  assert.equal(mergeText("", "", "**10:00** Entry\n"), "**10:00** Entry\n");
  ok("journal: words typed here and an agent's entry");
}
{
  const mem = "# Shared Memory\n\n- a\n- b\n- c\n";
  assert.equal(mergeText(mem, mem.replace("- b\n", ""), `${mem}- d\n`), "# Shared Memory\n\n- a\n- c\n- d\n", "a fact removed here, one added there");
  assert.equal(mergeText(mem, `${mem}- mine\n`, `${mem}- theirs\n`), `${mem}- mine\n- theirs\n`);
  assert.equal(mergeText(mem, `${mem}- same\n`, `${mem}- same\n`), `${mem}- same\n`);
  // changed in several places on both sides (the page was open all morning)
  const long = Array.from({ length: 40 }, (_, i) => `- fact ${i}`);
  const theirs = [...long.slice(0, 3), "- fact 3, put right", ...long.slice(4, 20), "- put in between", ...long.slice(20), "- e1", "- e2"].join("\n");
  const mine = [...long.slice(0, 10), "- fact 10, mine", ...long.slice(11, 39), "- fact 39 and more"].join("\n");
  assert.equal(mergeText(long.join("\n"), mine, theirs), [...long.slice(0, 3), "- fact 3, put right", ...long.slice(4, 10), "- fact 10, mine", ...long.slice(11, 20), "- put in between", ...long.slice(20, 39), "- fact 39 and more", "- e1", "- e2"].join("\n"));
  ok("memory: changes in different places, on both sides");
}
{
  const was = "top\nmiddle\nend";
  assert.equal(mergeText(was, "top\nmy middle\nend", "top\ntheir middle\nend"), "top\nmy middle\ntheir middle\nend", "the same line: both stay");
  assert.equal(mergeText(was, "top\nend", "top\ntheir middle\nend"), "top\ntheir middle\nend", "taken out here, changed there: the change stays");
  assert.equal(mergeText(was, "top\nmy middle\nend", "top\nend"), "top\nmy middle\nend");
  assert.equal(mergeText(was, "top\nend", "top\nend"), "top\nend");
  // two devices type in the same line: it settles, and neither loses a word
  let note = "Hello";
  const save = (from, text) => (note = mergeText(from, text, note));
  const a1 = save("Hello", "Hello wor");
  const b1 = save("Hello", "Hello there");
  assert.equal(b1, "Hello there\nHello wor");
  assert.equal(save(a1, "Hello world"), "Hello there\nHello world");
  ok("the same line changed on both sides");
}
{
  const crlf = "a\r\nb\r\n";
  assert.equal(mergeText(crlf, "a\nb\nc", crlf), "a\nb\nc", "a box in a page knows no \\r");
  assert.equal(mergeText(crlf, "a\nb\nc", "a\r\nb\r\n\r\nagent\r\n"), "a\nb\nc\n\nagent\n");
  assert.equal(mergeText(crlf, "a\nb\n", "a\r\nb\r\nx\r\n"), "a\r\nb\r\nx\r\n", "nothing typed: the note as it is");
  ok("line ends of Windows");
}
{
  // nothing anybody wrote may be missing: random notes, random changes on both sides
  const rnd = ((s) => () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff))(11);
  const pick = (k) => Math.floor(rnd() * k);
  let id = 0;
  const change = (lines, who) => {
    const out = [...lines];
    const wrote = [];
    for (let k = 0; k < 1 + pick(3); k++) {
      const at = pick(out.length + 1);
      const words = `${who}${id++}`;
      if (rnd() < 0.5 || !out.length) (out.splice(at, 0, words), wrote.push(words));
      else if (rnd() < 0.6) {
        const i = pick(out.length);
        if (wrote.includes(out[i])) continue;
        out[i] = words;
        wrote.push(words);
      } else {
        const i = pick(out.length);
        if (!wrote.includes(out[i])) out.splice(i, 1);
      }
    }
    return { out, wrote };
  };
  for (let i = 0; i < 4000; i++) {
    const base = Array.from({ length: 1 + pick(12) }, (_, k) => (rnd() < 0.2 ? "" : `line ${k} ${pick(3)}`));
    const [a, b] = [change(base, "mine"), change(base, "theirs")];
    const got = mergeText(base.join("\n"), a.out.join("\n"), b.out.join("\n")).split("\n");
    const say = JSON.stringify({ base, a: a.out, b: b.out, got });
    for (const w of [...a.wrote, ...b.wrote]) assert.equal(got.filter((l) => l === w).length, 1, `${w} once: ${say}`);
    // a line neither side touched is still there
    for (const l of new Set(base)) if (l && a.out.filter((x) => x === l).length === b.out.filter((x) => x === l).length && a.out.includes(l) && base.filter((x) => x === l).length === a.out.filter((x) => x === l).length) assert.ok(got.includes(l), `${l} kept: ${say}`);
    // alone, it is exactly what was typed
    assert.equal(mergeText(base.join("\n"), a.out.join("\n"), base.join("\n")), a.out.join("\n"));
  }
  ok("4,000 random notes with changes on both sides: nothing written is lost or doubled");
}
{
  const long = Array.from({ length: 6000 }, (_, i) => `line ${i}`);
  const t0 = Date.now();
  const got = mergeText(long.join("\n"), long.map((l, i) => (i % 7 ? l : `${l} mine`)).join("\n"), long.map((l, i) => (i % 11 ? l : `${l} theirs`)).join("\n"));
  assert.ok(got.includes("line 7 mine") && got.includes("line 11 theirs"));
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  ok(`a very long note changed all over: ${Date.now() - t0} ms`);
}
{
  assert.equal(caretIn("abc|".slice(0, 3), "abc\n\nentry", 3), 3, "typing at the end, an entry comes below: the caret stays");
  assert.equal(caretIn("- a\n- mine", "- a\n- b\n- mine", 10), 14, "a line came in above");
  assert.equal(caretIn("same", "same", 2), 2);
  assert.equal(caretIn("abc", "x", 3), 1);
  ok("the caret stays with the words it is at");
}
console.log(`${n} ok`);
