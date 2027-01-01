// Rule 318: a session's conversation comes without what is folded away, and only the blocks that changed.
// Run: node --experimental-strip-types scripts/test-thread-parts.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { registerHooks } from "node:module";

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { lighten, blocksOf, threadOf, entryOf, placeOf, withBlock } = await import("../lib/threadPartsRules.ts");
const { partsOf, mergeParts, haveOf, readHave } = await import("../lib/answerPartsRules.ts");

let n = 0;
const ok = (what) => console.log(`ok ${++n} ${what}`);
const tagOf = (t) => crypto.createHash("sha1").update(t).digest("base64url").slice(0, 12);
const tool = (i, input = "x".repeat(900), output = "y".repeat(3000)) => ({ kind: "tool", ts: i, id: `t${i}`, name: "Bash", summary: `Bash: step ${i}`, input, ...(output === null ? {} : { output }) });
const said = (i) => ({ kind: i % 10 ? "assistant" : "user", ts: i, text: `words ${i}` });
/** a session of `total` entries, of which the newest `limit` are read (every third one is a tool call) */
const whole = (total) => Array.from({ length: total }, (_, i) => (i % 3 ? tool(i) : said(i)));
const read = (all, limit) => {
  const entries = limit > 0 ? all.slice(-limit) : all;
  return { key: "claude:s", entries, total: all.length, truncated: entries.length < all.length };
};
/** what the page does with an answer, through JSON as on the wire */
const look = (page, body) => {
  const sent = JSON.parse(JSON.stringify(partsOf(haveOf(page), body, tagOf)));
  return { page: mergeParts(page, sent), sent };
};

{
  const e = lighten(tool(1));
  assert.equal(e.input, "");
  assert.equal(e.output, "");
  assert.equal(e.more, true);
  assert.equal(e.summary, "Bash: step 1");
  assert.equal("output" in lighten(tool(1, "x".repeat(900), null)), false, "a call without a result must still say so");
  assert.deepEqual(lighten(tool(2, "ls", "a b")), tool(2, "ls", "a b"), "a short one comes whole");
  assert.deepEqual(lighten(said(3)), said(3));
  assert.deepEqual(lighten(lighten(tool(4))), lighten(tool(4)), "twice is once: an answer another machine made light already");
  const failed = lighten({ ...tool(5), isError: true, images: ["7.0"] });
  assert.equal(failed.isError, true);
  assert.deepEqual(failed.images, ["7.0"]);
  assert.equal(lighten({ ...tool(6), id: "" }).input.length, 900, "one that can't be asked for comes whole");
  ok("a long tool call comes with its line, its mark and its pictures only");
}
{
  const input = JSON.stringify({ questions: [{ question: `Which colour? ${"long words ".repeat(60)}`, options: [{ label: "blue" }, { label: "red" }] }] });
  const q = { kind: "tool", ts: 1, id: "q", name: "AskUserQuestion", summary: "AskUserQuestion", input };
  assert.equal(lighten(q).input, input);
  ok("a question keeps its words and choices");
}
{
  const all = whole(100);
  const { page } = look(null, blocksOf(read(all, withBlock(600))));
  const t = threadOf(page);
  assert.equal(t.total, 100);
  assert.equal(t.from, 0);
  assert.equal(t.truncated, false);
  assert.deepEqual(t.entries, all.map(lighten));
  assert.deepEqual(threadOf(look(null, blocksOf(read([], 640))).page).entries, []);
  ok("a short session comes whole, in order; an empty one is empty");
}
{
  // it works on: at every step the window moves, and only the last block (or the last two) travels
  const all = whole(1000);
  let page = look(null, blocksOf(read(all, withBlock(600)))).page;
  const first = JSON.stringify(page).length;
  let sentMost = 0;
  for (let i = 1000; i < 1130; i++) {
    all.push(i % 3 ? tool(i) : said(i));
    const r = look(page, blocksOf(read(all, withBlock(600))));
    page = r.page;
    const t = threadOf(page);
    assert.deepEqual(t.entries, all.slice(t.from).map(lighten));
    assert.ok(t.entries.length >= 600 && t.entries.length <= 640, `${t.entries.length}`);
    assert.equal(t.truncated, true);
    const blocks = Object.keys(r.sent).filter((k) => /^b\d/.test(k));
    assert.equal(blocks.length, 1, `one block at step ${i}, got ${blocks}`);
    sentMost = Math.max(sentMost, JSON.stringify(r.sent).length);
  }
  assert.ok(sentMost < first / 5, `${sentMost} of ${first}`);
  const heavy = JSON.stringify(read(all, 600)).length;
  assert.ok(first < heavy / 5, `${first} of ${heavy}`);
  ok(`a step sends one block (at most ${sentMost} characters), not the conversation (${heavy})`);
}
{
  // a result arrives for a call that is further back: its block, and no other
  const all = whole(200);
  all[50] = tool(50, "x".repeat(900), null);
  const a = look(null, blocksOf(read(all, 640)));
  assert.equal(threadOf(a.page).entries[50].output, undefined);
  all[50] = tool(50);
  const b = look(a.page, blocksOf(read(all, 640)));
  assert.deepEqual(Object.keys(b.sent).sort(), ["_parts", "b40_1"]);
  assert.equal(threadOf(b.page).entries[50].output, "");
  // unchanged entries are the very same objects, so their rows aren't drawn again
  assert.equal(threadOf(b.page).entries[0], threadOf(a.page).entries[0]);
  const c = look(b.page, blocksOf(read(all, 640)));
  assert.equal(c.page, b.page, "nothing changed: the very same answer");
  ok("a late result sends its own block; nothing new sends nothing");
}
{
  for (const total of [1, 39, 40, 41, 640, 1999, 2000, 2001, 9999, 20_000]) {
    const all = Array.from({ length: total }, (_, i) => said(i));
    const { page } = look(null, blocksOf(read(all, 0)));
    assert.ok(Object.keys(page).length <= 60, `${total}: ${Object.keys(page).length} parts`);
    assert.equal(Object.keys(readHave(haveOf(page))).length, Object.keys(page).length - 1, "every part is named at the next look");
    assert.deepEqual(threadOf(page).entries, all);
  }
  ok("“Load all” of a very long session stays within the parts a page may name");
}
{
  // the whole session grows past a size of block: everything once more, nothing left over from before
  const all = Array.from({ length: 2000 }, (_, i) => said(i));
  const a = look(null, blocksOf(read(all, 0)));
  all.push(said(2000));
  const b = look(a.page, blocksOf(read(all, 0)));
  assert.deepEqual(threadOf(b.page).entries, all);
  ok("bigger blocks replace the smaller ones");
}
{
  // a session that got shorter (rewound), and one that lost its older entries
  const all = whole(300);
  const a = look(null, blocksOf(read(all, 640)));
  const less = all.slice(0, 130);
  assert.deepEqual(threadOf(look(a.page, blocksOf(read(less, 640))).page).entries, less.map(lighten));
  ok("what is gone from the session goes from the page");
}
{
  // a machine on an older version sends everything, with a tag; also right after one that sent blocks
  const all = whole(700);
  const old = { tag: "abcdef0123456789", ...read(all, 600) };
  const before = look(null, blocksOf(read(all, 640))).page;
  for (const page of [null, before]) {
    const t = threadOf(mergeParts(page, old));
    assert.equal(t.entries.length, 600);
    assert.equal(t.from, 100);
    assert.equal(t.truncated, true);
    assert.equal(t.entries[1].input, all[101].input);
  }
  // and back again: the tag names no part, so all of it is sent
  const back = JSON.parse(JSON.stringify(partsOf(old.tag, blocksOf(read(all, 640)), tagOf)));
  assert.deepEqual(threadOf(mergeParts(old, back)).entries, all.slice(-threadOf(back).entries.length).map(lighten));
  assert.equal("entries" in mergeParts(old, back), false);
  ok("an older machine's whole answer still draws, and the change over to blocks");
}
{
  const all = whole(50);
  const t = (entries, total = entries.length) => ({ entries, total });
  assert.deepEqual(entryOf(t(all), "t4"), { input: all[4].input, output: all[4].output });
  assert.equal(entryOf(t(all), "nope"), null);
  assert.equal(entryOf(t([tool(1, "a", null)]), "t1").output, undefined);
  // every reply counts its calls from 0: the place says which one is meant, also when some lines were added or lost since
  const same = Array.from({ length: 9 }, (_, i) => (i % 3 ? { ...tool(i, `input ${i}`), id: "call_0" } : said(i)));
  for (const i of [1, 2, 4, 5, 7, 8]) assert.equal(entryOf(t(same, 109), "call_0", 100 + i).input, `input ${i}`);
  assert.equal(entryOf(t(same), "call_0", 0).input, "input 1");
  assert.equal(entryOf(t(same), "call_0", 500).input, "input 8");
  assert.equal(entryOf(t(same), "call_0").input, "input 8", "no place given: the last one");
  assert.deepEqual([placeOf("12"), placeOf(null), placeOf(""), placeOf("-1"), placeOf("1e3")], [12, undefined, undefined, undefined, undefined]);
  ok("an opened row gets its own call, whole");
}
{
  const src = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const rows = src("components/hub/ThreadEntries.tsx"), panel = src("components/hub/useThread.ts");
  assert.ok(rows.includes("key={r.at}") && !/key=\{i\}|key=\{e\.id \+ i\}/.test(rows.slice(rows.indexOf("const StepsEntry"))), "a row is named by its place in the session, not in the window");
  assert.equal((panel.match(/\/api\/hub\/sessions\?(?:lanThread|thread|jobThread)=[^`]*`/g) ?? []).filter((u) => !u.includes("${known}")).length, 3, "every look at the thread is a light one (the other three are a row's own)");
  assert.ok(/entry=/.test(src("lib/peer.ts")) || /get\("entry"\)/.test(src("lib/peer.ts")));
  ok("the page asks the light way everywhere");
}
{
  const { lookOnceMore } = await import("../lib/threadPartsRules.ts");
  const was = { key: "codex:1", at: 100, live: true };
  assert.equal(lookOnceMore(was, { ...was, live: false }), true, "it ended: its last words may have come after the last look");
  assert.equal(lookOnceMore(was, { ...was, live: false, at: 200 }), true);
  assert.equal(lookOnceMore({ ...was, live: false }, { ...was, live: false, at: 200 }), true, "it went on for a moment elsewhere");
  for (const [a, b] of [[was, was], [was, { ...was, at: 200 }], [{ ...was, live: false }, was], [{ ...was, live: false }, { ...was, live: false }], [was, { key: "codex:2", at: 200, live: false }]]) assert.equal(lookOnceMore(a, b), false, JSON.stringify([a, b]));
  const hook = fs.readFileSync(new URL("../components/hub/useThread.ts", import.meta.url), "utf8");
  assert.ok(/if \(lookOnceMore\(was, listed\.current\)\) void load\(true\)/.test(hook), "the page does look");
  ok("a session that ends is looked at once more");
}
console.log(`${n} ok`);
