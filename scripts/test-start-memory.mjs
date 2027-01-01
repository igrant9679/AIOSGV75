#!/usr/bin/env node
// Rule 362: new sessions in Codex, Gemini CLI and ZCode are told what earlier ones did in their project. The line in each program's own
// settings file (lib/startMemoryRules.ts, lib/startMemory.ts) goes in and out without touching anything else; what is remembered is given
// by the real scripts/mc-hook.mjs. Runs in a throwaway folder with a made-up home: the real settings are never touched.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (!process.env.START_MEMORY_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-start-memory-"));
  for (const d of ["home", "data", "scripts", "vault/Agentic OS/Cluster"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const home = path.join(dir, "home");
  const env = { ...process.env, START_MEMORY_DIR: dir, USERPROFILE: home, HOME: home, LOCALAPPDATA: path.join(home, "l"), APPDATA: path.join(home, "r"), VAULT_DIR: path.join(dir, "vault") };
  for (const k of ["HERMES_HOME", "HERMES_CONFIG", "CODEX_HOME", "MC_HEADLESS"]) delete env[k];
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", fileURLToPath(import.meta.url)], { cwd: dir, env, stdio: "inherit" });
  for (let i = 0; i < 20; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((res) => setTimeout(res, 150));
    }
  }
  process.exit(r.status ?? 1);
}

const far = []; // what the other machines share
globalThis.__far = far;
registerHooks({
  resolve(s, c, next) {
    if (/^(\.|@\/lib)\/?(sessionShare|cluster)$/.test(s.replace("@/lib/", "./"))) return { url: `stub:${s.replace(/.*\//, "")}`, shortCircuit: true };
    let t = s.startsWith("@/") ? pathToFileURL(path.join(repo, s.slice(2))).href : s;
    if (/^(\.|file:)/.test(t) && !/\.\w+$/.test(t)) t += ".ts";
    return next(t, c);
  },
  load(url, c, next) {
    if (url === "stub:sessionShare") return { format: "module", shortCircuit: true, source: "export const readRemoteSessions = async () => globalThis.__far;" };
    if (url === "stub:cluster") return { format: "module", shortCircuit: true, source: 'export const readConfig = async () => ({ label: "Office PC" }); export const clusterStatus = async () => ({ nodes: [] });' };
    return next(url, c);
  },
});
const R = await import(pathToFileURL(path.join(repo, "lib/startMemoryRules.ts")).href);
const M = await import(pathToFileURL(path.join(repo, "lib/startMemory.ts")).href);

let n = 0;
const test = async (name, fn) => {
  await fn();
  n++;
  console.log(`ok - ${name}`);
};
const home = os.homedir();
const at = (...p) => path.join(home, ...p);
const write = (f, v) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)));
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const SETTINGS = path.join(process.env.VAULT_DIR, "Agentic OS", "Cluster", "session-notes.json");
const fresh = () => (globalThis.__mcStartMemory = undefined);
const states = () => (fresh(), M.startMemoryHere());
const HASH = (c) => `sha256:${c.repeat(64)}`;
const CODEX = at(".codex", "hooks.json");
const GEMINI = at(".gemini", "settings.json");
const ZCODE = at(".zcode", "cli", "config.json");
const CMD = (id) => `node "${path.join(process.cwd(), "scripts", "mc-hook.mjs").replace(/\\/g, "/")}" context ${id}`;

await test("the line goes into an empty file of each program as that program reads it, and out again without a trace", () => {
  for (const { id } of R.START_PROGRAMS) {
    assert.equal(R.entryState({}, id, "c mc-hook.mjs"), "missing");
    const a = R.withEntry({}, id, "c mc-hook.mjs");
    assert.equal(R.entryState(a, id, "c mc-hook.mjs"), "ready", id);
    assert.deepEqual(R.withoutEntry(a, id), {}, id);
  }
  const c = R.withEntry({}, "codex", "x mc-hook.mjs").hooks.SessionStart[0];
  assert.deepEqual([c.matcher, c.hooks[0].timeout], ["startup|clear", 8]); // seconds
  assert.equal(R.withEntry({}, "gemini", "x mc-hook.mjs").hooks.SessionStart[0].hooks[0].timeout, 8000); // milliseconds
  assert.equal(R.withEntry({}, "zcode", "x mc-hook.mjs").hooks.events.SessionStart[0].hooks[0].timeoutMs, 8000);
});

await test("the owner's own entries stay, each at its place: Codex knows them by it", () => {
  const mine = { hooks: [{ type: "command", command: "echo hay" }] };
  const has = { description: "barn", hooks: { Stop: [mine], SessionStart: [mine] } };
  const a = R.withEntry(has, "codex", "old mc-hook.mjs");
  a.hooks.SessionStart.push(mine); // one of the owner's after ours
  const b = R.withEntry(a, "codex", "new mc-hook.mjs");
  assert.deepEqual(b.hooks.SessionStart.map((g) => g.hooks[0].command), ["echo hay", "new mc-hook.mjs", "echo hay"]);
  assert.deepEqual(R.placeOf(b, "codex"), { group: 1, at: 0 });
  const out = R.withoutEntry(b, "codex");
  // one of the owner's stands behind ours: our place stays, empty, or Codex would ask for that one's approval again
  assert.deepEqual(out, { description: "barn", hooks: { Stop: [mine], SessionStart: [mine, { matcher: "startup|clear", hooks: [] }, mine] } });
  assert.deepEqual(R.placeOf(R.withEntry(out, "codex", "new mc-hook.mjs"), "codex"), { group: 1, at: 0 }, "and is taken again");
  out.hooks.SessionStart.pop();
  assert.deepEqual(R.withoutEntry(R.withEntry(out, "codex", "new mc-hook.mjs"), "codex").hooks.SessionStart, [mine], "nothing behind it any more");
  const g = R.withEntry(has, "gemini", "x mc-hook.mjs");
  g.hooks.SessionStart.push(mine);
  assert.deepEqual(R.withoutEntry(g, "gemini").hooks.SessionStart, [mine, mine], "the others don't count places");
  assert.deepEqual(has.hooks.SessionStart, [mine], "what was given in is left as it was");
});

await test("one that shares its group with the owner's: only ours is changed or taken out", () => {
  const g = { matcher: "resume", hooks: [{ type: "command", command: "echo hens" }, { type: "command", command: "old mc-hook.mjs" }] };
  const b = R.withEntry({ hooks: { SessionStart: [g] } }, "codex", "new mc-hook.mjs");
  assert.equal(b.hooks.SessionStart[0].matcher, "resume");
  assert.deepEqual(b.hooks.SessionStart[0].hooks.map((h) => h.command), ["echo hens", "new mc-hook.mjs"]);
  assert.deepEqual(R.withoutEntry(b, "codex").hooks.SessionStart, [{ matcher: "resume", hooks: [{ type: "command", command: "echo hens" }] }]);
});

await test("a file shaped in a way we don't know is never changed", () => {
  for (const odd of [null, [], "x", { hooks: [] }, { hooks: { SessionStart: {} } }, { hooks: { SessionStart: ["x"] } }]) {
    assert.equal(R.entryState(odd, "gemini", "c"), "unreadable", JSON.stringify(odd));
    assert.equal(R.withEntry(odd, "gemini", "c"), null);
    assert.equal(R.withoutEntry(odd, "gemini"), null);
  }
  assert.equal(R.entryState({ hooks: { events: [] } }, "zcode", "c"), "unreadable");
});

await test("hooks that are switched off in the program itself are said, and left off", () => {
  const z = R.withEntry({ hooks: { enabled: false } }, "zcode", "c mc-hook.mjs");
  assert.equal(z.hooks.enabled, false);
  assert.equal(R.entryState(z, "zcode", "c mc-hook.mjs"), "off");
  assert.equal(R.entryState(R.withEntry({ hooksConfig: { enabled: false } }, "gemini", "c mc-hook.mjs"), "gemini", "c mc-hook.mjs"), "off");
  assert.equal(R.entryState(R.withEntry({ hooksConfig: { disabled: ["daedalus-memory"] } }, "gemini", "c mc-hook.mjs"), "gemini", "c mc-hook.mjs"), "off");
  assert.equal(R.entryState(R.withEntry({ hooksConfig: { disabled: ["other"] } }, "gemini", "c mc-hook.mjs"), "gemini", "c mc-hook.mjs"), "ready");
});

await test("ZCode runs no hook until its file says so: switched on with ours, never when that would start one of the owner's", () => {
  const mine = { hooks: [{ type: "command", command: "echo hay" }] };
  assert.equal(R.withEntry({}, "zcode", "c mc-hook.mjs").hooks.enabled, true);
  const quiet = R.withEntry({ hooks: { events: { Stop: [mine] } } }, "zcode", "c mc-hook.mjs");
  assert.equal(quiet.hooks.enabled, undefined);
  assert.equal(R.entryState(quiet, "zcode", "c mc-hook.mjs"), "off");
  const both = R.withEntry({ hooks: { enabled: true, events: { Stop: [mine] } } }, "zcode", "c mc-hook.mjs");
  assert.equal(R.entryState(both, "zcode", "c mc-hook.mjs"), "ready");
  assert.deepEqual(R.withoutEntry(both, "zcode"), { hooks: { enabled: true, events: { Stop: [mine] } } });
});

await test("Codex's approval is read in both ways it writes it, for our line alone", () => {
  const f = "C:\\Users\\nina\\.codex\\hooks.json";
  const esc = f.replace(/\\/g, "\\\\");
  const place = { group: 1, at: 0 };
  const table = `model = "x"\n[hooks.state."${esc}:session_start:0:0"]\ntrusted_hash = "${HASH("a")}"\n[hooks.state."${esc}:session_start:1:0"]\ntrusted_hash = "${HASH("b")}"\n[other]\nenabled = false\n`;
  assert.deepEqual(R.codexSays(table, f, place), { off: false, hash: HASH("b") });
  assert.deepEqual(R.codexSays(`[hooks.state]\n'${f}:session_start:1:0' = { trusted_hash = "${HASH("c")}", enabled = false }\n`, f, place), { off: true, hash: HASH("c") });
  assert.deepEqual(R.codexSays(table, f, { group: 11, at: 0 }), { off: false, hash: null }); // 1:0 is not 11:0
  const project = `[hooks.state."C:\\\\work\\\\barn\\\\.codex\\\\hooks.json:session_start:1:0"]\ntrusted_hash = "${HASH("d")}"\n`;
  assert.deepEqual(R.codexSays(project, f, place), { off: false, hash: null }); // a project's own file, at the same place
  assert.deepEqual(R.codexSays("", f, place), { off: false, hash: null });
});

await test("off, as it is until the owner presses the switch: nothing is written anywhere", async () => {
  write(at(".codex", "config.toml"), 'model = "x"\n');
  fs.mkdirSync(at(".gemini", "tmp"), { recursive: true });
  fs.mkdirSync(at(".zcode", "cli", "db"), { recursive: true });
  await M.keepStartMemory();
  for (const f of [CODEX, GEMINI, ZCODE]) assert.equal(fs.existsSync(f), false, f);
  assert.deepEqual(await states(), { codex: "missing", gemini: "missing", zcode: "missing" });
});

await test("switched on: it goes in everywhere the program is, and Codex waits for the owner", async () => {
  write(SETTINGS, { startContext: false, startContextOthers: true }); // each switch for itself: Claude Code's may be off
  write(GEMINI, { ui: { theme: "Barn" } });
  await M.keepStartMemory();
  assert.equal(read(CODEX).hooks.SessionStart[0].hooks[0].command, CMD("codex"));
  assert.equal(read(ZCODE).hooks.events.SessionStart[0].hooks[0].command, CMD("zcode"));
  assert.equal(read(GEMINI).ui.theme, "Barn");
  assert.ok(fs.existsSync(`${GEMINI}.mc-backup`), "the owner's file is kept once before the first change");
  assert.deepEqual(await states(), { codex: "approve", gemini: "ready", zcode: "ready" });
  assert.equal(fs.readFileSync(at(".codex", "config.toml"), "utf8"), 'model = "x"\n', "Codex's own file, where approvals stand, is never written");
});

await test("approved in Codex: ready; our line changed since: to be approved again", async () => {
  const key = `${CODEX}:session_start:0:0`;
  const approve = (h) => write(at(".codex", "config.toml"), `model = "x"\n[hooks.state.'${key}']\ntrusted_hash = "${h}"\n`);
  approve(HASH("a"));
  assert.equal((await states()).codex, "ready");
  const j = read(CODEX);
  j.hooks.SessionStart[0].hooks[0].command = 'node "D:/old/scripts/mc-hook.mjs" context codex'; // the app's folder was moved
  write(CODEX, j);
  assert.equal((await states()).codex, "outdated");
  await M.keepStartMemory();
  assert.equal(read(CODEX).hooks.SessionStart[0].hooks[0].command, CMD("codex"));
  assert.equal((await states()).codex, "approve");
  approve(HASH("b"));
  assert.equal((await states()).codex, "ready");
});

await test("a settings file that can't be read stays as it is, and is said", async () => {
  const was = fs.readFileSync(GEMINI, "utf8");
  const broken = '{ // mine\n "ui": {},\n}';
  write(GEMINI, broken);
  await M.keepStartMemory();
  assert.equal(fs.readFileSync(GEMINI, "utf8"), broken);
  assert.equal((await states()).gemini, "unreadable");
  write(GEMINI, was);
});

await test("a switch that can't be read right now takes nothing out", async () => {
  write(SETTINGS, '{ "startContext": tr'); // half arrived
  const was = fs.readFileSync(CODEX, "utf8");
  await M.keepStartMemory();
  assert.equal(fs.readFileSync(CODEX, "utf8"), was);
  write(SETTINGS, { startContext: true, startContextOthers: true });
});

await test("a vault that isn't there right now takes nothing out either", async () => {
  const dir = path.dirname(SETTINGS);
  fs.renameSync(dir, `${dir}-away`);
  await M.keepStartMemory();
  assert.ok(fs.existsSync(CODEX));
  fs.renameSync(`${dir}-away`, dir);
});

await test("an approval at our place counts only for our line: not one of an entry that stood there before, and ours again when it comes back unchanged", async () => {
  const toml = (...l) => write(at(".codex", "config.toml"), `model = "x"\n${l.map(([g, h]) => `[hooks.state.'${CODEX}:session_start:${g}:0']\ntrusted_hash = "${h}"\n`).join("")}`);
  const sw = async (on) => (write(SETTINGS, { startContext: true, startContextOthers: on }), await M.keepStartMemory());
  toml([0, HASH("c")]);
  assert.equal((await states()).codex, "ready");
  const mine = { hooks: [{ type: "command", command: "echo hay" }] };
  const j = read(CODEX);
  j.hooks.SessionStart.push(mine);
  write(CODEX, j);
  toml([0, HASH("c")], [1, HASH("d")]);
  await sw(false);
  assert.deepEqual(read(CODEX).hooks.SessionStart[1], mine, "the owner's own stays at its place");
  await sw(true);
  assert.equal((await states()).codex, "ready", "the same line at the same place: Codex knows it");
  await sw(false);
  write(CODEX, { hooks: { SessionStart: [] } });
  toml([0, HASH("e")]); // one of the owner's stood there and is gone
  await sw(true);
  assert.equal((await states()).codex, "approve", "that approval was for another");
  toml([0, HASH("f")]);
  assert.equal((await states()).codex, "ready");
});

await test("the page says it a program at a time, and which machines wait for the owner", async () => {
  far.splice(0, far.length, { host: "K", label: "Kitchen PC", startMemory: { codex: "ready", gemini: "none", zcode: "none", other: "x" } }, { host: "A", label: "Attic PC", startMemory: { codex: "odd", gemini: "missing" } }, { host: "S", label: "Shed PC" });
  write(at(".codex", "config.toml"), 'model = "x"\n');
  fresh();
  const v = await M.startMemoryView();
  assert.deepEqual(v.waiting, ["Office PC"]);
  assert.deepEqual(v.lines.map((l) => `${l.label}: ${l.says}`), ["Codex: told on Kitchen PC; waits for your approval on Office PC", "Gemini CLI: told on Office PC; within ten minutes on Attic PC", "ZCode: told on Office PC"]);
  assert.deepEqual(v.lines.map((l) => l.yours), [true, false, false]);
});

await test("a program nobody has gets no line; switched off says only where it is", () => {
  const ms = [{ label: "Office PC", states: { codex: "missing", gemini: "none" } }, { label: "Shed PC" }];
  assert.deepEqual(R.memoryLines(ms, false).map((l) => [l.label, l.says]), [["Codex", "on Office PC"]]);
});

await test("switched off: out again; a file that held nothing but ours goes, the owner's stays", async () => {
  write(SETTINGS, { startContext: true, startContextOthers: false });
  assert.ok(fs.existsSync(`${CODEX}.mc-backup`), "a copy from when our line was changed");
  write(`${CODEX}.mc-backup`, R.withEntry({}, "codex", "old mc-hook.mjs"));
  await M.keepStartMemory();
  assert.deepEqual([fs.existsSync(CODEX), fs.existsSync(`${CODEX}.mc-backup`)], [false, false], "no trace: the copy held only ours too");
  assert.equal(fs.existsSync(ZCODE), false);
  assert.deepEqual(read(GEMINI), { ui: { theme: "Barn" } });
  await M.keepStartMemory(); // and again: nothing to do
  assert.deepEqual(read(GEMINI), { ui: { theme: "Barn" } });
});

await test("Antigravity's folder alone is no Gemini CLI", async () => {
  fs.rmSync(at(".gemini"), { recursive: true });
  fs.mkdirSync(at(".gemini", "antigravity"), { recursive: true });
  assert.equal((await states()).gemini, "none");
});

// ─── what a session is told: the real script, with what each program hands it ───

const asked = [];
const srv = http.createServer((q, r) => {
  asked.push(q.url);
  r.setHeader("content-type", "application/json");
  r.end(JSON.stringify({ text: "Daedalus memory: the roof is done." }));
});
await new Promise((res) => srv.listen(0, "127.0.0.1", res));
const hook = path.join(process.cwd(), "scripts", "mc-hook.mjs");
fs.writeFileSync(hook, fs.readFileSync(path.join(repo, "scripts", "mc-hook.mjs"), "utf8").replaceAll("http://127.0.0.1:3000", `http://127.0.0.1:${srv.address().port}`));
const run = (id, input, env = {}) =>
  new Promise((res) => {
    const p = spawn(process.execPath, [hook, "context", ...(id ? [id] : [])], { env: { ...process.env, ...env } });
    let out = "";
    p.stdout.on("data", (c) => (out += c));
    p.on("close", (code) => res({ code, out }));
    p.stdin.end(typeof input === "string" ? input : JSON.stringify(input));
  });
// as the real programs sent them on 1 January 2027
const SENT = {
  codex: { session_id: "01a2-c", transcript_path: null, cwd: "C:\\work\\barn", hook_event_name: "SessionStart", model: "m", permission_mode: "default", source: "startup" },
  gemini: { session_id: "a650-g", transcript_path: "x", cwd: "C:\\work\\barn", hook_event_name: "SessionStart", timestamp: "2027-01-01T18:20:54.849Z", source: "startup" },
  zcode: { cwd: "C:\\work\\barn", hookEventName: "SessionStart", mode: "plan", sessionId: "sess_z", source: "startup", hook_event_name: "SessionStart", session_id: "sess_z" },
};
await test("each program's new session gets the memory in the shape all three read, and says who it is", async () => {
  for (const id of ["codex", "gemini", "zcode", ""]) {
    asked.length = 0;
    const r = await run(id, SENT[id || "codex"]);
    assert.equal(r.code, 0);
    assert.deepEqual(JSON.parse(r.out), { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "Daedalus memory: the roof is done." } }, id);
    const q = new URL(asked[0], "http://x").searchParams;
    assert.deepEqual([q.get("cwd"), q.get("program"), q.get("session")], ["C:\\work\\barn", id || null, SENT[id || "codex"].session_id]);
  }
});

await test("one that is taken up again, and Daedalus's own runs, are told nothing and cost nothing", async () => {
  for (const source of ["resume", "compact", "fork"]) assert.deepEqual(await run("codex", { ...SENT.codex, source }), { code: 0, out: "" }, source);
  assert.deepEqual(await run("gemini", SENT.gemini, { MC_HEADLESS: "1" }), { code: 0, out: "" });
  assert.deepEqual(await run("codex", "nonsense"), { code: 0, out: "" });
  assert.equal(asked.length, 1, "only the last one of before asked");
});

await test("Daedalus isn't running: the session starts as usual", async () => {
  await new Promise((res) => (srv.closeAllConnections(), srv.close(res)));
  assert.deepEqual(await run("zcode", SENT.zcode), { code: 0, out: "" });
});

await test("the words: no mention of a tool those programs don't have, and the time a session last asked is kept", async () => {
  const C = await import(pathToFileURL(path.join(repo, "lib/sessionContextRules.ts")).href);
  const o = { cwd: "C:\\work\\barn", project: "barn", page: null, rows: [{ key: "k", id: "i", title: "Roof", project: "barn", updatedAt: 1e12, userTurns: 2, machine: "Office PC", note: { summary: "The roof is done.", done: [], open: [], outcome: "done" } }] };
  assert.match(C.buildContext(o), /"ask" tool/);
  assert.doesNotMatch(C.buildContext({ ...o, ask: false }), /"ask" tool/);
  await M.noteAsked("codex", false);
  await M.noteAsked("gemini", true);
  const k = read(path.join(process.cwd(), "data", "start-memory.json"));
  assert.equal(k.asked.gemini.told, true);
  assert.equal(k.asked.codex.told, false, "what was kept before is still there");
});

console.log(`\n${n} passed`);
