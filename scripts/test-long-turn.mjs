import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 241: a turn whose record is bigger than the end that is read (pictures, long outputs) still has its beginning. The real files
// lib/sessionEvents.ts and lib/sessionLive.ts with a made-up transcript, in a folder of their own.
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.LONG_TURN_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-long-turn-"));
  for (const d of ["data", "vault", "home"]) fs.mkdirSync(path.join(dir, d));
  const home = path.join(dir, "home");
  const env = { ...process.env, LONG_TURN_DIR: dir, VAULT_DIR: path.join(dir, "vault"), USERPROFILE: home, HOME: home, LOCALAPPDATA: home, APPDATA: home };
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env });
  for (let i = 0; i < 20; i++)
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  process.exit(r.status ?? 1);
}

registerHooks({
  resolve: (s, c, next) => {
    if (s === "./telegram") return { url: "stub:telegram", shortCircuit: true };
    const at = s.startsWith("@/") ? path.join(LIB, "..", s.slice(2)) : /^\.\.?\//.test(s) && c.parentURL?.startsWith("file:") ? path.resolve(path.dirname(fileURLToPath(c.parentURL)), s) : "";
    return next(at && fs.existsSync(`${at}.ts`) ? new URL(`file:///${at.replace(/\\/g, "/")}.ts`).href : s, c);
  },
  load: (u, c, next) => (u === "stub:telegram" ? { format: "module", shortCircuit: true, source: "export const sendTelegram = async () => false; export const deliverTelegram = async () => false; export const telegramConfigured = () => false;" } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
const { ingestHook } = await lib("sessionEvents");
const { sinceOf } = await lib("sessionLive");

const MIN = 60_000;
const END = Date.now() - MIN;
const iso = (ms) => new Date(ms).toISOString();
const file = path.join(process.env.LONG_TURN_DIR, "home", "talk.jsonl");
const said = (ms, text, more = {}) => ({ type: "user", timestamp: iso(ms), message: { role: "user", content: text }, ...more });
const step = (ms, k, big = 0) => [
  { type: "assistant", timestamp: iso(ms), message: { role: "assistant", content: [{ type: "text", text: `Step ${k}.` }, { type: "tool_use", id: `t${k}`, name: k % 2 ? "Edit" : "Bash", input: k % 2 ? { file_path: `C:/shop/${k % 6}.ts` } : { command: "ls" } }] } },
  { type: "user", timestamp: iso(ms + 1), message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t${k}`, content: "x".repeat(big) }] } },
];
const write = (lines) => fs.writeFileSync(file, lines.map((l) => JSON.stringify(l) + "\n").join(""));
let n = 0;
const t = async (name, f) => {
  await f();
  console.log(`ok ${++n} - ${name}`);
};
const ends = (at = END) => ingestHook({ source: "claude", at, payload: { hook_event_name: "Stop", session_id: `aaaaaaaa-0000-4000-8000-00000000000${n}`, transcript_path: file, cwd: "C:/shop" } });
const turn = (steps, big) => [said(END - 90 * MIN, "An older one."), ...step(END - 80 * MIN, 900), said(END - 50 * MIN, "Build the shop."), ...Array.from({ length: steps }, (_, k) => step(END - 50 * MIN + (k + 1) * 1000, k, big)).flat()];

await t("a short turn: as it was", async () => {
  write(turn(10, 100));
  const e = await ends();
  assert.deepEqual([e.turnMs, e.toolCalls, e.filesChanged], [50 * MIN, 10, 3]);
});
await t("a turn of 12 MB: when it began, every step and every file", async () => {
  write(turn(40, 300_000));
  const e = await ends();
  assert.deepEqual([e.turnMs, e.toolCalls, e.filesChanged], [50 * MIN, 40, 3]);
});
await t("what a long session says of itself in the middle of a turn isn't the owner's message", async () => {
  const l = turn(40, 300_000);
  l.splice(20, 0, said(END - 20 * MIN, "This session is being continued…", { isCompactSummary: true }), said(END - 19 * MIN, "A note.", { isMeta: true }));
  write(l);
  assert.equal((await ends()).turnMs, 50 * MIN);
  assert.equal(await sinceOf(file, fs.statSync(file).size, undefined), END - 50 * MIN);
});
await t("no message of the owner's anywhere: not known, and nothing breaks", async () => {
  write(Array.from({ length: 20 }, (_, k) => step(END - MIN, k, 300_000)).flat());
  const e = await ends();
  assert.deepEqual([e.turnMs, e.toolCalls], [undefined, 20]);
});
await t("the live view: found once, kept while the turn goes on, and the next message counts from its own time", async () => {
  write(turn(40, 300_000));
  const size = () => fs.statSync(file).size;
  const add = (...l) => fs.appendFileSync(file, l.map((x) => JSON.stringify(x) + "\n").join(""));
  const other = `${file}.2`;
  assert.equal(await sinceOf(file, size(), undefined), END - 50 * MIN);
  add(...step(END, 41, 100));
  assert.equal(await sinceOf(file, size(), undefined), END - 50 * MIN);
  // a new message, and more than the end of the file came after it before anyone looked again
  add(said(END + MIN, "Now the till."), ...Array.from({ length: 10 }, (_, k) => step(END + MIN + k, k, 300_000)).flat());
  assert.equal(await sinceOf(file, size(), undefined), END + MIN);
  // one that stands in the end of the file is what counts
  assert.equal(await sinceOf(file, size(), END + 5 * MIN), END + 5 * MIN);
  fs.copyFileSync(file, other);
  assert.equal(await sinceOf(other, size(), undefined), END + MIN);
});
console.log(`${n} passed`);
