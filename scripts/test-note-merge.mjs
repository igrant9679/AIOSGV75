// Rule 319: two hands in one note. Run: node --experimental-strip-types scripts/test-note-merge.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { caretIn, cutWas, goalWords, mergeText, mergeTicks, wasFrom } from "../lib/noteMergeRules.ts";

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
  assert.deepEqual(mergeTicks([t("x"), t("x")], [t("x", true)], [t("x"), t("x")]), [t("x", true)], "one of two equal ones removed, the other ticked, in one go");
  ok("goals with the same words");
}
{
  // whatever the page did, with nobody else about, is what is saved
  const rnd = ((s) => () => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff))(7);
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
  // several lines in a row typed on there, one put between them here
  assert.equal(mergeText("a one\nb one\nc", "a one\nmine\nb one\nc", "a one two\nb one two\nc"), "a one two\nmine\nb one two\nc");
  assert.equal(mergeText("- call the bank\n- write Ann\nend", "- call the bank today\n- write Ann\nend", "- call the bank\n- mail Ann\nend"), "- call the bank today\n- mail Ann\nend");
  ok("the same line changed on both sides, and lines beside it");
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
  const rnd = ((s) => () => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff))(11);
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
  const lines = got.split("\n");
  assert.ok(lines.includes("line 7 mine") && lines.includes("line 11 theirs"));
  assert.equal(lines.length, 6000 + Math.ceil(6000 / 77), "only the lines both changed are there twice");
  // far apart here, in between there: 2,100 facts were 4,198 once
  const facts = Array.from({ length: 2100 }, (_, i) => `- fact ${i}`);
  const far = mergeText(facts.join("\n"), facts.map((l, i) => (i === 0 || i === 2099 ? `${l} mine` : l)).join("\n"), facts.map((l, i) => (i === 1000 ? `${l} theirs` : l)).join("\n"));
  assert.equal(far, facts.map((l, i) => (i === 0 || i === 2099 ? `${l} mine` : i === 1000 ? `${l} theirs` : l)).join("\n"));
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  ok(`a very long note changed all over: ${Date.now() - t0} ms`);
}
{
  // the blank just typed at the end of a line is no change of it, and it is still there to type on
  const entry = "**11:00 · [[talos]]:** Backup done.";
  assert.equal(mergeText("the papers by Friday and ", "the papers by Friday and a copy", `the papers by Friday and\n\n${entry}\n`), `the papers by Friday and a copy\n\n${entry}\n`);
  assert.equal(mergeText("one\nby Friday and ", "ONE\nby Friday and ", `one\nby Friday and\n\n${entry}\n`), `ONE\nby Friday and \n\n${entry}\n`);
  assert.equal(mergeText("A\n\n", "A\n\nB", `A\n\n${entry}\n`), `A\n\nB\n\n${entry}\n`, "after two Enters: a paragraph of its own, above theirs");
  const wide = mergeText("A", "A\n\n", `A\n\n${entry}\n`);
  assert.equal(wide, `A\n\n\n\n${entry}\n`, "two Enters and nothing typed yet: the empty line to write on is still there");
  assert.equal(caretIn("A\n\n", wide, 3), 3);
  assert.equal(mergeText("A", "A\n\n", wide), wide, "and it doesn't grow");
  assert.equal(mergeText("", "A\n\n", `${entry}\n`), `A\n\n\n\n${entry}\n`);
  ok("a pause in the middle of a line, or after two Enters");
}
{
  // what both sides only ADDED are lines of their own, however they begin; a line that stood there and goes on is one
  assert.equal(mergeText("- a\n", "- a\n- Call Ann tomorrow\n", "- a\n- Call Ann\n"), "- a\n- Call Ann tomorrow\n- Call Ann\n", "their new line isn't taken for the beginning of mine");
  assert.equal(mergeText("- a\n", "- a\nT\n", "- a\nTalos did it\n"), "- a\nT\nTalos did it\n");
  assert.equal(mergeText("", "Hello world", "Hello"), "Hello world\n\nHello");
  assert.equal(mergeText("- a\n", "- a\n- b\n- c\n", "- a\n- b\n"), "- a\n- b\n- c\n", "the same line on both sides: once");
  assert.equal(mergeText("A", "A b c", "A b"), "A b c", "a line that was there, typed on");
  ok("lines both sides added at one place");
}
{
  // another machine answers, and its copy is older: nothing of the page's text was taken out by anybody
  const was = "one\ntwo\nthree\n";
  assert.equal(mergeText(was, "one\ntwo\nthree\nfour\n", "one\n"), "one\nfour\n", "on one machine, two and three were taken out there");
  assert.equal(mergeText(was, "one\ntwo\nthree\nfour\n", "one\n", true), "one\ntwo\nthree\nfour\n");
  assert.equal(mergeText(was, "one\nthree\nfour\n", "one\ntwo\n", true), "one\nthree\nfour\n", "what was taken out here is taken out there");
  assert.equal(mergeText(was, `${was}four\n`, `${was}entry\n`, true), `${was}four\nentry\n`, "a newer copy: its lines stay");
  assert.equal(mergeText("Lunch with the te", "Lunch with the team", "Lunch wi", true), "Lunch with the team", "the same line, from before it was typed on");
  assert.equal(mergeText("", "a\nb", "a", true), "a\nb");
  const list = [t("a"), t("b", true), t("c")];
  assert.deepEqual(mergeTicks(list, [t("a", true), t("b", true), t("c")], [t("a"), t("b")], true), [t("a", true), t("b", true), t("c")], "goals: one that is missing there, one ticked here, one ticked before");
  assert.deepEqual(mergeTicks(list, [t("a"), t("b"), t("c")], [t("a"), t("b", true), t("c"), t("z")], true), [t("a"), t("b"), t("c"), t("z")], "a tick taken away here");
  assert.deepEqual(mergeTicks(list, [t("a"), t("c")], [t("a"), t("b")], true), [t("a"), t("c")], "removed here");
  ok("another machine's copy of the note");
}
{
  // the text before, sent as the piece that differs
  const rnd = ((s) => () => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff))(5);
  const word = () => Array.from({ length: Math.floor(rnd() * 7) }, () => ["a", "b", "\n", "\u{1F600}", "é"][Math.floor(rnd() * 5)]).join("");
  for (let i = 0; i < 5000; i++) {
    const [was, mine] = [word(), word()];
    const cut = JSON.parse(JSON.stringify(cutWas(was, mine)));
    assert.equal(wasFrom(cut, mine), was);
  }
  const long = "x".repeat(40_000);
  assert.ok(JSON.stringify(cutWas(long, `${long} and`)).length < 60);
  for (const bad of [null, undefined, "x", {}, { head: 1, tail: 0, text: "" }, { head: -1, tail: 0, text: "" }, { head: 0, tail: 0 }, { head: 0.5, tail: 0, text: "" }]) assert.equal(wasFrom(bad, ""), undefined);
  assert.equal(goalWords("  Call  Ann\tnow "), "Call Ann now");
  ok("the text before, sent as the piece that differs");
}
{
  assert.equal(caretIn("- a\n", "- a\n- fact\n", 4), 11, "on an empty line at the end and theirs begins there: below it");
  assert.equal(caretIn("", "entry\n", 0), 6);
  assert.equal(caretIn("- a\n\nend", "- a\n- fact\n\nend", 4), 4, "not at the end: with the words it is at");
  assert.equal(caretIn("abc|".slice(0, 3), "abc\n\nentry", 3), 3, "typing at the end, an entry comes below: the caret stays");
  assert.equal(caretIn("- a\n- mine", "- a\n- b\n- mine", 10), 14, "a line came in above");
  assert.equal(caretIn("same", "same", 2), 2);
  assert.equal(caretIn("abc", "x", 3), 1);
  const [before, after] = ["- a\n- mine is here\n- z", "- new\n- a\n- mine is here\n- z\n- entry"];
  assert.equal(caretIn(before, after, 10), 16, "changed above it and below it: in its own line, at the same letter");
  assert.equal(caretIn("one\nmy line\nend", "zero\none\nmy line and theirs\nend\nlast", 11), 16, "its line was changed as well");
  assert.equal(caretIn("a\nword\nb", "x\na\nother\nword two\nb\ny", 5), 13, "two lines stand there now: the one that goes on from it");
  ok("the caret stays with the words it is at");
}
console.log(`${n} ok`);
