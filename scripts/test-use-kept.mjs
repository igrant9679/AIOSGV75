// Rule 319: a note that saves itself while it is being written. Run: node --experimental-strip-types scripts/test-use-kept.mjs
// The real components/ui/useKept.ts, lib/keptNotes.ts and lib/noteSaves.ts, on a stand-in for React that draws a moment later, as a
// browser does after an answer came.
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";

const react = `
let slots = [], i = 0, due = false;
export const H = { hook: null, out: null, delay: 0 };
const same = (a, b) => a && b && a.length === b.length && a.every((x, k) => Object.is(x, b[k]));
const later = () => { if (due) return; due = true; setTimeout(() => { due = false; draw(); }, H.delay); };
export const draw = () => { i = 0; H.out = H.hook(); for (const s of slots) if (s.fx && s.now) { s.now = false; s.fx(); } return H.out; };
export const start = (hook, delay = 0) => { slots = []; due = false; H.hook = hook; H.delay = delay; return draw(); };
const slot = (make) => { const k = i++; return (slots[k] ??= make()); };
export const useState = (v) => { const s = slot(() => ({ v })); s.set ??= (n) => { if (!Object.is(n, s.v)) { s.v = n; later(); } }; return [s.v, s.set]; };
export const useRef = (v) => slot(() => ({ ref: { current: v } })).ref;
export const useCallback = (f, d) => { const s = slot(() => ({})); if (!same(s.d, d)) { s.f = f; s.d = d; } return s.f; };
export const useLayoutEffect = (f, d) => { const s = slot(() => ({})); if (!d || !same(s.d, d)) { s.fx = f; s.d = d; s.now = true; } };
export const useEffect = useLayoutEffect;
export const useSyncExternalStore = (sub, get) => { const s = slot(() => ({})); s.off ??= sub(later); return get(); };
`;
const REACT = `data:text/javascript,${encodeURIComponent(react)}`;
registerHooks({
  resolve: (s, c, next) => {
    if (s === "react") return { url: REACT, shortCircuit: true };
    if (s.startsWith("@/")) s = new URL(`../${s.slice(2)}`, import.meta.url).href;
    return next((/^\.\.?\//.test(s) || s.startsWith("file:")) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c);
  },
});
const seen = {};
globalThis.document = { visibilityState: "visible", addEventListener: (k, f) => (seen[k] = f), removeEventListener: () => {} };
const { H, start } = await import(REACT);
const { useKept } = await import("../components/ui/useKept.ts");
const { keptNotes, unsentNotes } = await import("../lib/keptNotes.ts");
const { mergeText, mergeTicks } = await import("../lib/noteMergeRules.ts");
const home = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-kept-"));
process.chdir(temp);
const { saveInfo, saveOnce, thisMachine } = await import("../lib/noteSaves.ts");
process.chdir(home);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f) => {
  for (let k = 0; k < 400; k++) if (f()) return; else await sleep(5);
  assert.fail(`never: ${what}`);
};
const real = setTimeout;
// a try again comes after 5 seconds and more: here after 60 ms
globalThis.setTimeout = (f, ms, ...a) => real(f, ms >= 5000 ? 60 : ms, ...a);

let n = 0;
const t = async (what, f) => {
  await f();
  console.log(`ok ${++n} ${what}`);
};
/** a page with one kind of note; `files` is the vault */
const page = (files, { merge = mergeText, delay = 0, empty = "" } = {}) => {
  const p = { mode: "ok", failed: [], puts: [], slow: 0 };
  let turn = Promise.resolve();
  const kept = keptNotes({
    name: "test",
    called: (key) => `note ${key}`, text: (note) => String(note),
    empty,
    wait: 30,
    merge,
    save: async ({ key, mine, was, id, tried, from }) => {
      const mode = p.mode;
      p.puts.push(key);
      if (p.slow) await sleep(p.slow);
      if (mode === "down") return { why: "Daedalus isn't answering just now." };
      const mineTurn = turn.then(() => saveOnce({ info: saveInfo({ id, tried, from }), was, mine, read: async () => files[key], merge, write: async (next) => void (files[key] = next) }));
      turn = mineTurn.catch(() => {});
      const now = await mineTurn;
      return mode === "cut" ? { why: "Daedalus isn't answering just now." } : { now, on: thisMachine() };
    },
  });
  start(() => useKept(kept, { failed: (why) => p.failed.push(why) }), delay);
  p.kept = kept;
  return p;
};
const type = (words) => H.out.change(H.out.value + words);
const saved = () => until("saved", () => H.out.state === "saved");

await t("a pause, an entry from somebody else, typing on", async () => {
  const files = { a: "Morning.\n" };
  page(files);
  H.out.open("a", files.a);
  await sleep(5);
  type("The papers by Friday and ");
  await saved();
  files.a += "\n\nentry\n";
  type("a copy.");
  await until("both", () => files.a.includes("a copy."));
  await saved();
  assert.equal(files.a, "Morning.\nThe papers by Friday and a copy.\n\nentry\n");
  assert.equal(H.out.value, files.a);
});
await t("a key pressed after the answer came and before it is drawn: others' words stay", async () => {
  const files = { a: "Morning.\n" };
  page(files, { delay: 25 });
  H.out.open("a", files.a);
  await sleep(60);
  files.a = "Morning.\n\nentry\n";
  H.out.change("Morning.\nLunch");
  await until("saved with the entry", () => files.a.includes("Lunch"));
  await sleep(3);
  assert.ok(!H.out.value.includes("entry"), "not drawn yet");
  H.out.change("Morning.\nLunch w");
  H.out.change("Morning.\nLunch wi");
  await until("saved again", () => files.a.includes("Lunch wi"));
  assert.equal(files.a, "Morning.\nLunch wi\n\nentry\n");
  await sleep(60);
  assert.equal(H.out.value, files.a);
});
await t("…and a goal ticked at that moment", async () => {
  const [one, two] = [{ text: "one", done: false }, { text: "two", done: false }];
  const files = { a: [one] };
  page(files, { merge: mergeTicks, delay: 25, empty: [] });
  H.out.open("a", files.a);
  await sleep(60);
  const drawn = H.out.value;
  files.a = [one, two];
  H.out.change([...drawn, { text: "mine", done: false }]);
  await until("saved", () => files.a.length === 3);
  await sleep(3);
  H.out.change([{ text: "one", done: true }, { text: "mine", done: false }]);
  await until("ticked", () => files.a[0].done);
  assert.deepEqual(files.a.map((x) => x.text), ["one", "two", "mine"]);
});
await t("a save that arrived without an answer: nothing is there twice, also when more is typed", async () => {
  const files = { a: "A\nB" };
  const p = page(files);
  H.out.open("a", files.a);
  await sleep(5);
  p.mode = "cut";
  H.out.change("A one\nB");
  await until("cut", () => H.out.state === "error");
  files.a += "\nentry";
  p.mode = "down";
  H.out.change("A two\nB");
  await until("down", () => p.puts.length >= 2 && H.out.state === "error");
  p.mode = "ok";
  H.out.change("A three\nB");
  await saved();
  assert.equal(files.a, "A three\nB\nentry");
  assert.equal(p.failed.length, 1, "said once");
});
await t("a save that failed is tried again by itself", async () => {
  const files = { a: "A" };
  const p = page(files);
  H.out.open("a", files.a);
  await sleep(5);
  p.mode = "down";
  type(" b");
  await until("down", () => H.out.state === "error");
  p.mode = "ok";
  await saved();
  assert.equal(files.a, "A b");
});
await t("another note opened after a failed save: the words are saved all the same, and are there when it is opened again", async () => {
  const files = { a: "A", b: "B" };
  const p = page(files);
  H.out.open("a", files.a);
  await sleep(5);
  p.mode = "down";
  type(" that matters");
  await until("down", () => H.out.state === "error");
  H.out.open("b", files.b);
  await sleep(5);
  assert.equal(H.out.value, "B");
  await until("said", () => unsentNotes().map((u) => u.what).join() === "note a");
  H.out.open("a", "A\nentry");
  await sleep(5);
  assert.equal(H.out.value, "A that matters", "opened again before it was saved: what was typed here");
  assert.deepEqual(unsentNotes(), [], "it is on the page again, which says so itself");
  H.out.close();
  files.a = "A\nentry";
  p.mode = "ok";
  await until("saved", () => files.a.includes("that matters"));
  assert.equal(files.a, "A that matters\nentry");
  assert.equal(files.b, "B");
  assert.equal(H.out.value, "");
  await until("settled", () => !unsentNotes().length);
});
await t("a key meant for the note that was open before doesn't get into this one", async () => {
  const files = { a: "A", b: "B" };
  page(files, { delay: 25 });
  H.out.open("a", files.a);
  await sleep(60);
  H.out.open("b", files.b);
  H.out.change("Ax");
  await sleep(120);
  assert.deepEqual(files, { a: "A", b: "B" });
  assert.equal(H.out.value, "B");
  // two notes that say the same: nothing new is drawn, and it can be written in
  H.out.open("c", "B");
  files.c = "B";
  await sleep(40);
  type(" c");
  await until("c", () => files.c === "B c");
});
await t("the phone is put away: the last words go at once", async () => {
  const files = { a: "A" };
  const p = page(files);
  H.out.open("a", files.a);
  await sleep(5);
  type(" b");
  assert.equal(p.puts.length, 0);
  document.visibilityState = "hidden";
  seen.visibilitychange();
  document.visibilityState = "visible";
  assert.equal(p.puts.length, 1);
  await saved();
  assert.equal(files.a, "A b");
});
await t("typed on while a slow save runs, with somebody else in the note", async () => {
  const files = { a: "A\n" };
  const p = page(files, { delay: 3 });
  p.slow = 40;
  H.out.open("a", files.a);
  await sleep(10);
  let words = "";
  for (const c of "one two three four five six seven eight nine ten") {
    // the letter goes where the caret is: behind the last one, whatever has come in below
    await until("drawn", () => H.out.value.includes(words));
    const at = words ? H.out.value.indexOf(words) + words.length : H.out.value.length;
    H.out.change(H.out.value.slice(0, at) + c + H.out.value.slice(at));
    words += c;
    if (c === " ") files.a = `${files.a.replace(/\n?$/, "\n")}entry ${words.length}\n`;
    await sleep(c === " " ? 45 : 6);
  }
  await until("all", () => files.a.includes(words));
  await saved();
  const lines = files.a.split("\n");
  assert.equal(lines.filter((l) => l.startsWith("one")).length, 1, files.a);
  for (let k = 0; k < words.length; k++) if (words[k] === " ") assert.equal(lines.filter((l) => l === `entry ${k + 1}`).length, 1, files.a);
});
fs.rmSync(temp, { recursive: true, force: true });
console.log(`${n} ok`);
process.exit(0);
