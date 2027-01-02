/**
 * Rule 382: the owner's Inbox and Hub say what waits on them in the other networks they manage: how many things, how many hold
 * something up, of which kinds. Asked by the home master, kept in the vault, never a title or a name.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-netwaits-"));
const stub = (js) => `data:text/javascript,${encodeURIComponent(js)}`;
const STUBS = {
  "./vault": stub("export const vaultInfo = () => ({ base: globalThis.__vault });"),
  "./environments": stub("export const readEnvConfig = () => ({ envs: globalThis.__envs });"),
  "./modules": stub("export const moduleOn = () => !globalThis.__off;"),
  "./webFront": stub("export const readFront = async () => ({ url: globalThis.__front }); export const envFetch = async (id, p) => { globalThis.__asked.push([id, p]); const a = globalThis.__answers[id]; if (!a) throw new Error('not connected'); return a; };"),
  "./boardCache": stub("export const currentBoard = async () => ({ board: globalThis.__board, old: false });"),
  "./board": stub("export const boardFor = (b, role) => ({ ...b, items: role === 'owner' ? b.items : b.items.filter((i) => !i.private) });"),
  "./boardCacheRules": stub("export const INBOX_SHOW_MS = 1;"),
};
registerHooks({ resolve: (s, c, next) => (STUBS[s] ? { url: STUBS[s], shortCircuit: true } : next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)) });
const load = (f) => import(pathToFileURL(path.join(root, f)).href);
const { ASK_MS, MAX_AGE_MS, REWRITE_MS, ageSay, changed, cleanWaits, kindsSay, waitsOf, waitsSay } = await load("lib/netWaitsRules.ts");
const { netWaitsTick, waitsElsewhere, waitsHere } = await load("lib/netWaits.ts");
const now = Date.now(), MIN = 60_000;

// ─── what a network says about itself ───
const items = [
  { id: "sess:1", state: "waiting", kindLabel: "Needs your answer", title: "Which bell for the barn?", machine: "Office PC", holds: true },
  { id: "sess:2", state: "waiting", kindLabel: "Needs your answer", title: "And the hens?" },
  { id: "agent:update", state: "waiting", kindLabel: "Update", title: "The roof is ready" },
  { id: "agent:mail", state: "waiting", kindLabel: "Email agent", title: "Nina Otten wrote", private: true },
  { id: "fleet:signin:OFFICE:5", state: "waiting", kindLabel: "Sign in again", title: "Claude on Office PC" },
  { id: "fleet:codex:OFFICE:5", state: "waiting", kindLabel: "Sign in again", title: "Codex on Office PC" },
  { id: "run:1", state: "running", kindLabel: "Project run", title: "The cart" },
  { id: "snoozed:1", state: "snoozed", kindLabel: "Bill due", title: "Oakline" },
];
const w = waitsOf(items, now);
assert.deepEqual(w, { at: now, waiting: 4, holds: 1, kinds: [{ label: "Needs your answer", n: 2, holds: 1 }, { label: "Email agent", n: 1, holds: 0 }, { label: "Update", n: 1, holds: 0 }] }, "not what runs or is put off, and not a sign-in, which has its card in the home Inbox");
assert.ok(!/bell|hens|roof|Nina|Office|Oakline/.test(JSON.stringify(w)), "no title, no name, no machine");
globalThis.__board = { at: now, items };
assert.equal((await waitsHere("owner")).waiting, 4);
assert.equal((await waitsHere("member")).waiting, 3, "someone who isn't the owner hears nothing of what only the owner sees");

// ─── in words ───
const say = (waiting, holds) => waitsSay({ waiting, holds });
assert.deepEqual([say(4, 1), say(4, 2), say(4, 0), say(1, 0), say(1, 1), say(3, 3)], ["4 waiting, 1 holds something up", "4 waiting, 2 hold something up", "4 waiting", "1 waiting", "1 waiting, and it holds something up", "3 waiting, and each holds something up"]);
assert.equal(kindsSay(w.kinds), "Needs your answer ×2 · Email agent · Update");
const many = (n) => Array.from({ length: n }, (_, k) => ({ label: `Kind ${k}`, n: 1, holds: 0 }));
assert.equal(kindsSay(many(5)), "Kind 0 · Kind 1 · Kind 2 · Kind 3 · Kind 4", "never “1 other kind” where the kind itself fits");
assert.equal(kindsSay(many(6)), "Kind 0 · Kind 1 · Kind 2 · Kind 3 · 2 other kinds");
assert.deepEqual([ageSay(now - 19 * MIN, now), ageSay(now - 25 * MIN, now)], ["", "as of 25 minutes ago"]);

// ─── what comes over the line is numbers and short words, whatever was sent ───
assert.equal(cleanWaits({ error: "no such page" }, now), null, "an older version has no such answer");
assert.equal(cleanWaits(null, now), null);
assert.deepEqual(cleanWaits({ at: now + 9 * 3600e3, waiting: 2.7, holds: 9, title: "The roof", kinds: [{ label: " Needs\n your  answer ", n: 2, holds: 5, title: "x" }, { label: "", n: 3 }, { n: 3 }, null, "x"] }, now), { at: now, waiting: 2, holds: 2, kinds: [{ label: "Needs your answer", n: 2, holds: 2 }] });
assert.equal(cleanWaits({ waiting: 1, kinds: [{ label: "x".repeat(500), n: 1 }] }, now).kinds[0].label.length, 60);
assert.equal(changed(w, { ...w, at: now + MIN }), false, "the same again isn't written again: the vault is synced");
assert.equal(changed(w, { ...w, at: now + REWRITE_MS }), true, "but its age has to be known");
assert.equal(changed(w, { ...w, at: now + MIN, holds: 2 }), true);
assert.ok(REWRITE_MS + ASK_MS < 20 * MIN && MAX_AGE_MS > 2 * REWRITE_MS, "a network that answers never looks old");

// ─── the home master asks, every machine reads ───
Object.assign(globalThis, { __vault: path.join(tmp, "vault"), __front: "https://front.example/", __asked: [], __envs: [{ id: "barn", name: "Barn" }, { id: "mill", name: "Mill" }, { id: "old", name: "Old" }, { id: "off", name: "Off" }], __answers: { barn: { status: 200, json: { ...w, holds: 0, at: now - 3 * 3600e3, secret: "The roof" } }, mill: { status: 200, json: w }, old: { status: 404, json: { error: "no such page" } } } });
const waits = path.join(globalThis.__vault, "Cluster", "environments", "waits");
await netWaitsTick(false, now);
assert.deepEqual(globalThis.__asked, [], "only the master asks");
await netWaitsTick(true, now);
assert.deepEqual(globalThis.__asked.map((a) => a[0]), ["barn", "mill", "old", "off"], "one that doesn't answer doesn't keep the others");
assert.ok(globalThis.__asked.every((a) => a[1] === "/api/environment/waiting"));
await netWaitsTick(true, now + MIN);
assert.equal(globalThis.__asked.length, 4, "every three minutes");
assert.deepEqual(fs.readdirSync(waits).sort(), ["barn.json", "mill.json"], "an older version leaves nothing");
assert.ok(!/roof|secret/.test(fs.readFileSync(path.join(waits, "barn.json"), "utf8")));
const all = await waitsElsewhere();
assert.deepEqual(all.map((n) => [n.name, n.waiting, n.holds]), [["Mill", 4, 1], ["Barn", 4, 0]], "what holds something up first; its own clock, three hours behind, doesn't matter");
assert.equal(all[0].href, "https://front.example/_front/env/mill?to=%2Finbox", "opens that network's Inbox");
globalThis.__front = undefined;
assert.equal("href" in (await waitsElsewhere())[0], false);
assert.deepEqual(await waitsElsewhere(Date.now() + MAX_AGE_MS + MIN), [], "too old to be claimed");
// settled there: it leaves the list
globalThis.__answers.mill = { status: 200, json: { at: now, waiting: 0, holds: 0, kinds: [] } };
await netWaitsTick(true, now + ASK_MS);
assert.deepEqual((await waitsElsewhere()).map((n) => n.name), ["Barn"]);
// no longer managed: its file says nothing any more
globalThis.__envs = [];
assert.deepEqual(await waitsElsewhere(), [], "a managed network has none of its own");
await netWaitsTick(true, now + 9 * ASK_MS);
assert.equal(globalThis.__asked.length, 8, "and asks nobody");
globalThis.__envs = [{ id: "barn", name: "Barn" }];
globalThis.__off = true;
assert.deepEqual(await waitsElsewhere(), [], "Networks switched off in this network");

// ─── the brief's first line and the morning message ───
const { briefFrom, briefNote } = await load("lib/inboxRules.ts");
const { morningMessage } = await load("lib/morningRules.ts");
const nets = [{ name: "Barn", waiting: 4, holds: 1 }, { name: "Mill", waiting: 1, holds: 0 }];
assert.equal(briefFrom({ items: [], elsewhere: nets }, now).line, "Nothing is waiting on you here · 4 wait in Barn, 1 holds something up · 1 waits in Mill.");
assert.equal(briefNote(briefFrom({ items: [items[0]], elsewhere: [nets[0]] }, now), ["Neon ends on Tuesday."]).body, "1 waiting on you · 4 wait in Barn, 1 holds something up · Neon ends on Tuesday.", "with a written brief as well");
assert.equal(briefNote(briefFrom({ items: [], elsewhere: nets }, now)).body, "Nothing is waiting on you here.\n4 wait in Barn, 1 holds something up.\n1 waits in Mill.", "rule 383: a line each on a phone");
assert.equal("elsewhere" in briefFrom({ items: [] }, now), false);
assert.equal(briefFrom({ items: [], elsewhere: [] }, now).line, "Nothing is waiting on you.");
const facts = { now, since: now - 24 * 3600e3, waiting: [], worked: [], machines: [], failed: [], schedules: [], limited: [], agents: [], yours: 0, held: [] };
assert.match(morningMessage({ ...facts, elsewhere: ["Barn: 4 waiting"] }), /Nothing is waiting on you here\.\n\nIn your other networks:\n- Barn: 4 waiting\n/);
assert.ok(!/other networks| here\./.test(morningMessage(facts)));

// ─── who gets it ───
const src = (f) => fs.readFileSync(path.join(root, f), "utf8");
assert.match(src("app/api/inbox/route.ts"), /me\.role === "owner" \? waitsElsewhere\(\)/);
assert.match(src("app/api/board/route.ts"), /role === "owner" \? await waitsElsewhere\(\)/);
assert.match(src("lib/environments.ts"), /netWaitsTick\(isMaster\)/);
fs.rmSync(tmp, { recursive: true, force: true });
console.log("what waits in the other networks: ok");
