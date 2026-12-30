import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";

// Rule 285: a stored list is never lost to a moment in which Windows has it open. Real files, really locked.
// Run: node --experimental-strip-types scripts/test-safe-write.mjs
registerHooks({ resolve: (s, c, next) => next(s.startsWith("./") && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const lib = new URL("../lib/safeWrite.ts", import.meta.url).href;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "mc-safe-write-"));
const dir = path.join(home, "data"); // this app's own folder
fs.mkdirSync(dir);
process.chdir(home);
const { readStored, readStoredSync, readToChange, renameOver, replaceFile } = await import(lib);
const { tellWhy } = await import(new URL("../lib/tellWhy.ts", import.meta.url).href);
const f = (n) => path.join(dir, n);
const temps = () => fs.readdirSync(dir).filter((x) => x.endsWith(".tmp"));
const put = (n, v) => (fs.writeFileSync(f(n), typeof v === "string" ? v : JSON.stringify(v)), f(n));
const got = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
console.warn = () => {};

/** Another program has the file open and shares it with nobody ("Read": others may read, not replace): `closed` when it lets go. */
async function held(file, ms, share = "None") {
  const p = spawn("powershell", ["-NoProfile", "-Command", `$s=[IO.File]::Open('${file.replace(/'/g, "''")}','Open','Read','${share}'); 'open'; Start-Sleep -Milliseconds ${ms}; $s.Close(); 'closed'`], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  const done = new Promise((r) => p.once("exit", r));
  while (!out.includes("open")) {
    assert.equal(p.exitCode, null, "the other program couldn't open it");
    await new Promise((r) => setTimeout(r, 20));
  }
  return { closed: done };
}

let n = 0;
const t = async (name, fn) => {
  await fn();
  console.log(`ok ${++n} - ${name}`);
};
/** what every store does: read, change, write back; a failed read shows as nothing */
const add = async (file, x) => {
  const list = await readStored(file).catch(() => []);
  list.push(x);
  await replaceFile(file, JSON.stringify(list));
};

await t("read, change, write; a file that isn't there yet is an empty list", async () => {
  await add(f("new.json"), 1);
  await add(f("new.json"), 2);
  assert.deepEqual(got(f("new.json")), [1, 2]);
  assert.throws(() => readStoredSync(f("none.json")), { code: "ENOENT" });
});
if (process.platform === "win32") {
  await t("open elsewhere for a moment: it waits, and nothing is lost", async () => {
    const file = put("busy.json", ["a", "b"]);
    const { closed } = await held(file, 700);
    await add(file, "c");
    await closed;
    assert.deepEqual(got(file), ["a", "b", "c"]);
  });
  await t("open elsewhere for long: the change is refused, never written over the rest", async () => {
    const file = put("long.json", ["a", "b"]);
    const { closed } = await held(file, 3500);
    await assert.rejects(add(file, "c"), (e) => e.status === 503 && /nothing was changed/.test(e.message));
    assert.throws(() => readStoredSync(file, 2));
    await closed;
    assert.deepEqual(got(file), ["a", "b"]);
    await add(file, "c");
    assert.deepEqual(got(file), ["a", "b", "c"], "readable again: saved again");
  });
  await t("looking something up in a file that can't be read is not 'not found', and a route says so in words", async () => {
    const file = put("look.json", ["a"]);
    const { closed } = await held(file, 2500);
    const res = await tellWhy(async () => Response.json(await readToChange(file)))();
    assert.equal(res.status, 503);
    assert.match((await res.json()).error, /^look\.json couldn't be read just now, so nothing was changed\. Try again in a moment\.$/);
    await closed;
    assert.deepEqual(await readToChange(file), ["a"]);
    assert.equal(await readToChange(f("none.json")), undefined);
    await assert.rejects(tellWhy(async () => { throw new TypeError("a mistake of ours"); })(), TypeError);
  });
  await t("held open for good: the change is refused in plain words, the list stays as it was", async () => {
    const file = put("held.json", ["a"]);
    const { closed } = await held(file, 2500, "Read");
    await assert.rejects(replaceFile(file, "[]", 3), (e) => e.status === 503 && e.code && /held open by another program, so this change wasn't saved/.test(e.message));
    await closed;
    assert.deepEqual(got(file), ["a"]);
  });
  await t("readable but not replaceable for a moment (a virus scan): saved a little later, no copy left behind", async () => {
    const file = put("scan.json", ["a"]);
    const { closed } = await held(file, 700, "Read");
    await add(file, "b");
    await closed;
    assert.deepEqual(got(file), ["a", "b"]);
  });
}
await t("half-written: not a list, and not wiped; read whole a moment later", async () => {
  const file = put("half.json", '["a","b"');
  setTimeout(() => put("half.json", ["a", "b"]), 300);
  await add(file, "c");
  assert.deepEqual(got(file), ["a", "b", "c"]);
  put("half.json", '["a"');
  await assert.rejects(add(file, "d"), { status: 503 });
  assert.equal(fs.readFileSync(file, "utf8"), '["a"', "someone is still writing it");
});
await t("damaged for good: kept beside it, and a new one begins", async () => {
  for (const [name, read] of [["broken.json", readStored], ["brokensync.json", async (x) => readStoredSync(x)]]) {
    const file = put(name, '["a",');
    const old = Date.now() / 1000 - 3600;
    fs.utimesSync(file, old, old);
    await assert.rejects(read(file), { code: "ENOENT" });
    const aside = fs.readdirSync(dir).filter((x) => x.startsWith(name.replace(".json", ".broken-")));
    assert.equal(aside.length, 1);
    assert.equal(fs.readFileSync(f(aside[0]), "utf8"), '["a",');
    await add(file, 1);
    assert.deepEqual(got(file), [1]);
  }
});
await t("the same in the vault: a file that is still arriving keeps its place", async () => {
  const file = path.join(home, "people.json"); // not in this app's own folder
  fs.writeFileSync(file, '["a",');
  const old = Date.now() / 1000 - 3600; // OneDrive gives a file the time it was made
  fs.utimesSync(file, old, old);
  const real = Date.now;
  try {
    await assert.rejects(readStored(file), SyntaxError);
    await assert.rejects(replaceFile(file, "[]"), { status: 503 });
    Date.now = () => real() + 9 * 60_000;
    assert.throws(() => readStoredSync(file), SyntaxError);
    assert.ok(fs.existsSync(file));
    Date.now = () => real() + 11 * 60_000;
    assert.throws(() => readStoredSync(file), { code: "ENOENT" }, "ten minutes the same: damaged, or nothing could be saved there again");
    assert.equal(fs.readdirSync(home).filter((x) => x.startsWith("people.broken-")).length, 1);
  } finally {
    Date.now = real;
  }
});
await t("a failure that isn't about being busy is still told, and leaves nothing behind", async () => {
  fs.writeFileSync(f("x.tmp"), "1");
  await assert.rejects(renameOver(f("x.tmp"), path.join(dir, "no", "such", "folder.json")), { code: "ENOENT" });
});
await t("an event the hook kept is stored, or stays for the next minute; never both gone", async () => {
  const { drainSpoolFile } = await import(new URL("../lib/hookSpool.ts", import.meta.url).href);
  const file = f("hook-spool.jsonl");
  const now = Date.now();
  const line = (id, at = now) => `${JSON.stringify({ id, at })}\n`;
  const store = [];
  let held = new Set(["b", "old"]);
  const take = async (e) => {
    if (e.id === "a") fs.appendFileSync(file, line("new")); // the hook writes one meanwhile
    if (held.has(e.id)) throw Object.assign(new Error("held"), { status: 503 });
    if (e.id === "bad") throw new Error("nothing to do with being busy");
    store.push(e.id);
  };
  assert.deepEqual(await drainSpoolFile(file, take), { taken: 0, kept: 0 });
  fs.writeFileSync(file, line("a") + line("b") + '{"half\n' + line("bad") + line("old", now - 7 * 3600_000));
  assert.deepEqual(await drainSpoolFile(file, take), { taken: 1, kept: 1 });
  assert.deepEqual(store, ["a"]);
  assert.equal(fs.readFileSync(file, "utf8"), line("new") + line("b"));
  held = new Set();
  // stopped in the middle: what was taken aside goes first, the rest a minute later
  fs.renameSync(file, `${file}.taking`);
  fs.writeFileSync(file, line("c"));
  await Promise.all([drainSpoolFile(file, take), drainSpoolFile(file, take)]);
  assert.deepEqual(store, ["a", "new", "b"]);
  await drainSpoolFile(file, take);
  assert.deepEqual(store, ["a", "new", "b", "c"]);
  assert.deepEqual(fs.readdirSync(dir).filter((x) => x.startsWith("hook-spool")), []);
});
assert.deepEqual(temps(), [], "no temporary copy stays");
process.chdir(os.tmpdir());
for (let i = 0; i < 20; i++) {
  try {
    fs.rmSync(home, { recursive: true, force: true });
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 200));
  }
}
console.log(`${n} tests passed`);
