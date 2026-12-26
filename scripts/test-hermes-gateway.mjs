import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/hermesGatewayRules.ts: talking to Hermes's running gateway (rule 203).
// Run: node --experimental-strip-types scripts/test-hermes-gateway.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const r = await import(pathToFileURL(path.join(here, "..", "lib", "hermesGatewayRules.ts")).href);
const A = "a".repeat(40), B = "b".repeat(40);
const attach = (o = {}) => JSON.stringify({ state: "ready", url: "ws://127.0.0.1:9119/api/ws", protocols: ["hermes-gateway-v1", "hermes-gateway-ticket.abc-DEF_1"], client_code_sha: A, endpoint: { code_sha: B }, ...o });

// 1. only a ready gateway on this machine
assert.deepEqual(r.parseAttach(attach()), { url: "ws://127.0.0.1:9119/api/ws", protocols: ["hermes-gateway-v1", "hermes-gateway-ticket.abc-DEF_1"], running: B, installed: A });
assert.equal(r.parseAttach("A notice first\n" + attach()).running, B);
for (const bad of [{ state: "starting" }, { url: "ws://10.0.0.5:9119/api/ws" }, { url: "wss://example.com/api/ws" }, { url: "ws://a:b@127.0.0.1:9119/" }, { url: 5 }, { protocols: [] }, { protocols: ["ok", "not ok, really"] }, { protocols: "x" }]) assert.equal(r.parseAttach(attach(bad)), null, JSON.stringify(bad));
assert.equal(r.parseAttach("no gateway"), null);
assert.deepEqual(Object.keys(r.parseAttach(attach({ client_code_sha: "not a sha", endpoint: null }))).sort(), ["protocols", "url"]);

// 2. old code: only when both are known and differ
assert.equal(r.gatewayOutdated({ running: A, installed: B }), true);
assert.equal(r.gatewayOutdated({ running: A, installed: A }), false);
assert.equal(r.gatewayOutdated({ running: A, installed: A.slice(0, 10) }), false);
assert.equal(r.gatewayOutdated({ running: A }), false);
assert.equal(r.gatewayOutdated({}), false);

// 3. a restart: for a reason, at most once an hour
const now = 10_000_000_000;
assert.equal(r.restartDue({ outdated: false, now }), false);
assert.equal(r.restartDue({ outdated: true, now }), true);
assert.equal(r.restartDue({ outdated: true, lastRestart: now - 30 * 60_000, now }), false);
assert.equal(r.restartDue({ outdated: true, lastRestart: now - 61 * 60_000, now }), true);
assert.equal(r.restartDue({ outdated: false, brokenAt: now - 1000, now }), true);
assert.equal(r.restartDue({ outdated: false, brokenAt: now - 3 * 3_600_000, lastRestart: now - 2 * 3_600_000, now }), false); // that restart already answered it
assert.equal(r.gatewayBroken({ code: -32603 }), true);
assert.equal(r.gatewayBroken({ code: 4001 }), false);
assert.equal(r.gatewayBroken(undefined), false);

// rule 209: opening a session again without the effort is only for a plain refusal: nothing was opened
assert.equal(r.openRefused({ code: 4001 }), true);
assert.equal(r.openRefused({ code: -32602 }), true);
for (const e of [undefined, {}, { code: "4001" }, { code: -1 }, { code: -2 }, { code: -32603 }]) assert.equal(r.openRefused(e), false, JSON.stringify(e));

// 4. frames: answers, events, requests; anything else is ignored
assert.deepEqual(r.readFrame('{"jsonrpc":"2.0","id":3,"result":{"a":1}}'), { kind: "answer", id: 3, result: { a: 1 } });
assert.deepEqual(r.readFrame('{"jsonrpc":"2.0","id":3,"error":{"code":4001,"message":"no"}}'), { kind: "answer", id: 3, error: { code: 4001, message: "no" } });
assert.deepEqual(r.readFrame('{"method":"event","params":{"type":"message.delta","session_id":"local-1","payload":{"text":"hi"}}}'), { kind: "event", type: "message.delta", sessionId: "local-1", payload: { text: "hi" } });
assert.deepEqual(r.readFrame('{"id":"q1","method":"approval.request","params":{}}'), { kind: "request", id: "q1", method: "approval.request" });
for (const x of ["", "nope", "null", "[]", '{"method":"ping"}', '{"id":"text-id","result":{}}']) assert.equal(r.readFrame(x).kind, "other", x);

// 5. nothing the gateway asks for is ever granted
const no = JSON.parse(r.refusal("q1"));
assert.equal(no.id, "q1");
assert.ok(no.error && !("result" in no));

// 6. steps, text and endings
assert.equal(r.stepOf({ name: "mcp_daedalus_daedalus_machines", context: "" }), "machines");
assert.equal(r.stepOf({ name: "web_search", context: "weather  Leesburg" }), "web search: weather Leesburg");
assert.equal(r.stepOf({}), null);
assert.equal(r.deltaOf({ text: "a" }) + r.deltaOf({ delta: "b" }) + r.deltaOf({}), "ab");
assert.deepEqual(r.finishOf({ status: "complete", text: " ok " }), { ok: true, text: "ok" });
assert.equal(r.finishOf({ status: "complete", text: "" }).ok, false);
assert.deepEqual(r.finishOf({ status: "error", text: "", error: "HTTP 402: no credit" }), { ok: false, text: "", error: "HTTP 402: no credit" });
assert.match(r.finishOf({ status: "interrupted", text: "half" }).error, /stopped/);

// 7. a conversation continues only with exactly the same tools
assert.equal(r.sameTools(["web", "mcp-daedalus"], ["mcp-daedalus", "web"]), true);
assert.equal(r.sameTools(["web", "terminal"], ["web"]), false);
assert.equal(r.sameTools(["web"], ["web", "file"]), false);
assert.equal(r.sameTools(undefined, []), false);
assert.deepEqual(r.launchTools({ info: { launch_request: { toolsets: ["web"] } } }), ["web"]);
assert.equal(r.launchTools({}), undefined);

// 8. the models a machine can use: signed-in providers only, the one in use first, names and prices only
const c = r.cleanModelChoices({
  providers: [
    { slug: "anthropic", name: "Anthropic", authenticated: true, models: ["claude-sonnet-5-6", "bad id!", "claude-sonnet-5-6"] },
    { slug: "openai", name: "OpenAI", authenticated: false, models: ["x"] },
    { slug: "nous", name: "Nous <b>Portal</b>", authenticated: true, is_current: true, api_key: "never", models: ["a/b:free", { id: "c/d" }], pricing: { "a/b:free": { input: "$0.00", output: "$0.00", free: true }, "c/d": { input: "2.00", output: "ask us" } } },
    { slug: "empty", name: "Empty", authenticated: true, models: [] },
    { slug: "bad slug", authenticated: true, models: ["x"] },
  ],
});
assert.deepEqual(c.map((p) => p.slug), ["nous", "anthropic"]);
assert.deepEqual(c[0].models, [{ id: "a/b:free", in: "$0.00", out: "$0.00", free: true }, { id: "c/d", in: "$2.00" }]);
assert.deepEqual(c[1].models, [{ id: "claude-sonnet-5-6" }]);
assert.ok(!JSON.stringify(c).includes("never") && !JSON.stringify(c).includes("<"));
assert.deepEqual(r.cleanModelChoices(null), []);

// 9. rule 234: the gateway still runs the program for Daedalus's tools from before an update
const GW = 100, SCRIPT = "C:\\Users\\me\\Mission Control\\scripts\\daedalus-mcp.mjs";
const list = (rows) => r.parseProcs(rows.map((x) => x.join("|")).join("\r\n") + "\r\nnoise\r\n");
const run = `"C:\\Program Files\\nodejs\\node.exe" c:/users/me/mission control/scripts/daedalus-mcp.mjs`;
const changed = 5_000;
assert.deepEqual(list([[7, 1, 10, ""], [8, 7, 20, run]]), [{ pid: 7, parent: 1, started: 10 }, { pid: 8, parent: 7, started: 20, command: run }]);
const old = (rows) => r.runsOldTools(list(rows), GW, SCRIPT, changed);
assert.equal(old([[GW, 1, 1000, ""], [200, GW, 2000, run]]), true);
assert.equal(old([[GW, 1, 1000, ""], [150, GW, 1500, ""], [200, 150, 2000, run]]), true, "through a launcher in between");
assert.equal(old([[GW, 1, 1000, ""], [200, GW, 6000, run]]), false, "started after the file changed: the new one");
assert.equal(old([[GW, 1, 1000, ""], [300, 1, 1200, ""], [200, 300, 2000, run]]), false, "somebody else's (a one-off hermes chat): a restart wouldn't touch it");
assert.equal(old([[GW, 1, 3000, ""], [200, GW, 2000, run]]), false, "a parent younger than its child is another program with a reused number");
assert.equal(old([[GW, 1, 1000, ""], [200, GW, 2000, run.replace("mission control", "elsewhere")]]), false, "another copy of Daedalus");
assert.equal(old([[200, 201, 2000, run], [201, 200, 2000, ""]]), false, "a circle ends");
assert.equal(old([]), false);

assert.deepEqual(r.gatewayWork({ pid: 5, active_agents: 0, active_work: null }), { pid: 5, busy: false });
assert.equal(r.gatewayWork({ pid: 5, active_agents: 1 }).busy, true);
assert.equal(r.gatewayWork({ pid: 5, active_agents: 0, active_work: [{}] }).busy, true);
assert.equal(r.gatewayWork({ pid: 5 }).busy, false);
for (const x of [null, [], {}, { pid: "5" }, { pid: 0 }]) assert.equal(r.gatewayWork(x), null);

const quiet = { busy: false, lastTalk: now - r.QUIET_MS, now };
const tools = { changedAt: changed, old: true };
assert.equal(r.toolsRestart({ ...quiet, tools }), "go");
assert.equal(r.toolsRestart({ ...quiet, tools: undefined }), "no");
assert.equal(r.toolsRestart({ ...quiet, tools: { ...tools, old: false } }), "no");
assert.equal(r.toolsRestart({ ...quiet, tools, busy: true }), "wait");
assert.equal(r.toolsRestart({ ...quiet, tools, lastTalk: now - r.QUIET_MS + 1 }), "wait", "somebody wrote a moment ago");
assert.equal(r.toolsRestart({ ...quiet, tools, lastRestart: now - 60_000 }), "wait");
assert.equal(r.toolsRestart({ ...quiet, tools: { ...tools, done: true } }), "no", "one that worked is never repeated");
assert.equal(r.toolsRestart({ ...quiet, tools: { ...tools, tries: r.TOOL_TRIES } }), "no");
assert.deepEqual(r.nextTools({ changedAt: changed, old: true, tries: 2, done: true }, changed, true), { changedAt: changed, old: true, tries: 2, done: true });
assert.deepEqual(r.nextTools({ changedAt: changed, old: false, tries: 2, done: true }, changed + 1, true), { changedAt: changed + 1, old: true }, "the next version starts afresh");

console.log("hermes gateway: ok");
