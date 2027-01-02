import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 261: while a machine's Claude is signed out, another one on the same sign-in writes Daedalus's own texts. First the
// rules alone, then the real code (lib/standIn.ts) with pretend machines and a pretend Claude, in a folder of its own.
// Run: node --experimental-transform-types scripts/test-stand-in.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.STANDIN_TEST_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-standin-"));
  for (const d of ["data", "vault", "home/.claude"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const home = path.join(dir, "home");
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, STANDIN_TEST_DIR: dir, VAULT_DIR: path.join(dir, "vault"), USERPROFILE: home, HOME: home, APPDATA: home, LOCALAPPDATA: home, PORT: "9" } });
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}

/** the pretend fleet: what each machine is, and what was asked of whom */
const W = (globalThis.__w = { account: "acc1", rows: [], controls: {}, off: new Set(), here: null, there: {}, hereCalls: 0, asked: [], logs: [], said: 0, mem: 40 });
const stubs = {
  "./githubReport": `const w = globalThis.__w; export const claudeHere = async (p, m, t) => { w.hereCalls++; w.lastHere = { p, m, t }; const r = await w.here(p, m, t); w.note(r); return r; };`,
  "./dispatch": `const w = globalThis.__w; export const rankMachines = async (q) => { w.asked.push(["rank", q.tool, q.account]); return w.rows; };`,
  "./sessionShare": `const w = globalThis.__w; export const mergeRemoteSessions = async () => ({ remote: Object.entries(w.controls).map(([host, controls]) => ({ host, controls })) });`,
  "./sessions": `const w = globalThis.__w; export const claudeAccountLabel = async () => ({ account: w.account });`,
  "./cluster": `export const readConfig = async () => ({ label: "WIN-07" });`,
  "./peer": `const w = globalThis.__w; export const probePeer = async (h) => ({ ok: !w.off.has(h) }); export const peerFetch = async (h, p, o) => { w.asked.push([h, p, o]); const r = await w.there[h](o.body); if (r instanceof Error) throw r; return r; };`,
  "./remoteLog": `const w = globalThis.__w; export const logRemote = async (e) => { w.logs.push(e); };`,
  "./claudeSignIn": `const w = globalThis.__w; export const saySo = async () => { w.said++; };`,
  "./machineLoad": `const w = globalThis.__w; export const readLoad = () => ({}); export const memPressure = () => w.mem;`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
const R = await lib("standInRules");
const { isAuthExpired } = await lib("signInRules");
const MIN = 60_000;
const now = Date.now();
const OUT = "Failed to authenticate: OAuth session expired and could not be refreshed";

// 1. the rules
{
  assert.equal(R.nextOwn(null, { ok: true }, now, false), null, "it works and nothing says otherwise: nothing to write down");
  assert.deepEqual(R.nextOwn(null, { ok: true }, now, true), { at: now, ok: true }, "Health still says signed out: this proves it isn't");
  const bad = R.nextOwn(null, { ok: false, authError: OUT }, now, false);
  assert.deepEqual(bad, { at: now, ok: false, since: now, error: OUT });
  assert.equal(R.nextOwn(bad, { ok: false, authError: OUT }, now + 5 * MIN, false).since, now, "still the same stretch");
  assert.equal(R.nextOwn(bad, { ok: false }, now, false), null, "a limit or a timeout says nothing about the sign-in");
  assert.deepEqual(R.nextOwn(bad, { ok: true }, now + MIN, false), { at: now + MIN, ok: true });

  assert.equal(R.outHere(undefined, 0, null, 0), undefined);
  assert.equal(R.outHere("out", now, null, now - MIN), "out");
  assert.equal(R.outHere("out", now, null, now + MIN), undefined, "signed in since");
  assert.equal(R.outHere("out", now, { at: now + MIN, ok: true }, now - MIN), undefined, "it wrote something since");
  assert.equal(R.outHere(undefined, 0, bad, now - MIN), "failing", "found out by writing, before Health looked");
  assert.equal(R.outHere(undefined, 0, bad, now + MIN), undefined);

  assert.equal(R.tryHere(undefined, null, now), true);
  assert.equal(R.tryHere("out", bad, now + 60 * MIN), false, "signed out is signed out");
  assert.equal(R.tryHere("failing", bad, now + 14 * MIN), false);
  assert.equal(R.tryHere("failing", bad, now + 15 * MIN), true);

  const row = (host, more = {}) => ({ host, label: host, local: false, ok: true, account: "acc1", ...more });
  const rows = [row("A", { local: true }), row("B", { ok: false }), row("C", { account: "acc2" }), row("D"), row("E"), row("F")];
  assert.deepEqual(R.writersFrom(rows, "acc1", (h) => (h === "D" ? 4 : 5), 5).map((r) => r.host), ["E", "F"], "not itself, not one that can't, not another account, not an older version");
  assert.deepEqual(R.writersFrom(rows, undefined, () => 5, 5), [], "whose sign-in it had isn't known: nobody's is guessed at");

  const id = R.writeLogId("WIN-07", "Win_08.lan", now);
  assert.match(id, R.WRITE_LOG_ID);
  assert.equal(R.writeLogId("WIN-07", "Win_08.lan", Math.floor(now / 3_600_000) * 3_600_000), id, "one line an hour");
  assert.ok(isAuthExpired(R.signedOutWords("WIN-07")), "Daedalus knows its own words for it");
  assert.deepEqual(R.cleanAnswer({ ok: true, text: "Hi", error: 5, x: 1 }), { ok: true, text: "Hi" });
  assert.deepEqual(R.cleanAnswer({ ok: true, text: "  " }), { ok: false, error: "no answer came back" });
  assert.deepEqual(R.cleanAnswer({ ok: "yes", text: "Hi", out: 1, busy: true }), { ok: false, error: "no answer came back", busy: true });
  assert.equal(R.cleanAnswer(null).ok, false);
  assert.ok(R.WRITE_MS + 15_000 < 5 * MIN, "the answer comes before Node gives up waiting for it");
}
console.log("ok - the rules: when it counts as out, when it is tried again, who may write");

const T = await lib("standIn");
W.note = T.noteOwnCall;
const HEALTH = path.join("data", "claude-signin.json"), OWN = path.join("data", "claude-own.json"), CREDS = path.join(os.homedir(), ".claude", ".credentials.json");
const at = (f, t) => fs.utimesSync(f, t / 1000, t / 1000);
const works = async () => ({ text: "Written here." });
const fails = async () => ({ text: "", error: OUT });
const mate = (host, more = {}) => ({ host, label: `${host} (mate)`, local: false, ok: true, account: "acc1", ...more });
/** Everything as after a start: signed in an hour ago, nothing known against it. */
function fresh({ health, here = works, rows = [mate("B")], there = {} } = {}) {
  for (const f of [HEALTH, OWN]) fs.rmSync(f, { force: true });
  fs.writeFileSync(CREDS, "{}");
  at(CREDS, Date.now() - 60 * MIN);
  if (health) fs.writeFileSync(HEALTH, JSON.stringify({ problem: health }));
  Object.assign(W, { account: "acc1", rows, controls: Object.fromEntries(rows.map((r) => [r.host, 5])), off: new Set(), here, there: { B: async () => ({ ok: true, text: "Written by B." }), C: async () => ({ ok: true, text: "Written by C." }), ...there }, hereCalls: 0, asked: [], logs: [], said: 0, mem: 40 });
  globalThis.__mcClaudeOut = undefined;
  globalThis.__mcWriteLogged = undefined;
}
const asked = () => W.asked.filter((a) => a[1] === "/peer/claude-text").map((a) => a[0]);

fresh();
assert.deepEqual(await T.writeText("Write.", "haiku"), { text: "Written here." });
assert.deepEqual([asked(), fs.existsSync(OWN), await T.claudeOut(), T.claudeOutHere()], [[], false, null, undefined]);
console.log("ok - Claude works here: nobody else is asked and nothing is noted");

fresh({ health: "out", here: fails });
assert.equal(T.claudeOutHere(), "out");
assert.deepEqual(await T.writeText("Write.", "haiku"), { text: "Written by B.", by: "B (mate)" });
await T.writeText("Write more.", "sonnet");
assert.equal(W.hereCalls, 0, "known to be out: not tried first");
const [, , sent] = W.asked.find((a) => a[1] === "/peer/claude-text");
assert.deepEqual([sent.body.prompt, sent.body.model, sent.body.account, sent.lanOnly, sent.force], ["Write.", "haiku", "acc1", true, true], "over the home network only, never through the web front");
assert.equal(W.logs.length, 1, "one line an hour, not one a text");
assert.deepEqual([W.logs[0].kind, W.logs[0].dir, W.logs[0].outcome], ["write", "out", "sent"]);
assert.doesNotMatch(JSON.stringify(W.logs), /Write more|"Write\."/, "the text itself is never logged");
assert.equal(await T.claudeOut(), null, "it can be written: nothing needs to wait");
assert.equal(await T.standInNow(), "B (mate)");
console.log("ok - signed out: another machine on the same sign-in writes it, over the home network");

fresh({ here: fails });
assert.equal((await T.writeText("Write.", "haiku")).by, "B (mate)");
assert.deepEqual([W.hereCalls, T.claudeOutHere()], [1, "failing"]);
for (let i = 0; i < 2000 && !W.said; i++) await new Promise((r) => setTimeout(r, 10));
assert.equal(W.said, 1, "found out by writing: the card doesn't wait for the next check");
await T.writeText("Write.", "haiku");
assert.equal(W.hereCalls, 1, "not tried again at once");
fs.writeFileSync(OWN, JSON.stringify({ ...JSON.parse(fs.readFileSync(OWN, "utf8")), at: Date.now() - 16 * MIN }));
W.here = works;
assert.equal((await T.writeText("Write.", "haiku")).text, "Written here.");
assert.deepEqual([T.claudeOutHere(), JSON.parse(fs.readFileSync(OWN, "utf8")).ok], [undefined, true]);
console.log("ok - it only fails to sign in: tried here again after a quarter of an hour, and then it is over");

fresh({ health: "out", here: works, rows: [] });
at(CREDS, Date.now() + 5 * MIN);
assert.equal((await T.writeText("Write.", "haiku")).text, "Written here.");
console.log("ok - signed in again: written here at once, without waiting for a check");

fresh({ health: "out", here: fails, rows: [mate("B", { account: "acc2" }), mate("C", { ok: false })] });
let r = await T.writeText("Write.", "haiku");
assert.deepEqual([r.text, asked(), W.hereCalls], ["", [], 1]);
assert.match(r.error, /^Claude is signed out on WIN-07, and no other machine with the same sign-in could write this\. Press "Sign in again" in the Inbox\.$/);
assert.equal(await T.claudeOut(), r.error, "work that would be lost waits");
fresh({ health: "out", here: works, rows: [] });
assert.equal((await T.writeText("Write.", "haiku")).text, "Written here.", "only a call that fails here proves it is still out");
fresh({ health: "out", here: fails });
W.account = undefined;
assert.match((await T.writeText("Write.", "haiku")).error, /signed out on WIN-07/);
assert.deepEqual(asked(), []);
console.log("ok - nobody on the same sign-in: said in words, never written on somebody else's");

const realTimer = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...a) => realTimer(f, Math.min(ms ?? 0, 10), ...a);
fresh({ health: "out", here: fails, rows: [mate("B"), mate("C")] });
W.off.add("B");
assert.equal((await T.writeText("Write.", "haiku")).text, "Written by C.");
assert.deepEqual(asked(), ["C"], "one that doesn't answer isn't waited for");
for (const said of [{ ok: false, out: true, error: "signed out too" }, new Error("it restarted")]) {
  fresh({ health: "out", here: fails, rows: [mate("B"), mate("C")], there: { B: async () => said } });
  assert.equal((await T.writeText("Write.", "haiku")).text, "Written by C.");
}
let times = 0;
fresh({ health: "out", here: fails, there: { B: async () => (++times < 3 ? { ok: false, busy: true, error: "busy" } : { ok: true, text: "At last." }) } });
assert.equal((await T.writeText("Write.", "haiku")).text, "At last.");
fresh({ health: "out", here: fails, rows: [mate("B"), mate("C")], there: { B: async () => ({ ok: false, error: "You've hit your limit · resets 6pm" }) } });
r = await T.writeText("Write.", "haiku");
assert.deepEqual([r.error, asked()], ["You've hit your limit · resets 6pm", ["B"]], "the plan's limit is the account's: no use asking the next");
globalThis.setTimeout = realTimer;
console.log("ok - off, signed out too, busy or at its limit: the next one, a short wait, or its own words");

// ─── the machine that is asked ───
fresh();
const body = { id: R.writeLogId("WIN-08", "WIN-07", Date.now()), prompt: "Write.", model: "haiku", account: "acc1" };
assert.deepEqual(await T.writeFor(body, "WIN-08", "WIN-07"), { ok: true, text: "Written here." });
await T.writeFor(body, "WIN-08", "WIN-07");
assert.deepEqual([W.logs.length, W.logs[0].id, W.logs[0].dir, W.logs[0].from, W.lastHere.t], [1, body.id, "in", "WIN-08", R.WRITE_MS]);
W.hereCalls = 0;
assert.equal((await T.writeFor({ ...body, account: "acc2" }, "WIN-08", "WIN-07")).out, true, "another account's words are not written here");
assert.equal((await T.writeFor({ ...body, account: undefined }, "WIN-08", "WIN-07")).out, true);
for (const bad of [null, {}, { ...body, prompt: " " }, { ...body, prompt: 5 }, { ...body, model: "gpt" }, { ...body, model: "haiku; rm" }, { ...body, prompt: "x".repeat(R.WRITE_MAX + 1) }]) await assert.rejects(T.writeFor(bad, "WIN-08", "WIN-07"), /Nothing to write/);
W.mem = 96;
assert.equal((await T.writeFor(body, "WIN-08", "WIN-07")).busy, true, "its memory is nearly full");
W.mem = 40;
assert.equal(W.hereCalls, 0);
let let2 = [];
W.here = () => new Promise((done) => let2.push(() => done({ text: "Later." })));
const both = [T.writeFor(body, "WIN-08", "WIN-07"), T.writeFor(body, "WIN-08", "WIN-07")];
while (let2.length < 2) await new Promise((f) => setTimeout(f, 5));
assert.equal((await T.writeFor(body, "WIN-08", "WIN-07")).busy, true, "two at once, no more");
let2.forEach((f) => f());
assert.deepEqual((await Promise.all(both)).map((x) => x.ok), [true, true]);
W.here = fails;
r = await T.writeFor(body, "WIN-08", "WIN-07");
assert.deepEqual([r.ok, r.out], [false, true], "its own sign-in ran out too: the next one is asked");
assert.equal((await T.writeFor(body, "WIN-08", "WIN-07")).out, true, "and from now on it says so without trying");
assert.deepEqual(asked(), [], "it never passes the text on to a third machine");
console.log("ok - the machine that is asked: same sign-in only, two at once, and never passed on");

// ─── a scheduled run (rule 323) ───
const VAULT = process.env.VAULT_DIR;
for (const [f, t] of Object.entries({ "Shop/Big plan.md": "Open on Friday.", "Agentic OS/Goals.md": "g".repeat(30_000), "Agentic OS/Cluster/keys.md": "SECRET", ".trash/Old.md": "OLD", "A.md": "a", "B.md": "b" })) {
  fs.mkdirSync(path.dirname(path.join(VAULT, f)), { recursive: true });
  fs.writeFileSync(path.join(VAULT, f), t);
}
fs.writeFileSync(path.join(VAULT, "..", "outside.md"), "OUTSIDE");
const seen = () => W.asked.find((a) => a[1] === "/peer/claude-text")[2].body;
const task = "Write the status. Look at Shop/Big plan.md, Goals.md, Agentic OS/Cluster/keys.md, ../outside.md, .trash/Old.md, Shop/Big plan.md, None.md, A.md and B.md.";
let ran = 0;
const run = (r) => async () => (ran++, r);
fresh();
assert.deepEqual(await T.runOrStandIn("ALL", task, run({ text: "Here, with tools." })), { text: "Here, with tools." });
assert.deepEqual([ran, asked()], [1, []]);
fresh({ health: "out" });
r = await T.runOrStandIn("MEMORY\n" + task, task, run({ text: "no" }));
assert.deepEqual([ran, r.text, r.by], [1, "Written by B.", "B (mate)"], "known to be out: not tried here first");
assert.ok(seen().prompt.startsWith("MEMORY\n") && seen().model === "opus");
assert.match(seen().prompt, /The file Shop\/Big plan\.md, as it is now[^\n]*\nOpen on Friday\./);
assert.match(seen().prompt, /g{20000}\n…\(the rest was left out by Daedalus\)/);
assert.equal(seen().prompt.match(/--- The file /g).length, 3, "three at most, each once");
assert.doesNotMatch(seen().prompt, /SECRET|OUTSIDE|OLD/, "nothing that coordinates the machines, nothing outside the vault, nothing hidden");
fresh({ here: fails });
r = await T.runOrStandIn("ALL", "Write.", run({ text: "", error: OUT }));
assert.deepEqual([ran, r.by, T.claudeOutHere()], [2, "B (mate)", "failing"], "found out by this very run");
fresh({ health: "out", there: { B: async () => ({ ok: true, text: "NEEDS TOOLS: the shop's website" }) } });
r = await T.runOrStandIn("ALL", "Check the site.", run({ text: "no" }));
assert.deepEqual([r.text, r.error, isAuthExpired(r.error)], ["", "Claude is signed out on WIN-07, and it can't be written on another machine: it needs the shop's website", true]);
fresh({ health: "out", rows: [] });
r = await T.runOrStandIn("ALL", "Write.", run({ text: "no" }));
assert.ok(isAuthExpired(r.error) && !r.text);
console.log("ok - a scheduled run: here when it can be, else elsewhere with the notes it names, or it says that it needs tools");

fresh();
assert.deepEqual([await T.claudeReady(), await T.claudeReady(true)], [true, true]);
fresh({ health: "out" });
assert.deepEqual([await T.claudeReady(), await T.claudeReady(true), W.hereCalls], [true, false, 0], "what needs this machine isn't ready because another one could write");
fresh({ health: "failing", here: fails, rows: [] });
assert.deepEqual([await T.claudeReady(), await T.claudeReady(), W.hereCalls], [false, false, 1], "tried with one word, and not every half minute");
fresh({ health: "failing", rows: [] });
assert.deepEqual([await T.claudeReady(), T.claudeOutHere()], [true, undefined], "it works again");
console.log("ok - ready again: signed in, or somebody else can write it");
console.log("stand-in: all passed");
