/** Rule 287: a file that only grows is read on from where the last reading stopped. Real files in a throwaway folder. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { eachLine, linesBack, linesFrom, readOn, restAfter, rests } = await import("../lib/growingFile.ts");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-grow-"));
const at = (n) => path.join(dir, n);
let n = 0;
const test = async (name, f) => {
  await f();
  n++;
  console.log(`ok ${name}`);
};
const all = async (file, o) => {
  const out = [];
  await eachLine(file, (l, i) => void out.push([i, l]), o);
  return out;
};
/** what was taken by each look, to see that only the new lines are */
const watcher = (file, more = {}) => {
  const taken = [];
  return { taken, look: () => ((taken.length = 0), readOn({ name: "t", file, fresh: () => [], take: (s, l, i) => (taken.push(l), s.push(`${i}:${l}`)), done: (s) => s.join("|"), ...more })) };
};

try {
  await test("lines as they are, also a last one without its line feed", async () => {
    fs.writeFileSync(at("a"), "one\ntwo\r\n\nfour");
    assert.deepEqual(await all(at("a")), [[0, "one"], [1, "two"], [2, ""], [3, "four"]]);
    fs.writeFileSync(at("a0"), "");
    assert.deepEqual(await all(at("a0")), []);
  });

  await test("a line longer than one piece of the file, and letters cut in two by the pieces", async () => {
    const long = "é€😀".repeat(400_000); // over 3 MB, and 9 bytes a time never fit a megabyte
    fs.writeFileSync(at("b"), `x\n${long}\ny\n`);
    const got = await all(at("b"));
    assert.equal(got.length, 3);
    assert.ok(got[1][1] === long && got[2][1] === "y");
  });

  await test("a message with a line separator inside stays one line", async () => {
    const line = JSON.stringify({ type: "user", text: "before\u2028after\u2029end" });
    fs.writeFileSync(at("c"), `${line}\n`);
    assert.equal(JSON.parse((await all(at("c")))[0][1]).text, "before\u2028after\u2029end");
  });

  await test("only the lines asked for, with their real numbers; enough is enough", async () => {
    fs.writeFileSync(at("d"), "a 1\nb 2\na 3\nb 4\na 5");
    assert.deepEqual(await all(at("d"), { want: ["a "] }), [[0, "a 1"], [2, "a 3"], [4, "a 5"]]);
    assert.deepEqual(await all(at("d"), { fromLine: 3 }), [[3, "b 4"], [4, "a 5"]]);
    const some = [];
    await eachLine(at("d"), (l) => (some.push(l), some.length < 2));
    assert.deepEqual(some, ["a 1", "b 2"]);
  });

  await test("from somewhere in the file: the line it falls in is left out", async () => {
    fs.writeFileSync(at("e"), "first line\nsecond line\nthird line");
    assert.deepEqual(await linesFrom(at("e"), 0), ["first line", "second line", "third line"]);
    assert.deepEqual(await linesFrom(at("e"), 3), ["second line", "third line"]);
    assert.deepEqual(await linesFrom(at("e"), 3, ["third"]), ["third line"]);
    assert.deepEqual(await linesFrom(at("e"), 25), []); // not one whole line left
  });

  await test("a file that grew: only its new lines are taken, with the right numbers", async () => {
    const f = at("f");
    fs.writeFileSync(f, "one\ntwo\n");
    const w = watcher(f);
    assert.equal(await w.look(), "0:one|1:two");
    assert.equal(w.taken.length, 2);
    assert.equal(await w.look(), "0:one|1:two");
    assert.equal(w.taken.length, 0);
    fs.appendFileSync(f, "three\nfour\n");
    assert.equal(await w.look(), "0:one|1:two|2:three|3:four");
    assert.deepEqual(w.taken, ["three", "four"]);
  });

  await test("a line that is still being written waits; one without a line feed is taken once", async () => {
    const f = at("g");
    fs.writeFileSync(f, '{"a":1}\n{"b":');
    const w = watcher(f);
    assert.equal(await w.look(), '0:{"a":1}');
    fs.appendFileSync(f, "2}");
    assert.equal(await w.look(), '0:{"a":1}|1:{"b":2}');
    assert.equal(await w.look(), '0:{"a":1}|1:{"b":2}');
    fs.appendFileSync(f, '\n{"c":3}\n');
    assert.equal(await w.look(), '0:{"a":1}|1:{"b":2}|2:{"c":3}');
  });

  await test("not the same file any more: read whole again", async () => {
    const f = at("h");
    const w = watcher(f);
    fs.writeFileSync(f, "one\ntwo\nthree\n");
    await w.look();
    fs.writeFileSync(f, "one\n"); // shorter
    assert.equal(await w.look(), "0:one");
    fs.writeFileSync(f, "uno\ndue\n"); // longer, other words before the place we stopped
    assert.equal(await w.look(), "0:uno|1:due");
    const big = "x".repeat(400);
    fs.writeFileSync(f, `head\n${big}\ntail\n`);
    await w.look();
    fs.writeFileSync(f, `HEAD\n${big}\ntail\nmore\n`); // only its beginning is another
    assert.equal(await w.look(), `0:HEAD|1:${big}|2:tail|3:more`);
    fs.rmSync(f);
    fs.writeFileSync(at("h2"), `HEAD\n${big}\ntail\nmore\nand more\n`);
    fs.renameSync(at("h2"), f); // put in place whole: as good as grown, or read again; the answer is the same
    assert.equal(await w.look(), `0:HEAD|1:${big}|2:tail|3:more|4:and more`);
  });

  await test("two at once: each line counted once", async () => {
    const f = at("i");
    fs.writeFileSync(f, "1\n2\n3\n");
    const w = watcher(f);
    const got = await Promise.all([w.look(), w.look(), w.look()]);
    assert.deepEqual(new Set(got), new Set(["0:1|1:2|2:3"]));
    fs.appendFileSync(f, "4\n");
    assert.deepEqual(new Set(await Promise.all([w.look(), w.look()])), new Set(["0:1|1:2|2:3|3:4"]));
  });

  await test("a reading that fails half-way leaves nothing behind, and doesn't stop the next", async () => {
    const f = at("j");
    fs.writeFileSync(f, "1\n2\n3\n");
    let bad = true;
    const look = () => readOn({ name: "bad", file: f, fresh: () => [], take: (s, l) => { s.push(l); if (bad && l === "2") throw new Error("no"); }, done: (s) => s.join("") });
    await assert.rejects(look(), /no/);
    bad = false;
    assert.equal(await look(), "123");
    await assert.rejects(readOn({ name: "t", file: at("nothing"), fresh: () => 0, take() {}, done: (s) => s }));
  });

  await test("enough: nothing more is read; an old file is read, not remembered", async () => {
    const f = at("k");
    fs.writeFileSync(f, "1\n2\n");
    const w = watcher(f, { name: "few", enough: (s) => s.length >= 2 });
    await w.look();
    fs.appendFileSync(f, "3\n");
    assert.equal(await w.look(), "0:1|1:2");
    const old = new Date(Date.now() - 86_400_000);
    fs.utimesSync(f, old, old);
    const o = watcher(f, { name: "old" });
    assert.equal(await o.look(), "0:1|1:2|2:3");
    await o.look();
    assert.equal(o.taken.length, 3);
  });

  await test("backwards: the lines a reading from somewhere left out, the last one first", async () => {
    const f = at("back");
    const back = async (start, o) => {
      const out = [];
      await linesBack(f, start, (l) => void out.push(l), o);
      return out;
    };
    fs.writeFileSync(f, "one\ntwo\r\nthree\nfour");
    assert.deepEqual(await back(6), ["two", "one"]); // in the middle of "two"
    assert.deepEqual(await back(4), ["two", "one"]); // a reading from exactly there leaves "two" out as well
    assert.deepEqual(await back(99), ["four", "three", "two", "one"]);
    assert.deepEqual(await back(0), ["one"]);
    assert.deepEqual(await back(99, { downTo: 5 }), ["four", "three", "two"]); // "two" ends after 5, "one" before it
    assert.deepEqual(await back(99, { want: ["o"] }), ["four", "two", "one"]);
    const few = [];
    await linesBack(f, 99, (l) => (few.push(l), few.length < 2));
    assert.deepEqual(few, ["four", "three"]);
    fs.writeFileSync(f, "");
    assert.deepEqual(await back(0), []);

    // both together are the whole file, wherever the cut falls: also in a line longer than what is read at once
    for (let i = 0; i < 60; i++) {
      const lines = Array.from({ length: 1 + (i % 9) }, (_, k) => `${k} ${"é\u2028x".repeat(Math.floor(Math.random() ** 6 * 400_000))}`);
      fs.writeFileSync(f, lines.join("\n") + (i % 2 ? "\n" : ""));
      const start = 1 + Math.floor(Math.random() * fs.statSync(f).size);
      assert.deepEqual([...(await back(start)).reverse(), ...(await linesFrom(f, start))], lines, `case ${i}`);
    }
  });

  await test("a file that is slow to open is left alone for a while, a quick one never", async () => {
    assert.deepEqual([0, 20, 99, 100, 550, 9_000].map(restAfter), [0, 0, 0, 1_000, 5_500, 15_000]);
    const f = at("l");
    fs.writeFileSync(f, "1\n");
    const w = watcher(f);
    await w.look();
    assert.equal(rests(f), false);
    globalThis.__mcGrowing.rest.set(f.toLowerCase(), Date.now() + 1_000);
    assert.equal(rests(f), true);
    fs.appendFileSync(f, "2\n");
    assert.equal(await w.look(), "0:1|1:2"); // whoever asks all the same gets it as it is now
    globalThis.__mcGrowing.rest.set(f.toLowerCase(), Date.now() - 1);
    assert.equal(rests(f), false);
  });

  await test("what is kept stays small: thirty files at most", async () => {
    for (let i = 0; i < 45; i++) {
      fs.writeFileSync(at(`m${i}`), "x\n");
      await watcher(at(`m${i}`)).look();
    }
    assert.ok(globalThis.__mcGrowing.kept.size <= 30, String(globalThis.__mcGrowing.kept.size));
    assert.equal(globalThis.__mcGrowing.going.size, 0);
  });
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${n} tests passed`);
