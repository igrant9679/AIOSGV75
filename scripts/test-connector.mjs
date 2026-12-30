// node scripts/test-connector.mjs — the Claude connector (rule 142), for real: the web front runs on a free port
// (pages off), a fake machine connects, and a fake Claude registers, signs in with a faked passkey session, swaps the
// code (PKCE), and calls the MCP tools. Plus the pure parts of front/connector.mjs and lib/webFrontRules.ts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const C = await import(pathToFileURL(path.join(root, "front", "connector.mjs")).href);
const T = await import(pathToFileURL(path.join(root, "front", "connectorTools.mjs")).href);
const R = await import(pathToFileURL(path.join(root, "lib", "webFrontRules.ts")).href);
let n = 0;
const t = async (name, fn) => {
  await fn();
  console.log(`ok ${++n} - ${name}`);
};

// ─── pure parts ───
await t("only Claude's callbacks and loopback may receive a code", () => {
  for (const ok of ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback", "http://localhost:4567/callback", "http://127.0.0.1:9000/cb"]) assert.ok(C.redirectOk(ok), ok);
  for (const bad of ["https://evil.com/cb", "http://claude.ai/api/mcp/auth_callback", "https://claude.ai.evil.com/cb", "https://user:pw@claude.ai/cb", "javascript:alert(1)", "https://claude.ai/cb#x", ""]) assert.ok(!C.redirectOk(bad), bad);
});
await t("PKCE S256 is checked", () => {
  const v = crypto.randomBytes(32).toString("base64url");
  const ch = crypto.createHash("sha256").update(v).digest("base64url");
  assert.ok(C.pkceOk(v, ch));
  assert.ok(!C.pkceOk(v + "x", ch));
  assert.ok(!C.pkceOk("short", ch));
});
await t("signed values can't be forged, swapped between kinds or used after they expire", () => {
  const S = C.signer("s".repeat(40));
  const v = S.make("at", { c: "abc", x: Date.now() + 1000 });
  assert.equal(S.read("at", v).c, "abc");
  assert.equal(S.read("rt", v), null);
  assert.equal(C.signer("t".repeat(40)).read("at", v), null);
  assert.equal(S.read("at", v.replace(/\.[^.]+$/, ".AAAA")), null);
  assert.equal(S.read("at", S.make("at", { x: Date.now() - 1 })), null);
});
await t("tool answers: a proposal says the owner must confirm it in Daedalus", () => {
  assert.equal(C.askText({ say: "Three machines are on." }), "Three machines are on.");
  const s = C.askText({ say: "I'll pause the fleet.", card: { id: "c1", text: "Pause every machine" } });
  assert.ok(s.includes("Pause every machine") && s.includes("can't be confirmed from here"));
  assert.ok(C.askText({ error: "boom" }).includes("boom"));
  const st = C.statusText({ brief: { line: "Quiet night." }, waiting: [{ kindLabel: "Question", title: "Which domain?", machine: "Legion7" }], running: 2 });
  assert.ok(st.includes("Quiet night.") && st.includes("1 waiting") && st.includes("Which domain? (Legion7)"));
});
await t("the machine lets the connector ask, read anything the front may read, and propose; never confirm (rule 162)", () => {
  const ok = [
    ["GET", "/api/inbox"], ["GET", "/api/board"], ["GET", "/api/talos?what=manual"], ["GET", "/api/talos?what=cards"], ["GET", "/api/talos?what=card&id=ab12"], ["GET", "/api/talos?what=snapshot"],
    ["POST", "/api/talos", { op: "command", text: "hi" }], ["POST", "/api/talos", { op: "ask", question: "hi" }],
    ["POST", "/api/talos", { op: "get", path: "/api/hub/sessions?limit=5" }], ["POST", "/api/talos", { op: "get", path: "/api/health", host: "IdrisLegion7" }],
    ["POST", "/api/talos", { op: "get", path: "/api/vault/notes?path=Agentic%20OS/Memory.md" }], ["POST", "/api/talos", { op: "get", path: "/api/registry" }],
    ["POST", "/api/talos", { op: "act", method: "POST", path: "/api/hub/pause", body: { paused: true }, summary: "Pause" }],
    ["POST", "/api/talos", { op: "act", method: "DELETE", path: "/api/schedules?id=x1", summary: "Delete a schedule" }],
    ["POST", "/api/talos", { op: "act", method: "POST", path: "/api/hub/sessions", body: { action: "new", prompt: "hi" }, summary: "Start", host: "WINAI5" }],
  ];
  for (const [m, p, b] of ok) assert.equal(R.connectorAllows(m, p, b), null, `${m} ${p} ${JSON.stringify(b ?? "")}`);
  const bad = [
    ["POST", "/api/talos", { op: "confirm", id: "c1", reply: "yes" }], ["POST", "/api/talos", { op: "settings", quiet: true }], ["POST", "/api/talos", { op: "command", text: "yes", id: "c1" }],
    ["GET", "/api/talos?what=settings"], ["GET", "/api/mail"], ["POST", "/api/hub/sessions", { action: "new" }], ["POST", "/api/inbox", { action: "test" }], ["GET", "/api/../web-front"],
    ["POST", "/api/talos", { op: "get", path: "/api/web-front" }], ["POST", "/api/talos", { op: "get", path: "/api/hermes/config" }], ["POST", "/api/talos", { op: "get", path: "/api/talos?what=settings" }],
    ["POST", "/api/talos", { op: "get", path: "/api/vault/notes?path=Agentic%20OS/Cluster/peer-key.txt" }], ["POST", "/api/talos", { op: "get", path: "/api/vault/notes?path=Agentic%20OS%5CCLUSTER%5Cpush.json" }],
    ["POST", "/api/talos", { op: "get", path: "/api/vault/notes?path=x/../Agentic%20OS/Cluster/a" }],
    ...["cluster::$INDEX_ALLOCATION/a", "Agentic OS/Cluster./a", " Cluster/a", "Cluster /a", "Agentic OS/./CLUSTER/a"].map((p) => ["POST", "/api/talos", { op: "get", path: `/api/vault/notes?path=${encodeURIComponent(p)}` }]), ["POST", "/api/talos", { op: "get", path: "https://evil.com/api/x" }],
    ["POST", "/api/talos", { op: "act", method: "POST", path: "/api/registry", body: {}, summary: "Add a key" }], ["POST", "/api/talos", { op: "act", method: "POST", path: "/api/glm", body: { action: "save" }, summary: "k" }],
    ["POST", "/api/talos", { op: "act", method: "POST", path: "/api/people", body: {}, summary: "Add someone" }], ["POST", "/api/talos", { op: "act", method: "POST", path: "/api/talos", body: { op: "confirm" }, summary: "x" }],
    ["POST", "/api/talos", { op: "act", method: "POST", path: "/api/hub/sessions", body: { action: "open" }, summary: "Open a window" }], ["POST", "/api/talos", { op: "act", method: "POST", path: "/api/hub/pause", body: {} }],
    ["POST", "/api/talos", { op: "act", method: "GET", path: "/api/hub/pause", summary: "x" }], ["POST", "/api/talos", { op: "get", path: "/api/health", host: "bad host/x" }], ["POST", "/api/web-front", { action: "x" }],
  ];
  for (const [m, p, b] of bad) assert.ok(R.connectorAllows(m, p, b), `should refuse ${m} ${p} ${JSON.stringify(b ?? "")}`);
});
await t("tools become reads, or proposals with a plain summary; bad arguments are refused", () => {
  assert.deepEqual(T.planTool("daedalus_health", { machine: "WINAI5" }), { read: ["/api/health", "WINAI5"] });
  assert.equal(T.planTool("daedalus_sessions", { words: "levelup", idle: "30d" }).read[0], "/api/inventory?q=levelup&idle=30d&limit=60&kind=sessions");
  // rule 233: what a reader wants of a long answer goes along with every read, and only when asked
  assert.deepEqual(T.planTool("daedalus_work", { find: " trial cap ", part: 3 }), { read: ["/api/work"], find: "trial cap", part: 3 });
  assert.deepEqual(T.planTool("daedalus_session_thread", { key: "claude:x", find: "Dec 14", machine: "WINAI5", part: 1 }), { read: ["/api/hub/conversation?key=claude%3Ax", "WINAI5"], find: "Dec 14" });
  assert.deepEqual(T.planTool("daedalus_read", { path: "/api/github", max: 9000, part: "2" }), { read: ["/api/github", undefined], max: 9000, part: 2 });
  assert.deepEqual(T.planTool("daedalus_proposal", { id: "ab12cd34", find: "x" }), { direct: "/api/talos?what=card&id=ab12cd34" });
  assert.deepEqual(T.planTool("daedalus_proposal", { id: "ab12cd34" }), { direct: "/api/talos?what=card&id=ab12cd34" });
  assert.throws(() => T.planTool("daedalus_proposal", { id: "../x" }));
  assert.throws(() => T.planTool("daedalus_read", { path: "https://evil.com" }));
  const st = T.planTool("daedalus_start_session", { on_machine: "IdrisLegion7", tool: "hermes", bot: "neon", folder: "C:/x", prompt: "Fix the build", access: "edit" }).act;
  assert.equal(st.path, "/api/hub/sessions");
  assert.equal(st.body.action, "new");
  assert.ok(st.summary.includes("hermes · neon") && st.summary.includes("IdrisLegion7") && st.summary.includes("may change files"));
  const re = (x) => T.planTool("daedalus_reply_session", { key: "claude:abc", prompt: "Use the blue one", ...x }).act.body;
  assert.deepEqual([re({}).whenFree, "nextStep" in re({})], [true, false]);
  assert.deepEqual([re({ at_next_step: true, when_free: false }).whenFree, re({ at_next_step: true }).nextStep], [true, true], "a session at work reads it between two steps (rule 293)");
  const up = T.planTool("daedalus_update", { machine: "WINAI5" }).act;
  assert.deepEqual(up.body, { action: "update", host: "WINAI5" });
  assert.deepEqual(T.planTool("daedalus_update", { all: true }).act.body, { action: "update-all" });
  assert.equal(T.planTool("daedalus_schedule", { action: "delete", id: "s1" }).act.path, "/api/schedules?id=s1");
  assert.deepEqual(T.planTool("daedalus_schedule", { action: "off", id: "s1" }).act.body, { id: "s1", enabled: false });
  assert.throws(() => T.planTool("daedalus_work_task", { action: "start" }));
  assert.throws(() => T.planTool("daedalus_pause", {}));
  assert.equal(T.planTool("nope", {}), null);
  const names = T.TOOL_DEFS.map((x) => x.name);
  assert.equal(new Set(names).size, names.length);
  for (const d of T.TOOL_DEFS) if (!["ask_daedalus", "daedalus_status", "daedalus_networks", "daedalus_api"].includes(d.name)) {
    let r;
    try {
      r = T.planTool(d.name, { id: "ab12", key: "claude:x", words: "w", path: "/api/x", prompt: "p", summary: "s", method: "POST", action: "sync", paused: true, all: true });
    } catch {
      r = "a known tool that refused these arguments";
    }
    assert.notEqual(r, null, d.name);
  }
  for (const d of T.TOOL_DEFS) assert.ok(d.annotations?.readOnlyHint === true || /owner's own Yes/.test(d.description) || d.name === "ask_daedalus", `${d.name}: a change must say it waits for the owner`);
});

// ─── for real ───
const RELAY_KEY = crypto.randomBytes(24).toString("hex");
const SESSION_SECRET = crypto.randomBytes(24).toString("hex");
const PORT = 19000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${PORT}`;
const front = spawn(process.execPath, [path.join(root, "front", "server.mjs")], { env: { ...process.env, MC_FRONT_HOLD_MS: "300", MC_RELAY_KEY: RELAY_KEY, SESSION_SECRET, PORT: String(PORT), FRONT_NO_NEXT: "1", PUBLIC_HOST: `127.0.0.1:${PORT}` }, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
front.stdout.on("data", (d) => (log += d));
front.stderr.on("data", (d) => (log += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 50 && !log.includes("listening"); i++) await sleep(100);

const cookie = (o) => {
  const body = Buffer.from(JSON.stringify({ exp: Date.now() + 3600e3, ...o })).toString("base64url");
  return `mcf=${body}.${crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url")}`;
};
function machine(hello) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/_front/relay`);
  const got = [];
  ws.onopen = () => ws.send(JSON.stringify({ t: "hello", key: RELAY_KEY, host: hello.label, mode: "full", passkeys: [], master: true, ...hello }));
  ws.onmessage = (ev) => {
    const f = JSON.parse(String(ev.data));
    if (f.t !== "req") return;
    got.push(f);
    const body = f.body ? JSON.parse(Buffer.from(f.body, "base64").toString()) : null;
    const answer = f.path === "/api/talos" ? (body.op === "get" ? { data: { from: hello.label, path: body.path, host: body.host ?? null } } : body.op === "act" ? { card: { id: "ab12cd34", host: hello.label }, text: `Confirm ab12cd34: ${body.summary}` } : /pause/i.test(body.text) ? { say: "I'll pause the fleet.", card: { id: "c9", text: "Pause every machine" } } : { say: `You asked: ${body.text}` }) : { brief: { line: "All quiet." }, waiting: [], running: 0 };
    ws.send(JSON.stringify({ t: "head", id: f.id, status: 200, headers: { "content-type": "application/json" } }));
    ws.send(JSON.stringify({ t: "chunk", id: f.id, data: Buffer.from(" " + JSON.stringify(answer)).toString("base64") }));
    ws.send(JSON.stringify({ t: "end", id: f.id }));
  };
  return { ws, got };
}
const CB = "https://claude.ai/api/mcp/auth_callback";
const verifier = crypto.randomBytes(32).toString("base64url");
const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
const formPost = (p, o, headers = {}) => fetch(base + p, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(o).toString() });
const rpc = (token, method, params, id = 1) => fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });

try {
  const old = machine({ label: "OldBox" }); // no connector capability
  await sleep(300);
  let clientId, tokens;
  await t("discovery: protected resource and authorization server metadata", async () => {
    const r = await fetch(`${base}/mcp`, { method: "POST", body: "{}" });
    assert.equal(r.status, 401);
    assert.ok(/resource_metadata=".*\/.well-known\/oauth-protected-resource"/.test(r.headers.get("www-authenticate")));
    const pr = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json();
    assert.equal(pr.resource, `${base}/mcp`);
    const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  });
  await t("registration refuses other sites' callbacks and accepts Claude's", async () => {
    const bad = await fetch(`${base}/_front/oauth/register`, { method: "POST", body: JSON.stringify({ redirect_uris: ["https://evil.com/cb"] }) });
    assert.equal(bad.status, 400);
    const ok = await fetch(`${base}/_front/oauth/register`, { method: "POST", body: JSON.stringify({ client_name: "Claude", redirect_uris: [CB] }) });
    assert.equal(ok.status, 201);
    clientId = (await ok.json()).client_id;
  });
  const q = new URLSearchParams({ response_type: "code", client_id: "", redirect_uri: CB, code_challenge: challenge, code_challenge_method: "S256", state: "st8" });
  let ticket;
  await t("authorize: no recent passkey → the sign-in page; an assistant can't connect; a fresh owner sign-in sees the consent", async () => {
    q.set("client_id", clientId);
    let r = await fetch(`${base}/_front/oauth/authorize?${q}`, { redirect: "manual" });
    assert.equal(r.status, 302);
    assert.ok(r.headers.get("location").startsWith("/_front/login#again=1&next="));
    r = await fetch(`${base}/_front/oauth/authorize?${q}`, { redirect: "manual", headers: { cookie: cookie({ a: Date.now() - 3600e3 }) } });
    assert.equal(r.status, 302, "an old passkey use is not enough");
    r = await fetch(`${base}/_front/oauth/authorize?${q}`, { headers: { cookie: cookie({ a: Date.now(), p: "sam" }) } });
    assert.equal(r.status, 403);
    const wrong = new URLSearchParams(q);
    wrong.set("redirect_uri", "http://localhost:1/cb");
    r = await fetch(`${base}/_front/oauth/authorize?${wrong}`, { redirect: "manual", headers: { cookie: cookie({ a: Date.now() }) } });
    assert.equal(r.status, 400, "a callback the client didn't register is never redirected to");
    r = await fetch(`${base}/_front/oauth/authorize?${q}`, { headers: { cookie: cookie({ a: Date.now() }) } });
    assert.equal(r.status, 200);
    ticket = /name="t" value="([^"]+)"/.exec(await r.text())[1];
  });
  let code;
  await t("approve: Cancel says access_denied; Allow returns a code with the state", async () => {
    let r = await formPost("/_front/oauth/approve", { t: ticket, yes: "0" }, { cookie: cookie({ a: Date.now() }) });
    assert.ok(r.headers.get("location").includes("error=access_denied"));
    r = await formPost("/_front/oauth/approve", { t: ticket, yes: "1" }, { cookie: cookie({ a: Date.now() }), origin: "https://evil.com" });
    assert.equal(r.status, 403, "another site can't press Allow");
    r = await formPost("/_front/oauth/approve", { t: ticket, yes: "1" }, { cookie: cookie({ a: Date.now() }) });
    const loc = new URL(r.headers.get("location"));
    assert.equal(loc.origin + loc.pathname, CB);
    assert.equal(loc.searchParams.get("state"), "st8");
    code = loc.searchParams.get("code");
  });
  await t("token: PKCE must match; a code works once; refresh works", async () => {
    let r = await formPost("/_front/oauth/token", { grant_type: "authorization_code", code, redirect_uri: CB, client_id: clientId, code_verifier: crypto.randomBytes(32).toString("base64url") });
    assert.equal(r.status, 400);
    r = await formPost("/_front/oauth/token", { grant_type: "authorization_code", code, redirect_uri: CB, client_id: clientId, code_verifier: verifier });
    assert.equal(r.status, 200);
    tokens = await r.json();
    r = await formPost("/_front/oauth/token", { grant_type: "authorization_code", code, redirect_uri: CB, client_id: clientId, code_verifier: verifier });
    assert.equal(r.status, 400, "used twice");
    r = await formPost("/_front/oauth/token", { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId });
    assert.equal(r.status, 200);
  });
  await t("MCP: initialize and tools/list", async () => {
    const init = await (await rpc(tokens.access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } })).json();
    assert.equal(init.result.protocolVersion, "2025-06-18");
    const n202 = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokens.access_token}` }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
    assert.equal(n202.status, 202);
    const list = await (await rpc(tokens.access_token, "tools/list", {})).json();
    assert.deepEqual(list.result.tools.map((x) => x.name), T.TOOL_DEFS.map((x) => x.name));
    assert.ok(list.result.tools.length >= 30);
  });
  await t("a machine on older code (no connector capability) is never sent a connector request", async () => {
    const r = await (await rpc(tokens.access_token, "tools/call", { name: "daedalus_status", arguments: {} })).json();
    assert.equal(r.result.isError, true);
    assert.ok(r.result.content[0].text.includes("older version"));
    assert.equal(old.got.length, 0);
  });
  const ENV_KEY = `mce_cf_${crypto.randomBytes(24).toString("base64url")}`;
  const box = machine({ label: "Legion7", connector: 1, connectorEpoch: 0, envs: [{ id: "cf", name: "CommunityForce", hash: crypto.createHash("sha256").update(ENV_KEY).digest("hex") }] });
  await sleep(300);
  const cf = machine({ label: "WIN-AI1", key: ENV_KEY, connector: 1 });
  await sleep(300);
  await t("ask_daedalus goes to the machine as a connector request; a change comes back as a proposal", async () => {
    let r = await (await rpc(tokens.access_token, "tools/call", { name: "ask_daedalus", arguments: { request: "how many machines are on?" } })).json();
    assert.equal(r.result.content[0].text, "You asked: how many machines are on?");
    const f = box.got.at(-1);
    assert.equal(f.connector, true);
    assert.equal(f.path, "/api/talos");
    assert.deepEqual(JSON.parse(Buffer.from(f.body, "base64").toString()), { op: "command", text: "how many machines are on?", screen: true });
    r = await (await rpc(tokens.access_token, "tools/call", { name: "ask_daedalus", arguments: { request: "pause the fleet" } })).json();
    assert.ok(r.result.content[0].text.includes("waiting for the owner's Yes"));
    r = await (await rpc(tokens.access_token, "tools/call", { name: "daedalus_status", arguments: {} })).json();
    assert.ok(r.result.content[0].text.includes("All quiet."));
    assert.equal(box.got.at(-1).method, "GET");
  });
  await t("a read goes as Talos's read door, with the machine named; a change comes back as a proposal (rule 162)", async () => {
    let r = await (await rpc(tokens.access_token, "tools/call", { name: "daedalus_health", arguments: { machine: "WINAI5" } })).json();
    assert.equal(r.result.isError, false);
    assert.deepEqual(JSON.parse(r.result.content[0].text), { from: "Legion7", path: "/api/health", host: "WINAI5" });
    r = await (await rpc(tokens.access_token, "tools/call", { name: "daedalus_pause", arguments: { paused: true, hours: 2 } })).json();
    const sent = JSON.parse(Buffer.from(box.got.at(-1).body, "base64").toString());
    assert.deepEqual(sent, { op: "act", method: "POST", path: "/api/hub/pause", body: { paused: true, hours: 2 }, summary: "Pause the network's background work for 2 h" });
    assert.ok(r.result.content[0].text.includes("waits for the owner's own Yes") && r.result.content[0].text.includes("ab12cd34"));
    r = await (await rpc(tokens.access_token, "tools/call", { name: "daedalus_networks", arguments: {} })).json();
    assert.ok(r.result.content[0].text.includes("Legion7") && r.result.content[0].text.includes("CommunityForce"));
  });
  await t("network picks a managed network's own machine; an unknown network is refused", async () => {
    let r = await (await rpc(tokens.access_token, "tools/call", { name: "daedalus_machines", arguments: { network: "CommunityForce" } })).json();
    assert.equal(r.result.isError, false, r.result.content[0].text);
    assert.equal(JSON.parse(r.result.content[0].text).from, "WIN-AI1");
    assert.equal(cf.got.at(-1).connector, true);
    r = await (await rpc(tokens.access_token, "tools/call", { name: "daedalus_machines", arguments: { network: "cf" } })).json();
    assert.equal(JSON.parse(r.result.content[0].text).from, "WIN-AI1");
    r = await (await rpc(tokens.access_token, "tools/call", { name: "daedalus_machines", arguments: { network: "Nowhere" } })).json();
    assert.equal(r.result.isError, true);
    assert.ok(r.result.content[0].text.includes("no network called"));
    r = await (await rpc(tokens.access_token, "tools/call", { name: "daedalus_machines", arguments: {} })).json();
    assert.equal(JSON.parse(r.result.content[0].text).from, "Legion7");
  });
  await t("Sign Claude out (a higher epoch from a machine) ends every token, refresh included", async () => {
    box.ws.send(JSON.stringify({ t: "status", master: true, mode: "full", connectorEpoch: 1 }));
    await sleep(200);
    assert.equal((await rpc(tokens.access_token, "tools/list", {})).status, 401);
    const r = await formPost("/_front/oauth/token", { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId });
    assert.equal(r.status, 400);
  });
  await t("after a restart of the front, with nobody there who knows which sign-ins are void: none is called void, none gets through (rule 283)", async () => {
    // a new sign-in, made after "Sign Claude out"
    const page = await (await fetch(`${base}/_front/oauth/authorize?${q}`, { headers: { cookie: cookie({ a: Date.now() }) } })).text();
    const yes = await formPost("/_front/oauth/approve", { t: /name="t" value="([^"]+)"/.exec(page)[1], yes: "1" }, { cookie: cookie({ a: Date.now() }) });
    const fresh = await (await formPost("/_front/oauth/token", { grant_type: "authorization_code", code: new URL(yes.headers.get("location")).searchParams.get("code"), redirect_uri: CB, client_id: clientId, code_verifier: verifier })).json();
    assert.equal((await rpc(fresh.access_token, "tools/list", {})).status, 200);
    box.ws.close();
    old.ws.close();
    await sleep(300);
    const refresh = () => formPost("/_front/oauth/token", { grant_type: "refresh_token", refresh_token: fresh.refresh_token, client_id: clientId });
    assert.equal((await rpc(fresh.access_token, "tools/list", {})).status, 503, "not 401: Claude would throw the sign-in away");
    assert.equal((await refresh()).status, 503);
    // an ended one, asked while nobody knows: the machine that comes back does, and it is not sent
    const ended = rpc(tokens.access_token, "tools/call", { name: "daedalus_machines", arguments: {} });
    await sleep(700);
    const back = machine({ label: "Legion7", connector: 1, connectorEpoch: 1 });
    const was = await ended;
    assert.equal(was.status, 200);
    assert.match((await was.json()).result.content[0].text, /was ended/);
    await sleep(200);
    assert.equal(back.got.length, 0, "an ended sign-in never reaches a machine");
    assert.equal((await rpc(fresh.access_token, "tools/list", {})).status, 200);
    assert.equal((await refresh()).status, 200);
  });
  await t("the pages' sign-in is untouched: /api without a session is still refused", async () => {
    assert.equal((await fetch(`${base}/api/board`)).status, 401);
    assert.equal((await fetch(`${base}/api/board`, { headers: { authorization: `Bearer ${tokens.access_token}` } })).status, 401);
  });
  console.log(`\n${n} passed`);
} catch (e) {
  console.error(e);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  front.kill();
  process.exit();
}
