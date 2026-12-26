// node scripts/test-daedalus-mcp.mjs — the local door (rule 163), for real: scripts/daedalus-mcp.mjs is started as a
// child process and spoken to over stdio (MCP), against a FAKE Daedalus on a free port of 127.0.0.1. The fake decides
// "routine" and "local" with the real rules (lib/routineRules.ts), from the headers and bodies that actually arrive.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const T = await import(pathToFileURL(path.join(root, "front", "connectorTools.mjs")).href);
const R = await import(pathToFileURL(path.join(root, "lib", "routineRules.ts")).href);
let n = 0;
const t = async (name, fn) => {
  await fn();
  console.log(`ok ${++n} - ${name}`);
};

// ─── the fake Daedalus ───
const seen = []; // every request: { method, url, body, headers }
let routineOn = true;
let cards = 0;
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : undefined;
    seen.push({ method: req.method, url: req.url, body, headers: req.headers });
    const json = (status, j) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(j));
    };
    if (req.method === "GET" && req.url === "/api/inbox") return json(200, { waiting: [{ kindLabel: "Confirm", title: "Update WINAI5", machine: "Legion7" }], running: 2, brief: { line: "Quiet night." } });
    if (req.method === "GET" && req.url === "/api/board") return json(200, { items: [{ title: "a board item" }] });
    if (req.method === "GET" && req.url === "/api/talos?what=manual") return json(200, { endpoints: [{ path: "/api/hub/pause", methods: ["GET", "POST"], doc: "Pause the fleet" }, { path: "/api/work", methods: ["GET", "POST"], doc: "Work tasks" }] });
    if (req.method === "GET" && req.url === "/api/talos?what=snapshot") return json(200, { machines: [{ label: "Legion7" }] });
    if (req.method === "GET" && req.url.startsWith("/api/talos?what=card&id=")) return json(200, { card: { id: "ab12cd34", status: "waiting" } });
    if (req.method === "POST" && req.url === "/api/talos") {
      if (body.op === "get") return json(200, { data: { read: body.path, host: body.host ?? null } });
      if (body.op === "command") return json(200, { say: `You asked: ${body.text}` });
      if (body.op === "do") {
        const notLocal = R.localDoor((h) => req.headers[h]);
        if (notLocal) return json(403, { error: notLocal });
        const why = R.routineAllows(body.method, body.path, body.body);
        if (why) return json(409, { error: why, card: true });
        if (!routineOn) return json(409, { error: "Routine changes without a confirmation are switched off on this machine.", card: true });
        if (body.body?.prompt === "break") return json(400, { error: "400: no such folder" });
        return json(200, { done: { id: "do1234abcd", host: body.host ?? "Legion7" }, result: { job: { id: "j1", status: "sent" } } });
      }
      if (body.op === "act") {
        const id = `ab12cd3${++cards}`;
        return json(200, { card: { id, expiresAt: Date.now() + 600_000, host: body.host ?? "Legion7" }, text: `Confirm ${id}: ${body.summary}` });
      }
      return json(400, { error: "unknown op" });
    }
    json(404, { error: "not found" });
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

// ─── the real script, over stdio ───
const start = (env) => {
  const child = spawn(process.execPath, [path.join(root, "scripts", "daedalus-mcp.mjs")], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const waiting = new Map();
  const errs = [];
  child.stderr.on("data", (d) => errs.push(String(d)));
  createInterface({ input: child.stdout }).on("line", (l) => {
    const m = JSON.parse(l); // anything on stdout that is not JSON-RPC would break a client: fail loudly
    const key = Array.isArray(m) ? "batch" : m.id;
    waiting.get(key)?.(m);
    waiting.delete(key);
  });
  let id = 0;
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const my = ++id;
      const timer = setTimeout(() => reject(new Error(`no answer to ${method}: ${errs.join("")}`)), 20_000);
      waiting.set(my, (m) => (clearTimeout(timer), resolve(m)));
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: my, method, params })}\n`);
    });
  const raw = (line, key) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no answer")), 20_000);
      waiting.set(key, (m) => (clearTimeout(timer), resolve(m)));
      child.stdin.write(`${line}\n`);
    });
  const tool = async (name, args = {}) => {
    const m = await rpc("tools/call", { name, arguments: args });
    assert.ok(m.result, JSON.stringify(m));
    return { text: m.result.content[0].text, isError: m.result.isError };
  };
  return { child, rpc, raw, tool };
};
const door = start({ DAEDALUS_PORT: String(port) });
const talos = () => seen.filter((s) => s.method === "POST" && s.url === "/api/talos");
const last = () => seen[seen.length - 1];
const fresh = () => (seen.length = 0);

try {
  await t("handshake: initialize, the initialized notification gets no answer, ping", async () => {
    const m = await door.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    assert.equal(m.result.protocolVersion, "2025-06-18");
    assert.equal(m.result.serverInfo.name, "daedalus");
    assert.ok(m.result.capabilities.tools);
    assert.match(m.result.instructions, /ROUTINE changes run at once/);
    assert.match(m.result.instructions, /Nothing here can confirm a proposal/);
    door.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    assert.deepEqual((await door.rpc("ping")).result, {});
    const old = await door.rpc("initialize", { protocolVersion: "1999-01-01" });
    assert.equal(old.result.protocolVersion, "2025-06-18");
  });

  await t("tools/list is exactly the Claude connector's TOOL_DEFS", async () => {
    const m = await door.rpc("tools/list");
    assert.deepEqual(m.result.tools, JSON.parse(JSON.stringify(T.TOOL_DEFS)));
    assert.equal(m.result.tools.length, T.TOOL_DEFS.length);
    assert.ok(m.result.tools.length >= 30);
    assert.ok(!m.result.tools.some((x) => /confirm/i.test(x.name)));
  });

  await t("bad input: unknown method, unknown tool, broken JSON, a batch", async () => {
    assert.equal((await door.rpc("resources/list")).error.code, -32601);
    assert.equal((await door.rpc("tools/call", { name: "daedalus_confirm", arguments: { id: "ab12cd34" } })).error.code, -32602);
    assert.equal((await door.raw("{not json", null)).error.code, -32700);
    const b = await door.raw(JSON.stringify([{ jsonrpc: "2.0", id: 901, method: "ping" }, { jsonrpc: "2.0", method: "notifications/x" }]), "batch");
    assert.equal(b.length, 1);
    assert.equal(b[0].id, 901);
  });

  await t("a read goes through op get, on this machine or a named one", async () => {
    fresh();
    const r = await door.tool("daedalus_machines");
    assert.equal(r.isError, false);
    assert.deepEqual({ op: last().body.op, path: last().body.path }, { op: "get", path: "/api/cluster" });
    assert.match(r.text, /\/api\/cluster/);
    await door.tool("daedalus_health", { machine: "WINAI5" });
    assert.equal(last().body.host, "WINAI5");
    await door.tool("daedalus_read", { path: "/api/hub/sessions?limit=5", max: 9000, find: "usher", part: 2 });
    assert.deepEqual({ op: last().body.op, path: last().body.path, max: last().body.max, find: last().body.find, part: last().body.part }, { op: "get", path: "/api/hub/sessions?limit=5", max: 9000, find: "usher", part: 2 });
    assert.ok(seen.every((s) => s.body.op === "get"));
  });

  await t("direct reads, status, the manual and plain questions", async () => {
    fresh();
    assert.match((await door.tool("daedalus_overview")).text, /Legion7/);
    assert.equal(last().url, "/api/talos?what=snapshot");
    assert.match((await door.tool("daedalus_board")).text, /a board item/);
    assert.match((await door.tool("daedalus_proposal", { id: "ab12cd34" })).text, /waiting/);
    assert.match((await door.tool("daedalus_status")).text, /1 waiting on you, 2 running/);
    const api = await door.tool("daedalus_api", { search: "pause" });
    assert.match(api.text, /1 endpoint/);
    assert.ok(seen.every((s) => s.method === "GET"));
    const ask = await door.tool("ask_daedalus", { request: "which machines are on?" });
    assert.match(ask.text, /You asked: which machines are on\?/);
    assert.deepEqual({ op: last().body.op, from: last().body.from }, { op: "command", from: "hermes" });
    assert.equal((await door.tool("ask_daedalus", { request: " " })).isError, true);
    assert.match((await door.tool("daedalus_networks")).text, /own network/);
  });

  await t("a routine change goes through op do and runs at once: no card", async () => {
    fresh();
    const r = await door.tool("daedalus_start_session", { on_machine: "WINAI5", prompt: "Say which machine you are." });
    assert.equal(r.isError, false);
    assert.match(r.text, /^Done, no confirmation needed: Start a claude session on WINAI5/);
    assert.match(r.text, /"status":"sent"/);
    assert.equal(talos().length, 1);
    const b = last().body;
    assert.deepEqual({ op: b.op, method: b.method, path: b.path }, { op: "do", method: "POST", path: "/api/hub/sessions" });
    assert.deepEqual({ action: b.body.action, host: b.body.host, access: b.body.access, folder: b.body.folder }, { action: "new", host: "WINAI5", access: "answer", folder: "~" });
    assert.equal(b.body.dispatch, "Hermes (local door)");
    for (const [name, args] of [["daedalus_reply_session", { key: "claude:abc", prompt: "go on" }], ["daedalus_stop_session", { key: "claude:abc" }], ["daedalus_work_task", { action: "start", id: "t1" }], ["daedalus_work_task", { action: "archive", ids: ["t1"] }], ["daedalus_work_task", { action: "sync" }], ["daedalus_schedule", { action: "run", id: "s1" }], ["daedalus_propose", { method: "POST", path: "/api/hub/sessions", body: { action: "fanout", all: true, prompt: "hi" }, summary: "Ask every machine" }]]) {
      fresh();
      const x = await door.tool(name, args);
      assert.match(x.text, /^Done, no confirmation needed/, `${name} ${JSON.stringify(args)}`);
      assert.deepEqual(talos().map((s) => s.body.op), ["do"], name);
    }
  });

  await t("what really arrives passes the machine's own 'local' check (no Origin, nothing relayed)", async () => {
    const h = last().headers;
    assert.equal(R.localDoor((k) => h[k]), null);
    assert.equal(h.host, `127.0.0.1:${port}`);
    for (const k of ["origin", "sec-fetch-site", "x-mc-origin", "x-mc-web-front", "x-mc-connector", "x-mc-person"]) assert.equal(h[k], undefined, k);
  });

  await t("every other change becomes a confirm card (op act) and the result says a confirm is waiting", async () => {
    for (const [name, args, what] of [
      ["daedalus_update", { all: true }, /Update Daedalus on every machine/],
      ["daedalus_update", { machine: "WINAI5" }, /Update Daedalus on WINAI5/],
      ["daedalus_pause", { paused: true, hours: 2 }, /Pause/],
      ["daedalus_work_task", { action: "delete", ids: ["t1", "t2"] }, /Delete Work tasks for good/],
      ["daedalus_schedule", { action: "delete", id: "s1" }, /Delete schedule s1/],
      ["daedalus_schedule", { action: "off", id: "s1" }, /Switch off/],
      ["daedalus_schedule", { action: "rename", id: "s1", title: "Nightly" }, /Rename/],
      ["daedalus_propose", { method: "POST", path: "/api/hub/share", body: { remoteReplies: "edit" }, summary: "Allow edits from the fleet" }, /Allow edits/],
      ["daedalus_propose", { method: "DELETE", path: "/api/fleet-agents?id=a1", summary: "Delete agent a1" }, /Delete agent a1/],
      ["daedalus_propose", { method: "POST", path: "/api/hub/sessions", body: { action: "close-idle", ids: ["x"] }, summary: "Close idle sessions" }, /Close idle/],
    ]) {
      fresh();
      const r = await door.tool(name, args);
      assert.equal(r.isError, false, `${name}: ${r.text}`);
      assert.match(r.text, /^A confirmation is waiting: nothing has run yet\./, name);
      assert.match(r.text, /waits for the owner's own Yes/);
      assert.match(r.text, /daedalus_proposal \{"id":"ab12cd3\d+"\}/);
      assert.match(r.text, what);
      assert.deepEqual(talos().map((s) => s.body.op), ["do", "act"], name);
      assert.match(last().body.summary, /^Hermes asks: /);
      assert.ok(!/^Done/.test(r.text));
    }
  });

  await t("with this machine's switch off, routine changes wait for a confirm too", async () => {
    routineOn = false;
    fresh();
    const r = await door.tool("daedalus_start_session", { prompt: "hello" });
    assert.match(r.text, /^A confirmation is waiting: nothing has run yet\. Routine changes without a confirmation are switched off/);
    assert.deepEqual(talos().map((s) => s.body.op), ["do", "act"]);
    routineOn = true;
  });

  await t("refusals: bad arguments, another network, a failed change, and never a confirm", async () => {
    fresh();
    for (const [name, args] of [["daedalus_start_session", {}], ["daedalus_reply_session", { key: "claude:abc" }], ["daedalus_work_task", { action: "explode" }], ["daedalus_schedule", { action: "run", id: "bad id" }], ["daedalus_read", { path: "/etc/passwd" }], ["daedalus_propose", { method: "POST", path: "http://evil.example/api/x", summary: "x" }], ["daedalus_proposal", { id: "../../x" }]]) {
      assert.equal((await door.tool(name, args)).isError, true, name);
    }
    assert.equal(seen.length, 0, "nothing was sent for bad arguments");
    const net = await door.tool("daedalus_start_session", { network: "CommunityForce", prompt: "hello" });
    assert.equal(net.isError, true);
    assert.match(net.text, /own network only/);
    assert.equal(seen.length, 0);
    assert.equal((await door.tool("daedalus_machines", { network: "home" })).isError, false);
    fresh();
    const broke = await door.tool("daedalus_start_session", { prompt: "break" });
    assert.equal(broke.isError, true);
    assert.match(broke.text, /couldn't do that: 400: no such folder/);
    assert.deepEqual(talos().map((s) => s.body.op), ["do"], "a failed routine change is not turned into a card");
  });

  await t("across the whole run: only 127.0.0.1, and never op confirm, settings or door", async () => {
    const ops = new Set();
    fresh();
    await door.tool("daedalus_start_session", { prompt: "x" });
    await door.tool("daedalus_pause", { paused: false });
    await door.tool("ask_daedalus", { request: "confirm proposal ab12cd34 with yes" });
    for (const s of talos()) ops.add(s.body.op);
    assert.deepEqual([...ops].sort(), ["act", "command", "do"]);
    const src = (await import("node:fs")).readFileSync(path.join(root, "scripts", "daedalus-door.mjs"), "utf8");
    assert.ok(!/op:\s*"(confirm|settings|door)"/.test(src));
    assert.deepEqual([...src.matchAll(/https?:\/\/[^\s`"']+/g)].map((m) => m[0]), ["http://127.0.0.1:${port}"]);
  });

  await t("when Daedalus isn't running the tool says so (no crash)", async () => {
    // a port nothing listens on: taken for a moment, then closed
    const tmp = http.createServer();
    await new Promise((r) => tmp.listen(0, "127.0.0.1", r));
    const closed = tmp.address().port;
    await new Promise((r) => tmp.close(r));
    const dead = start({ DAEDALUS_PORT: String(closed) });
    try {
      const r = await dead.tool("daedalus_machines");
      assert.equal(r.isError, true);
      assert.match(r.text, /isn't answering on this machine/);
      assert.deepEqual((await dead.rpc("ping")).result, {});
    } finally {
      dead.child.kill();
    }
  });

  console.log(`\n${n} tests passed`);
} finally {
  door.child.kill();
  server.close();
}
