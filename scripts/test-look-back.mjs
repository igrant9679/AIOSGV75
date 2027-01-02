// node --experimental-transform-types scripts/test-look-back.mjs — "Look back 12 months" on Subscriptions & spend (lib/spend.ts, rule 145):
// it waits while the mail agent reads new mail, and goes on after a restart. No mailbox, no model: the mail agent is a stand-in.
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-back-"));
fs.mkdirSync(path.join(dir, "data"));
const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const asked = (globalThis.__asked = []);
globalThis.__answers = [];
const STUBS = {
  "./mailAgent": stub(`
    export const runMail = async (o) => { globalThis.__asked.push(o); const a = globalThis.__answers.shift(); if (a instanceof Error) throw a; return a; };
    export const spendData = async () => ({ payments: [], dues: [], domains: {}, accounts: [] });`),
  "./agentHome": stub(`export const agentHome = async () => ({ isThis: true });`),
  "./modules": stub(`export const moduleOn = () => true;`),
};
registerHooks({ resolve: (s, c, next) => (STUBS[s] ? { url: STUBS[s], shortCircuit: true } : next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)) });

const file = path.join(dir, "data", "spend.json");
const save = (lookBack) => fs.writeFileSync(file, JSON.stringify({ marks: { "oak card": "keep" }, told: {}, lookBack }));
const kept = () => JSON.parse(fs.readFileSync(file, "utf8"));
const answer = (read, more = {}) => ({ read, acted: 0, asked: 0, important: 0, invites: 0, looks: 0, more: false, errors: [], ...more });

const lib = new URL("../lib/spend.ts", import.meta.url).href;
process.chdir(dir);
const { spendTick } = await import(lib);

let n = 0;
const test = async (name, fn) => {
  await fn();
  n++;
  console.log(`ok ${name}`);
};
const at = Date.now() - 60_000;

await test("a mail check is running: the look back waits for the next minute instead of ending with nothing read", async () => {
  save({ requestedAt: at });
  globalThis.__answers.push(answer(0, { busy: true, errors: ["a pass is already running"] }));
  await spendTick();
  assert.deepEqual(kept().lookBack, { requestedAt: at });
  globalThis.__answers.push(answer(74));
  await spendTick();
  assert.equal(asked.length, 2);
  assert.deepEqual(asked[1], { force: true, backlogDays: 365, ledgerOnly: true });
  assert.ok(kept().lookBack.finishedAt);
  assert.equal(kept().lookBack.result, "Read 74 messages that looked like money.");
  assert.deepEqual(kept().marks, { "oak card": "keep" });
});

await test("ended, it isn't done again", async () => {
  await spendTick();
  assert.equal(asked.length, 2);
});

await test("a restart cut it off: it goes on by itself", async () => {
  save({ requestedAt: at, startedAt: at + 1000 });
  globalThis.__answers.push(answer(1));
  await spendTick();
  assert.equal(asked.length, 3);
  assert.equal(kept().lookBack.result, "Read 1 message that looked like money.");
});

await test("what went wrong is said, and it has ended", async () => {
  save({ requestedAt: at });
  globalThis.__answers.push(new Error("The mailbox didn't answer"));
  await spendTick();
  assert.equal(kept().lookBack.result, "Read 0 messages that looked like money. The mailbox didn't answer");
  assert.ok(kept().lookBack.finishedAt);
});

await test("the real mail agent says so when it was busy", async () => {
  const src = fs.readFileSync(new URL("../lib/mailAgent.ts", import.meta.url), "utf8");
  assert.match(src, /if \(b\.pass \|\| b\.rule\) return \{ \.\.\.out, busy: true,/);
});

process.chdir(os.tmpdir());
fs.rmSync(dir, { recursive: true, force: true });
console.log(`${n} tests passed`);
