/** Rule 341: a long file is read from its bookmark when what was worked out of it is forgotten. Real files in a throwaway folder. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const lib = (f) => import(new URL(`../lib/${f}.ts`, import.meta.url).href);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-long-"));
const was = process.cwd();
process.chdir(dir);
const { eachLine, readOn } = await lib("growingFile");
const MARKS = path.join(dir, "data", "long-files.json");
const at = (n) => path.join(dir, n);
const test = async (name, f) => {
  await f();
  console.log(`ok ${name}`);
};
/** Everything in the memory of this program is gone, as after an update. What was being saved is on disk first. */
const restart = async () => {
  await globalThis.__mcLongFiles?.save;
  globalThis.__mcGrowing.kept.clear();
  delete globalThis.__mcLongFiles;
};
/** the last three lines and how many there are, from a file where every tenth line goes on with the one before ("+") */
const KEEP = 3;
const last = (file) => {
  const taken = [];
  const look = () => {
    taken.length = 0;
    return readOn({
      name: "last",
      file,
      fresh: () => ({ before: 0, out: [], places: [] }),
      take: (s, l, n, b) => {
        taken.push(n);
        if (l.startsWith("+")) return void (s.out[s.out.length - 1] += l);
        s.places.push({ offset: b, lines: n, before: s.before + s.out.length });
        s.out.push(`${n}:${l}`);
        while (s.out.length > KEEP * 2) (s.out.shift(), s.before++);
        while (s.places.length > 1 && s.before + s.out.length - s.places[1].before >= KEEP) s.places.shift();
      },
      done: (s) => ({ all: s.before + s.out.length, last: s.out.slice(-KEEP) }),
      end: {
        begins: (s) => (s.places.length && s.before + s.out.length - s.places[0].before >= KEEP ? s.places[0] : undefined),
        from: (p) => ({ before: p.before, out: [], places: [{ offset: p.offset, lines: p.lines, before: p.before }] }),
        long: 400,
      },
    });
  };
  return { taken, look };
};
const lines = (from, to) => Array.from({ length: to - from }, (_, i) => `${(from + i) % 10 === 9 ? "+" : ""}line ${from + i} with its words`).join("\n") + "\n";

try {
  await test("forgotten: read on from the bookmark, and the answer is the same", async () => {
    fs.writeFileSync(at("a"), lines(0, 200));
    const a = last(at("a"));
    const whole = await a.look();
    assert.equal(a.taken.length, 200);
    assert.equal(whole.all, 180);
    await restart();
    assert.deepEqual(await a.look(), whole);
    assert.ok(a.taken.length < 12 && a.taken[0] > 185, `read ${a.taken.length} lines, from ${a.taken[0]}`);
    fs.appendFileSync(at("a"), lines(200, 260));
    await restart();
    const more = await a.look();
    assert.ok(a.taken.length < 80);
    assert.equal(more.all, 234);
    assert.deepEqual(more.last, ["256:line 256 with its words", "257:line 257 with its words", "258:line 258 with its words+line 259 with its words"]);
  });

  await test("on disk stands nothing of what the file says", async () => {
    await globalThis.__mcLongFiles.save;
    const j = JSON.parse(fs.readFileSync(MARKS, "utf8"));
    assert.equal(Object.keys(j.marks).length, 1);
    assert.doesNotMatch(JSON.stringify(j), /with its words/);
  });

  await test("another file in its place, or other bytes before it: read whole", async () => {
    const a = last(at("a"));
    await restart();
    const text = fs.readFileSync(at("a"), "utf8");
    fs.writeFileSync(at("a"), text.replace("line 0 ", "LINE 0 ")); // the same length, other first bytes
    await a.look();
    assert.equal(a.taken.length, 260);
    await restart();
    fs.renameSync(at("a"), at("old"));
    fs.writeFileSync(at("a"), lines(1000, 1300));
    assert.equal((await a.look()).all, 270);
    assert.equal(a.taken.length, 300);
    await restart();
    fs.truncateSync(at("a"), 300); // shorter than where the bookmark is
    await a.look();
    assert.equal(a.taken[0], 0);
  });

  await test("bookmarks lost or damaged: read whole, and made again", async () => {
    const a = last(at("old"));
    for (const broken of [null, "{ not json", '{"marks":{"last|x":{"offset":-1}}}']) {
      await restart();
      if (broken === null) fs.rmSync(MARKS, { force: true });
      else fs.writeFileSync(MARKS, broken);
      assert.equal((await a.look()).all, 234);
      assert.equal(a.taken.length, 260);
    }
    await restart();
    await a.look();
    assert.ok(a.taken.length < 80);
  });

  await test("a short file gets none", async () => {
    fs.rmSync(MARKS, { force: true });
    await restart();
    fs.writeFileSync(at("s"), lines(0, 12));
    await last(at("s")).look();
    assert.equal(globalThis.__mcLongFiles.marks.size, 0);
  });

  // a conversation of 120 MB: 2,600 steps, each with a long answer, and a picture near the end
  const T0 = Date.UTC(2026, 11, 30, 9);
  const big = "x".repeat(45_000);
  const row = (i, o) => JSON.stringify({ timestamp: new Date(T0 + i * 1000).toISOString(), ...o });
  const steps = (from, to) => {
    const out = [];
    for (let i = from; i < to; i++) {
      if (i % 40 === 0) out.push(row(i, { type: "user", message: { role: "user", content: `Next: part ${i}` } }));
      if (i % 7 === 0) out.push(row(i, { type: "assistant", message: { content: [{ type: "text", text: `Now part ${i}.` }] } }), row(i, { type: "assistant", message: { content: [{ type: "text", text: "And its tests." }] } }));
      out.push(row(i, { type: "assistant", message: { content: [{ type: "tool_use", id: `t${i}`, name: "Bash", input: { command: `make part-${i}` } }] } }));
      const content = i % 500 === 490 ? [{ type: "image", source: { type: "base64", media_type: "image/png", data: `cGljdHVyZS${i}` } }] : `${i} ${big}`;
      out.push(row(i, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: `t${i}`, content }] } }));
    }
    return out.join("\n") + "\n";
  };
  const file = at("11111111-2222-4333-8444-555555555555.jsonl");
  const key = "claude:11111111-2222-4333-8444-555555555555";
  fs.writeFileSync(file, steps(0, 2600));
  fs.writeFileSync(at("data/sessions-cache.json"), JSON.stringify({ v: Number(/CACHE_VERSION = (\d+)/.exec(fs.readFileSync(path.join(was, "lib/sessions.ts"), "utf8"))[1]), entries: { [file]: { sig: "", summary: { key, tool: "claude" }, samples: [], days: {} } } }));
  const { readThread, readThreadImage } = await lib("sessionThread");

  await test("a conversation opens from its last steps, every one as before", async () => {
    const whole = await readThread({ key, tool: "claude" }, 0);
    const t = await readThread({ key, tool: "claude" }, 1500);
    assert.equal(t.total, whole.total);
    assert.deepEqual(t.entries, whole.entries.slice(-1500));
    await restart();
    const m = Object.values(JSON.parse(fs.readFileSync(MARKS, "utf8")).marks);
    assert.equal(m.length, 1);
    assert.ok(whole.total - m[0].before >= 2000, "enough steps after it for whoever asks for the most");
    assert.deepEqual(await readThread({ key, tool: "claude" }, 1500), t);
    await restart();
    fs.appendFileSync(file, steps(2600, 2700));
    const grown = await readThread({ key, tool: "claude" }, 1500);
    const all = await readThread({ key, tool: "claude" }, 0);
    assert.equal(grown.total, all.total);
    assert.deepEqual(grown.entries, all.entries.slice(-1500));
  });

  await test("a picture among the last steps, and one from long before the bookmark", async () => {
    const all = (await readThread({ key, tool: "claude" }, 0)).entries.filter((e) => e.images);
    assert.equal(all.length, 5);
    await restart();
    const from = JSON.parse(fs.readFileSync(MARKS, "utf8")).marks;
    const line = Object.values(from)[0].lines;
    const refs = all.map((e) => e.images[0]);
    assert.ok(Number(refs[0].split(".")[0]) < line && Number(refs[4].split(".")[0]) > line);
    for (const [i, ref] of refs.entries()) assert.equal((await readThreadImage(key, ref))?.data, `cGljdHVyZS${i * 500 + 490}`);
  });

  await test("lines counted from the bookmark are the file's own", async () => {
    const seen = [];
    await eachLine(file, (l, n) => (seen.push([n, l.length]), seen.length < 3), { fromLine: 5500, near: "thread" });
    const plain = [];
    await eachLine(file, (l, n) => (plain.push([n, l.length]), plain.length < 3), { fromLine: 5500 });
    assert.deepEqual(seen, plain);
  });
  console.log("8 passed");
} finally {
  await globalThis.__mcLongFiles?.save?.catch(() => {});
  process.chdir(was);
  for (let i = 0; i < 20; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}
