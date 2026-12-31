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
/** the moment it is for everybody */
let ahead = 0;
const clock = Date.now;
Date.now = () => clock() + ahead;
const DAY = 86_400_000;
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
  /** how much it holds, but for this one */
  used(but) {
    return Object.keys(this).reduce((n, k) => n + (k === but ? 0 : k.length + this[k].length), 0);
  }
  setItem(k, v) {
    if (this.used(k) + k.length + String(v).length > (who.getStore()?.room ?? Infinity)) throw new Error("QuotaExceededError");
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
globalThis.window = { addEventListener: (k, f) => ((who.getStore() ?? { seen: {} }).seen[k] = f) };
globalThis.fetch = async () => ({ status: 404, ok: false });
// 5 seconds and more until the next try: here some milliseconds
globalThis.setTimeout = (f, ms, ...a) => real(f, ms >= 5000 ? 6 + ms / 5000 : ms === 400 ? 3 : ms, ...a);

const { pageNet } = await lib("pageNet");
await who.run({ seen: {} }, pageNet);
const { mergeText, mergeTicks } = await lib("noteMergeRules");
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
    const { keptNotes, resumeNotes, unsavedNotes, unsentNotes } = await lib("keptNotes", `?p=${++count}`);
    me.kept = keptNotes({
      name: "journal",
      called: (key) => key,
      text: (note) => note,
      empty: "",
      wait: 4,
      merge: mergeText,
      save: (send) => (me.dead ? new Promise(() => {}) : net(send, me)),
    });
    me.kept.watch({ failed: (why) => me.failed.push(why), merged: () => {} });
    me.resume = () => run(resumeNotes);
    me.unsaved = () => run(unsavedNotes);
    me.unsent = () => run(unsentNotes);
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
  const asleep = () => {
    for (const k of Object.keys(storage)) storage[k] = JSON.stringify({ ...JSON.parse(storage[k]), at: Date.now() - 100_000 });
  };
  asleep();
  q.resume();
  await sleep(60);
  q.resume();
  await sleep(15);
  assert.equal(a.files.d, "x\n", "a computer that slept wakes both at once: the page they belong to has said since that it is there");
  asleep();
  q.resume(); // …and here it says nothing between two looks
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

await t("a browser that comes back after days with words that arrived then: they don't come back, also when nobody knows the text any more", async () => {
  for (const [what, merge, start, mine, later, then] of [
    ["finished on another device", mergeText, "Morning.\n", "Morning.\nLunch with Ann", "Morning.\nLunch with Ann and Bob at one\n"],
    ["taken out", mergeText, "- fact 1\n", "- fact 1\n- the code is 1234\n", "- fact 1\n"],
    ["a goal taken out", mergeTicks, [{ text: "one", done: false }], [{ text: "one", done: false }, { text: "call Ann", done: false }], [{ text: "one", done: false }]],
    // …and typed on after the save whose answer was missed: one line, as far as it got
    ["typed on", mergeText, "Morning.\n", "Morning.\nLunch", "Morning.\nLunch", "Morning.\nLunch with Ann"],
  ])
    for (const days of [0, 2, 5, 58]) {
      const dir = path.join(temp, `old${++count}`);
      fs.mkdirSync(dir);
      let note = start;
      const saver = async () => {
        process.chdir(dir);
        delete globalThis.__mcNoteSaves; // the server was started again
        const saves = await lib("noteSaves", `?m=${++count}`);
        process.chdir(home);
        return (send) => saves.saveOnce({ info: saves.saveInfo({ tried: [], ...send }), was: start, mine: send.mine, read: async () => note, merge, write: async (next) => void (note = next) });
      };
      const first = `${Date.now().toString(36)}aaaaaaaaaa`;
      await (await saver())({ id: first, mine });
      assert.deepEqual(note, mine);
      note = later;
      // every day somebody saves something, and what is older than three days is cleared away
      for (let d = 1; d <= days; d++) {
        ahead = d * DAY;
        for (const f of fs.readdirSync(path.join(dir, "data", "note-saves"))) fs.utimesSync(path.join(dir, "data", "note-saves", f), new Date(clock() - 1000 * (days - d)), new Date(f.startsWith(first) ? clock() : Date.now()));
        const keep = note;
        await (await saver())({ id: `${Date.now().toString(36)}bbbbbbbbbb${d}`, mine: keep });
        note = keep;
      }
      assert.equal(fs.existsSync(path.join(dir, "data", "note-saves", `${first}.txt`)), days <= 3, `${days} days`);
      await (await saver())(then ? { id: `${Date.now().toString(36)}cccccccccc`, tried: [first], mine: then } : { id: first, mine });
      assert.deepEqual(note, then ?? later, `${what}, after ${days} days`);
      ahead = 0;
    }
});
await t("a save that is refused for good isn't sent again and again: the words stay in the browser, to be taken or thrown away", async () => {
  const storage = new Storage();
  const sent = [];
  let answer = { why: "You may look, not change.", refused: true };
  const net = async (send) => (sent.push(send.mine), answer ?? { now: send.mine, on: "A" });
  const p = await page(net, storage, new Storage());
  p.do(() => p.kept.open("d", "x", { on: "A" }));
  p.type((x) => `${x} my words`);
  await until("refused", () => p.failed.length);
  assert.deepEqual(p.failed, ["You may look, not change."]);
  await sleep(60);
  assert.equal(sent.length, 1);
  assert.equal(p.unsaved(), 0, "the page may load a new version: the words are in the browser");
  assert.equal(p.do(() => p.kept.shown().state), "refused");
  assert.equal(p.unsent().length, 1, "also while it is open: with why, and what can be done");
  p.do(() => p.kept.close());
  await until("sent once more", () => sent.length === 2);
  await sleep(20);
  assert.deepEqual(p.unsent().map((u) => [u.what, u.why, u.text]), [["d", "You may look, not change.", "x my words"]]);
  // the page is loaded again: once more, and then it says so again
  p.end();
  const q = await page(net, storage, new Storage());
  for (const k of Object.keys(storage)) storage[k] = JSON.stringify({ ...JSON.parse(storage[k]), at: Date.now() - 100_000 });
  const before = sent.length;
  q.resume();
  await until("said again", () => q.unsent().length === 1);
  await sleep(60);
  assert.equal(sent.length, before + 1);
  q.do(() => q.unsent()[0].drop());
  assert.deepEqual([q.unsent(), Object.keys(storage).filter((k) => !storage[k].includes("taken"))], [[], []], "thrown away");
  // thrown away while it is open: what the note says without it
  q.do(() => q.kept.open("f", "z", { on: "A" }));
  q.type((x) => `${x} one`);
  await until("refused", () => q.do(() => q.kept.shown().state) === "refused");
  q.do(() => q.unsent()[0].drop());
  assert.deepEqual([q.do(() => q.kept.shown()), q.unsent()], [{ key: "f", value: "z", state: "idle" }, []]);
  // refused, and then it may: the next key takes it all with it
  q.do(() => q.kept.open("e", "y", { on: "A" }));
  q.type((x) => `${x} one`);
  await until("refused", () => q.do(() => q.kept.shown().state) === "refused");
  answer = null;
  q.type((x) => `${x} two`);
  await until("saved", () => q.do(() => q.kept.shown().state) === "saved");
  assert.equal(sent.at(-1), "y one two");
});
await t("refused, and another tab is open: they stay with the page they were typed on, as they stand there now; nobody else's page takes them", async () => {
  const storage = new Storage();
  const sent = [];
  const net = async (send) => (sent.push(send.mine), { why: "No.", refused: true });
  const p = await page(net, storage, new Storage());
  p.do(() => p.kept.open("d", "x", { on: "A" }));
  p.type((x) => `${x} my words`);
  await until("refused", () => p.unsent().length);
  const q = await page(net, storage, new Storage());
  for (let k = 0; k < 4; k++) {
    ahead += 60_000;
    await sleep(40); // it says again that it still has them
    q.resume();
  }
  await sleep(20);
  assert.deepEqual([sent.length, q.unsent().length, p.unsent().length], [1, 0, 1]);
  // what can be copied is what stands there now
  const [first] = p.unsent();
  p.type((x) => `${x} and more`);
  assert.deepEqual([p.unsent()[0].text, p.unsent()[0].id === first.id, first.text], ["x my words and more", true, "x my words"]);
  // somebody else wrote in the note meanwhile; thrown away, it says what they wrote
  p.do(() => p.kept.open("d", "x\nentry", { asked: Date.now() + 1, on: "A" }));
  assert.equal(p.do(() => p.kept.shown().value), "x my words and more");
  await until("refused again", () => p.unsent()[0]?.text === "x my words and more" && sent.length === 2);
  p.do(() => p.unsent()[0].drop());
  assert.equal(p.do(() => p.kept.shown().value), "x\nentry");
  // the page is gone, and somebody else signed in at this browser: not theirs to send
  p.type((x) => `${x} mine`);
  await until("refused", () => p.unsent().length);
  p.end();
  const [slot] = Object.keys(storage).filter((k) => storage[k].includes(" mine"));
  storage[slot] = JSON.stringify({ ...JSON.parse(storage[slot]), person: "ann" });
  ahead += 100_000;
  const before = sent.length;
  q.resume();
  await sleep(20);
  assert.deepEqual([sent.length, q.unsent().length, slot in storage], [before, 0, true]);
  ahead = 0;
});
await t("refused words that another page took over are gone from the first one as well, once they are thrown away there", async () => {
  const storage = new Storage();
  const sent = [];
  const net = async (send) => (sent.push(send.mine), { why: "No.", refused: true });
  const session = new Storage();
  const p = await page(net, storage, session);
  p.do(() => p.kept.open("d", "x", { on: "A" }));
  p.type((x) => `${x} my words`);
  await until("refused", () => p.unsent().length);
  // a page loaded in the same tab; the browser keeps the first one for Back
  const q = await page(net, storage, session);
  q.resume();
  await until("said there", () => q.unsent().length === 1);
  q.do(() => q.unsent()[0].drop());
  await until("gone here too", () => p.unsent().length === 0);
  const before = sent.length;
  await sleep(40);
  assert.deepEqual([p.do(() => p.kept.shown().value), sent.length, Object.values(storage).filter((v) => v.includes("my words"))], ["x", before, []]);
  // typed on here since: those words are this page's own
  p.type((x) => `${x} again`);
  await until("refused", () => p.unsent().length === 1);
  const [slot] = Object.keys(storage).filter((k) => storage[k].includes(" again"));
  p.type((x) => `${x} and more`);
  storage[slot] = JSON.stringify({ at: Date.now(), taken: "someoneelse1" });
  p.type((x) => `${x}, and more`);
  await sleep(40);
  assert.equal(p.unsent()[0]?.text, "x again and more, and more");
});
await t("no room left in the browser: words that aren't kept there keep the page from loading itself anew, and another page's aren't lost", async () => {
  const storage = new Storage();
  const net = async () => ({ why: "No.", refused: true });
  const p = await page(net, storage, new Storage());
  p.do(() => p.kept.open("d", "x", { on: "A" }));
  p.type((x) => `${x} first words`);
  await until("refused", () => p.unsent().length);
  assert.equal(p.unsaved(), 0);
  p.room = storage.used() + 5;
  p.type((x) => `${x} and later ones`);
  assert.equal(p.unsaved(), 1);
  p.end();
  for (const more of [0, 20, 60, 5000]) {
    const q = await page(net, storage, p.session);
    q.room = storage.used() + more;
    q.resume();
    await sleep(20);
    assert.equal(Object.values(storage).filter((v) => v.includes("first words")).length, 1, `there once, with room for ${more} more`);
    q.end();
  }
});
await t("the record of a save can't be read just now: that is no proof that it never arrived, so the page sends it again", async () => {
  const dir = path.join(temp, `held${++count}`);
  fs.mkdirSync(dir);
  let note = "Morning.\n";
  const start = async () => {
    process.chdir(dir);
    delete globalThis.__mcNoteSaves;
    const saves = await lib("noteSaves", `?m=${++count}`);
    return (id, tried, mine) => saves.saveOnce({ info: saves.saveInfo({ id, tried }), was: "Morning.\n", mine, read: async () => note, merge: mergeText, write: async (next) => void (note = next) });
  };
  try {
    const [one, two] = [`${Date.now().toString(36)}aaaaaaaaaa`, `${Date.now().toString(36)}bbbbbbbbbb`];
    await (await start())(one, [], "Morning.\nCall Ann\n"); // its answer is missed, and the server starts again
    const save = await start();
    const file = path.join(dir, "data", "note-saves", `${one}.txt`);
    fs.renameSync(file, `${file}.away`);
    fs.mkdirSync(file); // there, and not to be read
    await assert.rejects(save(two, [one], "Morning.\nCall Ann about the lease\n"), { status: 503 });
    assert.equal(note, "Morning.\nCall Ann\n", "nothing was changed");
    fs.rmdirSync(file);
    fs.renameSync(`${file}.away`, file);
    await save(two, [one], "Morning.\nCall Ann about the lease\n");
    assert.equal(note, "Morning.\nCall Ann about the lease\n");
    // the list of the old ones can't be read, however long: a new save isn't one of them
    fs.mkdirSync(path.join(dir, "data", "note-saves", "old.txt"));
    await (await start())(`${Date.now().toString(36)}cccccccccc`, [], "Morning.\nMilk\n");
    assert.match(note, /^Milk$/m);
    // the power went away under a record: it arrived, and the line that was typed on since is that same line
    [note] = ["Morning.\nCall Ann\n"];
    fs.writeFileSync(file, "\0\0\0\0");
    await (await start())(`${Date.now().toString(36)}dddddddddd`, [one], "Morning.\nCall Ann about the lease\nBuy milk\n");
    assert.equal(note, "Morning.\nCall Ann about the lease\nBuy milk\n");
  } finally {
    process.chdir(home);
  }
});
await t("words that never got through are given up 60 days after the first of them, however often they were tried", async () => {
  const storage = new Storage();
  let tries = 0;
  const net = async () => (tries++, NO);
  const p = await page(net, storage, new Storage());
  p.do(() => p.kept.open("d", "x", { on: "A" }));
  p.type((x) => `${x} my words`);
  await until("tried", () => tries);
  p.end();
  for (const [days, there] of [[30, 1], [59, 1], [61, 0]]) {
    ahead = days * DAY;
    const q = await page(net, storage, new Storage());
    q.resume();
    await sleep(10);
    assert.equal(q.unsent().length, there, `${days} days`);
    q.end();
  }
  ahead = 0;
});
await t("which note it was is said with its workspace, unless it is the one everybody begins with", async () => {
  await who.run({ storage: new Storage(), session: new Storage(), seen: {} }, async () => {
    globalThis.fetch = async () => Response.json({ error: "No." }, { status: 403 });
    const { goalNotes, journalNotes } = await lib("noteKinds", "?w=1");
    const { unsentNotes } = await lib("keptNotes");
    const said = [];
    for (const [kind, key, words] of [[goalNotes, "Default", [{ text: "a", done: false }]], [goalNotes, "Shop", [{ text: "b", done: false }]], [journalNotes, "2026-12-30 Default", "c"], [journalNotes, "2026-12-30 Shop", "d"]]) {
      kind.open(key, kind === goalNotes ? [] : "");
      kind.change(words);
      await until("refused", () => unsentNotes().length);
      said.push(unsentNotes()[0].what.replace(/of .*?(?= \(|$)/, "of that day"));
      unsentNotes()[0].drop();
    }
    assert.deepEqual(said, ["Goals", "Goals (Shop)", "the journal of that day", "the journal of that day (Shop)"]);
  });
});
await t("a machine that isn't updated yet is asked with PATCH: it says 405, and nothing is written over the note", async () => {
  const asked = [];
  let old = true;
  await who.run({ storage: new Storage(), session: new Storage(), seen: {} }, async () => {
    globalThis.fetch = async (url, init) => {
      asked.push([url, init.method, JSON.parse(init.body)]);
      return old ? new Response(null, { status: 405 }) : Response.json({ content: "the note", tasks: [], on: "A" });
    };
    const { memoryNotes, journalNotes, goalNotes } = await lib("noteKinds");
    const failed = [];
    for (const k of [memoryNotes, journalNotes, goalNotes]) k.watch({ failed: (why) => failed.push(why), merged: () => {} });
    memoryNotes.open("memory", "- fact\n");
    memoryNotes.change("- fact\n- mine\n");
    journalNotes.open("2026-12-30 personal", "");
    journalNotes.change("a line");
    goalNotes.open("personal", []);
    goalNotes.change([{ text: "one", done: false }]);
    await until("asked", () => failed.length === 3);
    assert.deepEqual([...new Set(asked.map((a) => a[1]))], ["PATCH"]);
    assert.match(failed[0], /older version/);
    old = false;
    await until("saved", () => [memoryNotes, journalNotes, goalNotes].every((k) => k.shown().state === "saved"));
    assert.equal(memoryNotes.shown().value, "the note");
  });
  for (const f of ["vault/goals", "vault/journal", "memory"]) assert.match(fs.readFileSync(new URL(`../app/api/${f}/route.ts`, import.meta.url), "utf8"), /export const PATCH = PUT;/);
});

/* ---- at random ---- */
const [seed, runs] = [Number(process.argv[2] ?? 1), Number(process.argv[3] ?? 150)];
async function day(s, moves) {
  const rnd = ((x) => () => ((x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff))(s * 7919 + 3);
  const pick = (k) => Math.floor(rnd() * k);
  const [a, b] = [await machine("A", { d: "start\n" }), await machine("B", { d: "start\n" })];
  let [to, calm] = [a, false];
  // words that don't begin like one another, or one line could be taken for another, typed on
  let made = 0;
  const word = () => `${Math.floor(rnd() * 1e9).toString(36)}x${++made}x${s}`;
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
