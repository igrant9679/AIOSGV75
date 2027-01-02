// node --experimental-transform-types scripts/test-zip-read.mjs — single files out of a zip (rule 374), on zips made here byte by byte.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeZip as zip } from "./make-zip.mjs";

const Z = await import(new URL("../lib/zipRead.ts", import.meta.url).href);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zip-read-"));
let n = 0;
const t = async (name, fn) => {
  await fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};
const save = (name, b) => (fs.writeFileSync(path.join(dir, name), b), path.join(dir, name));
const out = path.join(dir, "out", "x.json");
const FILES = [["Takeout/", "", 0], ["Takeout/Keep/🎉 party.json", "{}"], ["Takeout/マイ アクティビティ/Gemini アプリ/a.json", "[1,2,3]"], ["Takeout/plain.txt", "as it is", 0], ["Takeout/empty.json", "", 0]];

await t("every name as it is written, in any language; folders are left out", async () => {
  for (const o of [{}, { big: true }, { note: "made by hand" }]) {
    const f = save("a.zip", zip(FILES, o));
    const all = await Z.zipEntries(f);
    assert.deepEqual(all.map((e) => e.name), FILES.slice(1).map((x) => x[0]), JSON.stringify(o));
    for (const [name, text] of FILES.slice(1)) {
      await Z.zipTake(f, all.find((e) => e.name === name), out);
      assert.equal(fs.readFileSync(out, "utf8"), text);
    }
  }
});
await t("how a file begins, without unpacking the rest", async () => {
  const f = save("b.zip", zip([["big.json", "[" + "x".repeat(3_000_000)]]));
  const [e] = await Z.zipEntries(f);
  assert.equal(await Z.zipStart(f, e, 20), "[" + "x".repeat(19));
  assert.equal((await Z.zipStart(f, e)).length, 65_536);
});
await t("no whole zip: nothing, and nothing thrown", async () => {
  const whole = zip(FILES);
  for (const [name, b] of [["half", whole.subarray(0, whole.length / 2)], ["empty", Buffer.alloc(0)], ["zeros", Buffer.alloc(70_000)], ["words", Buffer.from("no zip at all, only words")], ["end only", whole.subarray(whole.length - 22)]]) assert.equal(await Z.zipEntries(save("c.zip", b)), null, name);
  assert.equal(await Z.zipEntries(path.join(dir, "nowhere.zip")), null);
  // a list that breaks off in the middle says nothing about what stood in the rest of it
  const torn = Buffer.from(whole);
  const second = torn.indexOf("PK\x01\x02", torn.indexOf("PK\x01\x02") + 4);
  assert.ok(second > 0);
  torn.fill(0, second, torn.length - 22);
  assert.equal(await Z.zipEntries(save("torn.zip", torn)), null);
});
await t("a damaged file is an error, and nothing of it stays", async () => {
  fs.rmSync(path.join(dir, "out"), { recursive: true });
  for (const method of [0, 8]) {
    const text = JSON.stringify(Array.from({ length: 4_000 }, (_, i) => `${i}: ${Math.sin(i)}`));
    const b = zip([["a.json", text, method]]);
    b.fill(0, 2_000, 2_400);
    const f = save("d.zip", b);
    const [e] = await Z.zipEntries(f);
    await assert.rejects(Z.zipTake(f, e, out));
    assert.deepEqual(fs.readdirSync(path.join(dir, "out")), []);
  }
  const f = save("e.zip", zip([["a.json", "[]", 8]]));
  const [e] = await Z.zipEntries(f);
  await assert.rejects(Z.zipTake(f, { ...e, at: 3 }, out), /damaged/);
  await assert.rejects(Z.zipTake(f, { ...e, method: 99 }, out), /can't be read/);
  await assert.rejects(Z.zipTake(f, { ...e, size: 1 }, out), /longer|damaged/);
});
await t("a file under a password isn't offered; many names take no time", async () => {
  assert.deepEqual(await Z.zipEntries(save("f.zip", zip([["a.json", "[]"]], { flags: 0x801 }))), []);
  const f = save("g.zip", zip(Array.from({ length: 60_000 }, (_, i) => [`Takeout/Photos/Summer ${i}.jpg`, "x", 0])));
  const from = Date.now();
  assert.equal((await Z.zipEntries(f)).length, 60_000);
  assert.ok(Date.now() - from < 3_000);
});
fs.rmSync(dir, { recursive: true, force: true });
console.log(`${n} checks passed`);
