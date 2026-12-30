import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

// Rule 270: the day's check of the morning brief as a whole (lib/briefCheck.ts), with a pretend Claude and a clock of its
// own: the first look notes, the next one asks and ticks, and a look that fails says so on the brief.
// Run: node --experimental-transform-types scripts/test-brief-check.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.BRIEF_TEST_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-brief-"));
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, BRIEF_TEST_DIR: dir } });
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  process.exit(r.status ?? 1);
}
const DIR = process.env.BRIEF_TEST_DIR;
fs.mkdirSync(path.join(DIR, "vault", "Cluster"), { recursive: true });
const FILE = path.join(DIR, "vault", "Cluster", "morning.json");
const W = (globalThis.__w = { master: true, off: ["Kitchen"], asked: [], say: () => ({ text: '{"done":[]}' }), broken: null });
const stubs = {
  "./cluster": `export const isMasterNow = async () => globalThis.__w.master;`,
  "./vault": `export const vaultAvailable = () => true; export const vaultInfo = () => ({ base: ${JSON.stringify(path.join(DIR, "vault"))} });`,
  "./fleetPause": `export const isPaused = () => false;`,
  "./standIn": `export const claudeOut = async () => null;`,
  "./morning": `import { readMorning } from "./morningOnce"; const w = globalThis.__w;
    export const todaysBrief = async () => (await readMorning()).written ?? null;
    export const morningNow = async () => { if (w.broken) throw new Error(w.broken); return { yours: 0, facts: { now: Date.now(), since: 0, waiting: [], snoozed: [], worked: [], pilots: [], machines: [{ host: "K", label: "Kitchen", online: !w.off.includes("Kitchen"), health: [] }], failed: [], schedules: [], limited: [], paused: false } }; };`,
  "./githubReport": `const w = globalThis.__w; export const claudeNoTools = async (p) => { w.asked.push(p); return w.say(p); }; export const extractJson = (t) => JSON.parse(t);`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : s.startsWith("./") ? { url: pathToFileURL(path.join(LIB, `${s.slice(2)}.ts`)).href, shortCircuit: true } : next(s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const { briefCheckTick } = await import(pathToFileURL(path.join(LIB, "briefCheck.ts")).href);
const MIN = 60_000;
const at = new Date(2027, 0, 4, 8, 0).getTime();
const written = () => JSON.parse(fs.readFileSync(FILE, "utf8")).written;
const fresh = () => {
  fs.rmSync("data", { recursive: true, force: true });
  fs.writeFileSync(FILE, JSON.stringify({ digest: { day: "x" }, written: { day: "2027-01-04", by: "Desk", at, text: "**Today**\n1. **Switch Kitchen on.** It has been off since last night.\n2. Pay the printer.\n" } }));
  Object.assign(W, { master: true, off: ["Kitchen"], asked: [], broken: null });
};
let n = 0;
const t = async (name, fn) => {
  fresh();
  await fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};

await t("the first look notes what is so; the next one asks, and ticks what the facts show", async () => {
  await briefCheckTick(at + 5 * MIN);
  assert.deepEqual([W.asked.length, written().marks, written().looked], [0, undefined, undefined]);
  W.off = [];
  W.say = () => ({ text: '{"done":[{"id":"p1","why":"Kitchen is on again","seen":"on again: Kitchen"},{"id":"p2","why":"Paid","seen":"the printer was paid today"}]}' });
  await briefCheckTick(at + 10 * MIN);
  assert.equal(W.asked.length, 0, "not within half an hour");
  await briefCheckTick(at + 35 * MIN);
  assert.equal(W.asked.length, 1);
  assert.deepEqual(Object.keys(written().marks), ["p1"], "words that don't stand in the facts prove nothing");
  assert.deepEqual(written().looked, { at: at + 35 * MIN });
  assert.equal(JSON.parse(fs.readFileSync(FILE, "utf8")).digest.day, "x", "the rest of the file stays");
  await briefCheckTick(at + 70 * MIN);
  assert.equal(W.asked.length, 1, "nothing changed: Claude isn't asked again");
  assert.deepEqual(written().looked, { at: at + 70 * MIN }, "but it did look");
});
await t("a look that fails is seen to fail, and is tried again", async () => {
  await briefCheckTick(at + 5 * MIN);
  W.off = [];
  W.say = () => ({ text: "", error: "Claude is signed out on Desk." });
  await briefCheckTick(at + 35 * MIN);
  assert.deepEqual(written().looked, { at: at + 35 * MIN, error: "Claude is signed out on Desk." });
  W.say = () => ({ text: "I can't tell." });
  await briefCheckTick(at + 70 * MIN);
  assert.match(written().looked.error, /couldn't be read/, "an answer without the list is no look: the same facts are asked about again");
  W.broken = "the Board can't be read";
  await assert.rejects(briefCheckTick(at + 105 * MIN), /Board/);
  assert.deepEqual(written().looked, { at: at + 105 * MIN, error: "the Board can't be read" });
  W.broken = null;
  W.say = () => ({ text: '{"done":[{"id":"p1","why":"Kitchen is on again","seen":"on again: Kitchen"}]}' });
  await briefCheckTick(at + 140 * MIN);
  assert.deepEqual([Object.keys(written().marks), written().looked], [["p1"], { at: at + 140 * MIN }]);
});
await t("only the master looks", async () => {
  W.master = false;
  await briefCheckTick(at + 35 * MIN);
  assert.equal(fs.existsSync("data/brief-check.json"), false);
});
console.log(`\n${n} tests passed`);
