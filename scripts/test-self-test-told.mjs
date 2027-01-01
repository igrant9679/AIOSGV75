// Rule 356, the real lib/selfTest.ts against a pretend fleet: a daily run that failed only where Claude is signed out sends no message of its own
// while that machine has (or gets) its "Sign in again" card. Nothing real is asked or told. Run: node scripts/test-self-test-told.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-selftest-"));
process.env.VAULT_DIR = path.join(tmp, "vault");
fs.mkdirSync(path.join(process.env.VAULT_DIR, "Agentic OS", "Cluster"), { recursive: true });
process.chdir(tmp);

const W = (globalThis.__W = { cards: [], told: [] });
const stubs = {
  "./cluster": "export const isMasterNow = async () => true;",
  "./signIns": "export const signInsHere = async () => ({ machines: globalThis.__W.cards, codex: [] });",
  "./push": "export const sendPush = async (m) => (globalThis.__W.told.push(m.title), { sent: 1 });",
  "./telegram": "export const sendTelegram = async () => false;",
  "./talos": "export const talosGet = async () => ({});",
  "./fleetPause": "export const isPaused = () => false;",
  "./selfUpdate": "export const updateHoldsWork = () => false;",
  "./selfHeal": "export const masterBehind = async () => false; export const readHealSettings = () => ({ on: false, onedrive: false, updates: false });",
};
registerHooks({
  resolve(s, c, next) {
    if (stubs[s] && /\/lib\/selfTest\.ts$/.test(c.parentURL ?? "")) return { url: `data:text/javascript,${encodeURIComponent(stubs[s])}`, shortCircuit: true, format: "module" };
    return next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c);
  },
});
const log = console.log;
console.log = (...a) => (/self-test/.test(String(a[0])) ? undefined : log(...a));
const { selfTestTick, readSelfTest } = await import(pathToFileURL(path.join(root, "lib", "selfTest.ts")).href);

const file = path.join(process.env.VAULT_DIR, "Agentic OS", "Cluster", "self-test.json");
const me = os.hostname();
const ok = (id) => ({ id, state: "ok", detail: "", machines: [] });
const bad = (id, detail) => ({ id, state: "failed", detail: "1 of 2 failed.", machines: [{ host: me, label: "Office PC", ok: true, detail: "Did it." }, { host: "KITCHEN", label: "Kitchen PC", ok: false, detail }] });
/** a daily run whose parts are all judged: the next tick finishes it */
const judged = (id, parts, asked = "daily") => fs.writeFileSync(file, JSON.stringify({ settings: { on: false, hour: 6 }, history: [], current: { id, startedAt: Date.now() - 600_000, by: me, byLabel: "Office PC", asked, nonce: "ST-1A2B3C4D", expected: [{ host: me, label: "Office PC" }, { host: "KITCHEN", label: "Kitchen PC" }], parts } }));
/** the two minutes between two looks are over */
const tick = async () => {
  if (globalThis.__mcSelfTestHeal) globalThis.__mcSelfTestHeal.last = 0;
  await selfTestTick();
  return readSelfTest().last;
};
const signedOut = [bad("orchestration", "Not logged in · Please run /login"), ok("memory"), ok("context"), ok("reporting")];

// its card is there already: nobody is messaged
W.cards = [{ host: "kitchen", problem: "out" }];
judged("st-card", signedOut);
let last = await tick();
assert.equal(last.quiet, "signin");
assert.deepEqual(W.told, []);
assert.equal(readSelfTest().current, undefined);

// no card yet, and one that only ends soon is none: it waits; then the card comes
W.cards = [{ host: "KITCHEN", problem: "soon" }];
judged("st-wait", signedOut);
last = await tick();
assert.ok(last.waits > Date.now() + 50 * 60_000);
assert.ok((await tick()).waits, "still waiting");
W.cards = [{ host: "KITCHEN", problem: "failing" }];
last = await tick();
assert.equal(last.quiet, "signin");
assert.equal(last.waits, undefined);
assert.deepEqual(W.told, []);
assert.equal(readSelfTest().history.length, 1, "one run, one line in the history");

// no card comes within the hour: it is told after all, once
W.cards = [];
judged("st-late", signedOut);
await tick();
const f = JSON.parse(fs.readFileSync(file, "utf8"));
fs.writeFileSync(file, JSON.stringify({ ...f, last: { ...f.last, waits: Date.now() - 1 } }));
last = await tick();
assert.ok(last.toldAt && !last.waits && !last.quiet);
await tick();
assert.equal(W.told.length, 1);

// another reason beside it: told at once, card or not
W.told = [];
W.cards = [{ host: "KITCHEN", problem: "out" }];
judged("st-both", [signedOut[0], bad("context", "No answer."), ok("memory"), ok("reporting")]);
last = await tick();
assert.ok(last.toldAt && !last.quiet);
assert.equal(W.told.length, 1);

// asked for by hand: its page shows it, as before
W.told = [];
judged("st-hand", signedOut, "owner");
last = await tick();
assert.ok(!last.quiet && !last.waits);
assert.deepEqual(W.told, []);

// all well: nothing to say
judged("st-fine", ["orchestration", "memory", "context", "reporting"].map(ok));
last = await tick();
assert.ok(!last.quiet && !last.waits && !last.toldAt);
assert.deepEqual(W.told, []);

process.chdir(root);
for (let i = 0; i < 20; i++)
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 100));
  }
log("self-test and the Sign in again card: one message for one reason");
