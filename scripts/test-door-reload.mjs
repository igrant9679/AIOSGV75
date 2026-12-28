// node scripts/test-door-reload.mjs — rule 234: the program Hermes keeps running (scripts/daedalus-mcp.mjs) takes on an
// update's new tools by itself. The real files are copied to a temp folder, started as Hermes starts them, and changed
// under the running program.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-door-"));
const FILES = ["scripts/daedalus-mcp.mjs", "scripts/daedalus-door.mjs", "front/connector.mjs", "front/connectorTools.mjs"];
for (const d of ["scripts", "front", "data"]) fs.mkdirSync(path.join(dir, d));
for (const f of FILES) fs.copyFileSync(path.join(root, f), path.join(dir, f));
const TOOLS = path.join(dir, "front", "connectorTools.mjs");
const DOOR = path.join(dir, "scripts", "daedalus-door.mjs");
const RUNNING = path.join(dir, "data", "running-build.json");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** The program reads these files all the time: they change in one step (never half written), and a rename Windows refuses
 *  because the file is being read at that moment is tried again. */
const put = async (file, text) => {
  fs.writeFileSync(`${file}.new`, text);
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(`${file}.new`, file);
    } catch (e) {
      if (i >= 100 || !["EPERM", "EACCES", "EBUSY", "UNKNOWN"].includes(e.code)) throw e;
      await wait(10);
    }
  }
};
/** Daedalus was started (again): whatever is on disk now is what it serves. */
const serverStarted = () => put(RUNNING, `\uFEFF${JSON.stringify({ commit: "x", startedAt: Date.now() + 5 })}`);
const edit = async (file, from, to) => {
  const s = fs.readFileSync(file, "utf8");
  assert.ok(s.includes(from), from);
  await put(file, s.replace(from, to));
};

// a Daedalus that answers one path slowly
let release;
const server = http.createServer((req, res) => {
  const done = () => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ say: "slow answer" }));
  };
  if (req.method === "POST") release = done;
  else done();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

await serverStarted();
const child = spawn(process.execPath, [path.join(dir, "scripts", "daedalus-mcp.mjs")], { env: { ...process.env, DAEDALUS_PORT: String(server.address().port), DAEDALUS_DOOR_CHECK_MS: "60" }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
const told = [];
const errs = [];
const waiting = new Map();
child.stderr.on("data", (d) => errs.push(String(d)));
createInterface({ input: child.stdout }).on("line", (l) => {
  const m = JSON.parse(l); // anything else on stdout breaks a client
  if (m.id === undefined) told.push(m.method);
  else waiting.get(m.id)?.(m);
});
let id = 0;
const rpc = (method, params) =>
  new Promise((resolve, reject) => {
    const my = ++id;
    const t = setTimeout(() => reject(new Error(`no answer to ${method}: ${errs.join("")}`)), 15_000);
    waiting.set(my, (m) => (clearTimeout(t), resolve(m)));
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: my, method, params })}\n`);
  });
const until = async (what, f) => {
  for (let i = 0; i < 200; i++) {
    if (await f()) return;
    await wait(25);
  }
  assert.fail(`${what} never happened: ${errs.join("")}`);
};
const about = async (name) => (await rpc("tools/list")).result.tools.find((x) => x.name === name)?.description ?? "";
let n = 0;
const t0 = Date.now();
const ok = (name) => console.log(`ok ${++n} - ${name} (${Date.now() - t0} ms)`);

try {
  const hello = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } });
  assert.equal(hello.result.capabilities.tools.listChanged, true);
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  assert.ok(!(await about("daedalus_work")).includes("BRAND NEW"));
  ok("it says its tools can change");

  // the files of an update arrive minutes before the server that goes with them
  await wait(30);
  const was = fs.readFileSync(TOOLS, "utf8");
  const now = was.replace(/(name: "daedalus_work",[^]*?description: ")/, "$1BRAND NEW ");
  assert.ok(now !== was);
  await put(TOOLS, now);
  await wait(400);
  assert.ok(!(await about("daedalus_work")).includes("BRAND NEW"));
  assert.deepEqual(told, []);
  ok("new files alone change nothing: Daedalus isn't running them yet");

  // a question is being answered when the update is done
  const slow = rpc("tools/call", { name: "ask_daedalus", arguments: { request: "take your time" } });
  await until("the slow question", () => release);
  await serverStarted();
  await until("the notice", () => told.length);
  assert.deepEqual(told, ["notifications/tools/list_changed"]);
  assert.match(await about("daedalus_work"), /^BRAND NEW/);
  ok("once Daedalus runs them: the new tools, and Hermes is told, once");
  release();
  assert.match((await slow).result.content[0].text, /slow answer/);
  ok("the question under way was answered, not cut off");

  await wait(30);
  await edit(DOOR, "Daedalus (local door)", "Daedalus (second door)");
  await serverStarted();
  await until("the new code", async () => (await rpc("initialize", {})).result.serverInfo.title === "Daedalus (second door)");
  assert.equal(told.length, 1);
  ok("other code changes are taken on too, without telling Hermes anything");

  await wait(30);
  await edit(TOOLS, "export const TOOL_DEFS", "export const export TOOL_DEFS");
  await serverStarted();
  await until("the complaint", () => errs.join("").includes("the old ones stay"));
  const before = errs.length;
  await wait(400);
  assert.equal(errs.length, before, "a broken file is not tried again and again");
  assert.match(await about("daedalus_work"), /^BRAND NEW/);
  ok("files that don't load leave the working tools in place");

  await wait(30);
  await edit(TOOLS, "export const export TOOL_DEFS", "export const TOOL_DEFS");
  await edit(TOOLS, "BRAND NEW", "NEWER");
  await serverStarted();
  await until("the repaired tools", async () => (await about("daedalus_work")).startsWith("NEWER"));
  ok("and they are taken on when they do");

  const ended = new Promise((r) => child.once("exit", r));
  child.stdin.end();
  assert.equal(await Promise.race([ended, new Promise((r) => setTimeout(r, 5_000, "still running").unref())]), 0);
  ok("it ends when Hermes does");
} finally {
  child.kill();
  server.closeAllConnections();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`\n${n} tests passed`);
