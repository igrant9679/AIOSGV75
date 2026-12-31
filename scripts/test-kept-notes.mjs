// Rule 319: what is typed in a note survives lost requests, lost answers, late ones, a page that ends in the middle and another machine.
// Run: node --experimental-strip-types scripts/test-kept-notes.mjs [seed] [runs]
// The real lib/keptNotes.ts (each made-up page has its own) against the real lib/noteSaves.ts (each made-up machine has its own).
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+(\?.*)?$/.test(s) ? `${s}.ts` : s, c) });
const lib = (name, q = "") => import(new URL(`../lib/${name}.ts${q}`, import.meta.url).href);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const real = setTimeout;
/** whose code is running: a page ({ dead, storage, session, seen, hidden }) or a machine ({ machine }) */
const who = new AsyncLocalStorage();

/** the browser's storage: the keys are its own properties, as in a browser; what a page that is gone writes doesn't count */
class Storage {
  getItem(k) {
    return Object.hasOwn(this, k) ? this[k] : null;
  }
  setItem(k, v) {
    if (!who.getStore()?.dead) this[k] = String(v);
  }
  removeItem(k) {
    if (!who.getStore()?.dead) delete this[k];
  }
}
Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => who.getStore().storage });
Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: () => who.getStore().session });
globalThis.document = {
  documentElement: { dataset: {} },
  get visibilityState() {
    return who.getStore()?.hidden ? "hidden" : "visible";
  },
  addEventListener: (k, f) => (who.getStore().seen[k] = f),
  removeEventListener: () => {},
};
globalThis.window = { addEventListener: (k, f) => (who.getStore().seen[k] = f) };
globalThis.fetch = async () => ({ status: 404, ok: false });
// 5 seconds and more until the next try: here some milliseconds
globalThis.setTimeout = (f, ms, ...a) => real(f, ms >= 5000 ? 6 + ms / 5000 : ms === 400 ? 3 : ms, ...a);

const { pageNet } = await lib("pageNet");
await who.run({ seen: {} }, pageNet);
const { mergeText } = await lib("noteMergeRules");
os.hostname = () => who.getStore()?.machine ?? "nobody";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-kept-"));
const home = process.cwd();
let count = 0;
/** a machine: its copy of the notes, one change at a time, and its record of the saves */
async function machine(name, files) {
  const dir = path.join(temp, `${name}${++count}`);
  fs.mkdirSync(dir);
  process.chdir(dir);
  delete globalThis.__mcNoteSaves;
  const saves = await lib("noteSaves", `?m=${count}`);
  process.chdir(home);
  let turn = Promise.resolve();
  const inTurn = (run) => {
    const mine = turn.then(() => who.run({ machine: name }, run));
    turn = mine.catch(() => {});
    return mine;
  };
  return {
    name,
    files,
    put: ({ key, mine, was, id, tried, from }) =>
      inTurn(async () => ({ now: await saves.saveOnce({ info: saves.saveInfo({ id, tried, from }), was, mine, read: async () => files[key] ?? "", merge: mergeText, write: async (next) => void (files[key] = next) }), on: saves.thisMachine() })),
    add: (key, line) => inTurn(async () => void (files[key] = `${files[key] ?? ""}${(files[key] ?? "").endsWith("\n") || !files[key] ? "" : "\n"}${line}\n`)),
  };
}
/** a page of the app; `net` decides what becomes of a request */
async function page(net, storage, session) {
  const me = { dead: false, hidden: false, storage, session, seen: {}, failed: [] };
  const run = (f) => who.run(me, f);
  await run(async () => {
    const { keptNotes, resumeNotes, unsavedNotes } = await lib("keptNotes", `?p=${++count}`);
    me.kept = keptNotes({
      name: "journal",
      called: (key) => key,
      empty: "",
      wait: 4,
      merge: mergeText,
      save: (send) => (me.dead ? new Promise(() => {}) : net(send, me)),
    });
    me.kept.watch({ failed: (why) => me.failed.push(why), merged: () => {} });
    me.resume = () => run(resumeNotes);
    me.unsaved = () => run(unsavedNotes);
  });
  me.do = run;
  me.hide = () => {
    me.hidden = true;
    run(() => me.seen.visibilitychange?.());
    me.hidden = false;
  };
  me.type = (f) => run(() => me.kept.change(f(me.kept.shown().value), me.kept.shown()));
  me.end = () => {
    me.hide();
    me.dead = true;
  };
  return me;
}
const NO = { why: "no answer" };
const until = async (what, f) => {
  for (let k = 0; k < 600; k++) if (f()) return;
  else await sleep(4);
  assert.fail(`never: ${what}`);
};

let n = 0;
const t = async (what, f) => {
  await f();
  console.log(`ok ${++n} ${what}`);
};

await t("a page that ends before its words are saved: the next one saves them, once", async () => {
  const [storage, session] = [new Storage(), new Storage()];
  const a = await machine("A", { d: "Morning.\n" });
  let mode = "down";
  const net = async (send) => {
    if (mode === "down") return NO;
    const r = await a.put(send);
    return mode === "cut" ? NO : r;
  };
  const p = await page(net, storage, session);
  p.do(() => p.kept.open("d", "Morning.\n", { on: "A" }));
  p.type((x) => `${x}lunch with Ann`);
  await sleep(20);
  assert.equal(p.unsaved(), 1);
  p.end();
  assert.equal(Object.keys(storage).length, 1);
  // the same tab, loaded again; the first save arrives, its answer doesn't
  mode = "cut";
  const q = await page(net, storage, session);
  q.resume();
  await until("arrived", () => a.files.d.includes("lunch"));
  q.do(() => q.kept.open("d", a.files.d, { on: "A" }));
  assert.equal(q.do(() => q.kept.shown().value), "Morning.\nlunch with Ann");
  q.type((x) => `${x} and Bob`);
  await a.add("d", "entry");
  mode = "ok";
  await until("saved", () => q.unsaved() === 0);
  assert.equal(a.files.d, "Morning.\nlunch with Ann and Bob\nentry\n");
  assert.deepEqual(Object.keys(storage).filter((k) => !storage[k].includes("taken")), [], "nothing is kept in the browser once it is saved");
});
await t("a page that was only asleep, and another tab sent its words meanwhile: they are there once", async () => {
  const storage = new Storage();
  const a = await machine("A", { d: "x\n" });
  let down = true;
  const net = async (send) => (down ? NO : a.put(send));
  const p = await page(net, storage, new Storage());
  p.do(() => p.kept.open("d", "x\n", { on: "A" }));
  p.type((x) => `${x}first words`);
  await sleep(15);
  const q = await page(async (send) => a.put(send), storage, new Storage());
  q.resume();
  await sleep(15);
  assert.equal(a.files.d, "x\n", "a page that may still be open is left its words");
  for (const k of Object.keys(storage)) storage[k] = JSON.stringify({ ...JSON.parse(storage[k]), at: Date.now() - 100_000 });
  q.resume();
  await until("sent by the other tab", () => a.files.d.includes("first words"));
  p.type((x) => `${x} and more`);
  down = false;
  await until("saved", () => p.unsaved() === 0);
  assert.equal(a.files.d, "x\nfirst words and more");
});
await t("a save that is overtaken by the next one and arrives after it does nothing any more", async () => {
  const a = await machine("A", { d: "x\n" });
  const held = [];
  let hold = true;
  const net = async (send) => {
    if (!hold) return a.put(send);
    held.push(send);
    return NO;
  };
  const p = await page(net, new Storage(), new Storage());
  p.do(() => p.kept.open("d", "x\n", { on: "A" }));
  p.type((x) => `${x}one`);
  await until("sent", () => held.length);
  hold = false;
  p.type(() => "x\ntwo");
  await until("saved", () => p.unsaved() === 0);
  await a.add("d", "entry");
  for (const s of held) await a.put(s);
  assert.equal(a.files.d, "x\ntwo\nentry\n");
});
await t("another machine answers, with an older copy of the note: nothing is taken for taken out", async () => {
  const a = await machine("A", { d: "one\n" });
  const b = await machine("B", { d: "one\n" });
  let to = a;
  const p = await page(async (send) => to.put(send), new Storage(), new Storage());
  p.do(() => p.kept.open("d", "one\n", { on: "A" }));
  p.type((x) => `${x}two\n`);
  await until("saved", () => p.unsaved() === 0);
  assert.equal(a.files.d, "one\ntwo\n");
  to = b;
  p.type((x) => `${x}three\n`);
  await until("saved", () => p.unsaved() === 0);
  assert.equal(b.files.d, "one\ntwo\nthree\n");
  to = a;
  p.type((x) => `${x}four\n`);
  await until("saved", () => p.unsaved() === 0);
  assert.equal(a.files.d, "one\ntwo\nthree\nfour\n");
});
await t("an answer that was asked for before the last save is no news", async () => {
  const a = await machine("A", { d: "one\n" });
  const p = await page(async (send) => a.put(send), new Storage(), new Storage());
  const asked = Date.now() - 1;
  p.do(() => p.kept.open("d", "one\n", { on: "A" }));
  p.type((x) => `${x}two\n`);
  await until("saved", () => p.unsaved() === 0);
  p.do(() => p.kept.open("d", "one\n", { asked, on: "A" }));
  assert.equal(p.do(() => p.kept.shown().value), "one\ntwo\n");
  p.do(() => p.kept.close());
  p.do(() => p.kept.open("d", "one\n", { asked, on: "A" }));
  assert.equal(p.do(() => p.kept.shown().value), "one\ntwo\n", "also when the note was closed since");
  p.do(() => p.kept.open("d", "one\n", { asked: Date.now() + 1, on: "A" }));
  assert.equal(p.do(() => p.kept.shown().value), "one\n", "taken out by somebody since: that is news");
});
await t("two dictated phrases before the page is drawn again", async () => {
  const a = await machine("A", { d: "Note:" });
  const p = await page(async (send) => a.put(send), new Storage(), new Storage());
  p.do(() => p.kept.open("d", "Note:", { on: "A" }));
  p.do(() => {
    p.kept.change((now) => `${now} first`);
    p.kept.change((now) => `${now} second`);
  });
  await until("saved", () => p.unsaved() === 0);
  assert.equal(a.files.d, "Note: first second");
});

/* ---- at random ---- */
const [seed, runs] = [Number(process.argv[2] ?? 1), Number(process.argv[3] ?? 150)];
async function day(s, moves) {
  const rnd = ((x) => () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff))(s * 7919 + 3);
  const pick = (k) => Math.floor(rnd() * k);
  const [a, b] = [await machine("A", { d: "start\n" }), await machine("B", { d: "start\n" })];
  let [to, calm] = [a, false];
  // words that don't begin like one another, or one line could be taken for another, typed on
  const word = () => `${Math.floor(rnd() * 1e9).toString(36)}${s}`;
  const log = [];
  const net = async (send, me) => {
    const at = to;
    if (process.env.DEBUG) log.push(`${send.id.slice(-4)} from ${me.tag} sent, tried ${send.tried.map((i) => i.slice(-4))}`);
    const say = (r) => log.push(`${send.id.slice(-4)} from ${me.tag} arrived${process.env.DEBUG ? ` tried ${send.tried.map((i) => i.slice(-4))} was ${JSON.stringify(send.was)} mine ${JSON.stringify(send.mine)} now ${JSON.stringify(r.now)}` : ""}`);
    if (calm) {
      const r = await at.put(send);
      say(r);
      return r;
    }
    const luck = rnd();
    await sleep(pick(6));
    if (luck < 0.2) return NO; // never got there
    if (luck < 0.3) {
      // gets there long after the page gave up
      real(() => void at.put(send), 8 + pick(25));
      return NO;
    }
    const r = await at.put(send);
    say(r);
    await sleep(pick(5));
    return luck < 0.55 ? NO : r;
  };
  const people = [];
  for (const tag of ["p", "q"]) people.push({ tag, storage: new Storage(), session: new Storage(), has: new Set(), gone: new Set() });
  const open = async (x) => {
    x.page = await page(net, x.storage, x.session);
    x.page.tag = x.tag;
    x.page.resume();
    x.page.do(() => x.page.kept.open("d", to.files.d, { on: to.name, asked: Date.now() }));
  };
  for (const x of people) await open(x);
  const entries = [];
  const edit = (x) =>
    x.page.type((text) => {
      const lines = text.split("\n");
      const own = lines.flatMap((l, i) => (l.startsWith(x.tag) ? [i] : []));
      const w = `${x.tag}${word()}`;
      const drop = (l) => l.split(" ").forEach((y) => (x.has.delete(y), x.gone.add(y)));
      const luck = rnd();
      if (own.length && luck < 0.45) lines[own[pick(own.length)]] += ` ${w}`;
      else if (own.length && luck < 0.55) {
        const i = own[pick(own.length)];
        drop(lines[i]);
        lines.splice(i, 1);
        log.push(`${x.tag} took out a line`);
        return lines.join("\n");
      } else if (own.length && luck < 0.65) {
        const i = own[pick(own.length)];
        drop(lines[i]);
        lines[i] = w;
      } else if (lines.length > 1 && luck < 0.8) lines.splice(1 + pick(lines.length - 1), 0, w);
      else if (text.endsWith("\n") || !text) lines[lines.length - 1] = w;
      else lines.push(w);
      x.has.add(w);
      log.push(`${x.tag} typed ${w}`);
      return lines.join("\n");
    });
  for (let k = 0; k < 40; k++) {
    const x = people[pick(rnd() < 0.7 ? 1 : 2)];
    const luck = rnd();
    if (luck < 0.62) edit(x);
    else if (luck < 0.72) {
      const e = `entry${word()}`;
      entries.push(e);
      await to.add("d", e);
    } else if (luck < 0.78) x.page.hide();
    else if (luck < 0.84) {
      x.page.do(() => x.page.kept.close());
      await sleep(pick(8));
      x.page.do(() => x.page.kept.open("d", to.files.d, { on: to.name, asked: Date.now() }));
    } else if (luck < 0.9) {
      log.push(`${x.tag} loads the page again`);
      x.page.end();
      await open(x);
    } else if (moves && luck < 0.95) {
      to = to === a ? b : a;
      log.push(`now ${to.name} answers`);
    }
    await sleep(pick(7));
  }
  calm = true;
  await sleep(45); // the late ones
  for (let k = 0; k < 2; k++)
    for (const x of people) {
      edit(x); // each brings what it has once more, to whichever machine answers now
      await until(`saved: ${JSON.stringify(log)}`, () => x.page.unsaved() === 0);
    }
  // two copies that aren't synced here: a page opened from the other one brings only what it knows, the rest stands in the first
  const text = moves ? `${a.files.d}\n${b.files.d}` : to.files.d;
  const words = text.split(/\s+/).filter(Boolean);
  const say = () => `seed ${s}\n${log.join("\n")}\n---\n${text}`;
  for (const x of people) {
    for (const w of x.has) assert.ok(words.includes(w), `${w} is gone; ${say()}`);
    if (moves) continue;
    for (const w of x.has) assert.equal(words.filter((y) => y === w).length, 1, `${w} once; ${say()}`);
    for (const w of x.gone) assert.ok(!words.includes(w), `${w} came back; ${say()}`);
  }
  if (!moves) for (const e of entries) assert.equal(words.filter((y) => y === e).length, 1, `${e} once; ${say()}`);
  for (const x of people) x.page.dead = true;
}
for (const moves of [false, true])
  await t(`${runs} random days on two devices${moves ? ", with a second machine that answers now and then: no word lost" : ": every word once, nothing back"}`, async () => {
    for (let s = seed; s < seed + runs; s += 25) await Promise.all(Array.from({ length: Math.min(25, seed + runs - s) }, (_, i) => day(s + i, moves)));
  });
fs.rmSync(temp, { recursive: true, force: true });
console.log(`${n} ok`);
process.exit(0);
