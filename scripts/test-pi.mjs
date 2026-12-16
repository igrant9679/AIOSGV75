import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/piRules.ts (rule 180). Run: node --experimental-strip-types scripts/test-pi.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const r = await import(pathToFileURL(path.join(here, "..", "lib", "piRules.ts")).href);
const ok = (name) => console.log(`ok - ${name}`);

// tools by access: reading only unless edit; commands only when asked for AND allowed on the machine
const read = ["read", "grep", "find", "ls"];
assert.deepEqual(r.piTools({ access: "answer", commandsAllowed: true, windows: true }), read);
assert.deepEqual(r.piTools({ access: "answer", permit: "auto", commandsAllowed: true, windows: true }), read, "answer never runs commands");
assert.deepEqual(r.piTools({ access: "edit", permit: "plan", commandsAllowed: true, windows: true }), read, "plan changes nothing");
assert.deepEqual(r.piTools({ access: "edit", commandsAllowed: true, windows: true }), [...read, "edit", "write"]);
assert.deepEqual(r.piTools({ access: "edit", permit: "auto", commandsAllowed: false, windows: true }), [...read, "edit", "write"], "the machine's switch wins");
assert.deepEqual(r.piTools({ access: "edit", permit: "auto", commandsAllowed: true, windows: true }), [...read, "edit", "write", "bash", "powershell"]);
assert.deepEqual(r.piTools({ access: "edit", permit: "auto", commandsAllowed: true, windows: false }), [...read, "edit", "write", "bash"]);
ok("Pi's tools follow the access level and the machine's commands switch");

// models.json: our own provider, the router's address, no real key
const mj = JSON.parse(r.piModelsJson({ baseUrl: "http://127.0.0.1:9931/v1", modelId: "unsloth/Qwen4-35B-A3B-GGUF:Q4_K_XL", contextWindow: 65536 }));
const prov = mj.providers[r.PI_PROVIDER];
assert.equal(prov.baseUrl, "http://127.0.0.1:9931/v1");
assert.equal(prov.api, "openai-completions");
assert.equal(prov.apiKey, "local");
assert.equal(prov.models[0].id, "unsloth/Qwen4-35B-A3B-GGUF:Q4_K_XL");
assert.equal(prov.models[0].contextWindow, 65536);
ok("models.json names this machine's Qwen 4 only");

// a session file as Pi 1.10 writes it (format 3)
const L = (o) => JSON.stringify(o);
const id = "01a27fed-cd9f-70c3-8282-c5c36b394608";
const file = [
  L({ type: "session", version: 3, id, timestamp: "2026-12-16T17:37:00.831Z", cwd: "C:\\work" }),
  L({ type: "model_change", id: "a", parentId: null, timestamp: "2026-12-16T17:37:00.909Z", provider: "daedalus-qwen", modelId: "qwen" }),
  L({ type: "message", id: "b", timestamp: "2026-12-16T17:37:00.920Z", message: { role: "system", content: "" } }),
  L({ type: "message", id: "c", timestamp: "2026-12-16T17:37:01.000Z", message: { role: "user", content: [{ type: "text", text: "Read note.txt" }] } }),
  L({ type: "message", id: "d", timestamp: "2026-12-16T17:37:05.000Z", message: { role: "assistant", content: [{ type: "toolCall", id: "t1", name: "read", arguments: { path: "note.txt" } }] } }),
  L({ type: "message", id: "e", timestamp: "2026-12-16T17:37:05.500Z", message: { role: "toolResult", toolCallId: "t1", toolName: "read", content: [{ type: "text", text: "hello" }], isError: false } }),
  L({ type: "message", id: "f", timestamp: "2026-12-16T17:37:09.000Z", message: { role: "assistant", content: [{ type: "thinking", thinking: "easy" }, { type: "text", text: "It says hello." }] } }),
  "{ half a line",
  L({ type: "session_info", id: "g", timestamp: "2026-12-16T17:37:10.000Z", name: "Note check" }),
  L({ type: "message", id: "h", timestamp: "2026-12-16T17:38:00.000Z", message: { role: "user", content: "Again?" } }),
  L({ type: "message", id: "i", timestamp: "2026-12-16T17:38:01.000Z", message: { role: "assistant", content: [], stopReason: "error", errorMessage: "Connection error.: connect ECONNREFUSED 127.0.0.1:9931" } }),
].join("\n");
const p = r.parsePiSession(file);
assert.equal(p.id, id);
assert.equal(p.cwd, "C:\\work");
assert.equal(p.name, "Note check");
assert.equal(p.model, "qwen");
assert.equal(p.userTurns, 2);
assert.equal(p.startedAt, Date.parse("2026-12-16T17:37:00.831Z"));
assert.equal(p.updatedAt, Date.parse("2026-12-16T17:38:01.000Z"));
assert.deepEqual(p.entries.map((e) => e.kind), ["user", "tool", "assistant", "user"]);
assert.equal(p.entries[1].output, "hello", "the result joins its call");
assert.equal(p.entries[2].text, "It says hello.", "thinking is left out");
assert.equal(p.lastReply, "It says hello.");
assert.match(p.lastError, /ECONNREFUSED/, "an error after the last reply is the turn's outcome");
ok("a Pi session file reads as a thread, its reply and its error");

const good = r.parsePiSession(file.split("\n").slice(0, 7).join("\n"));
assert.equal(good.lastError, undefined);
assert.equal(good.lastReply, "It says hello.");
ok("a turn that ended well has no error");

assert.ok(r.PI_SESSION_RE.test(id));
assert.ok(!r.PI_SESSION_RE.test("../../etc"));
assert.ok(!r.PI_SESSION_RE.test(`${id} --tools bash`));
ok("a session id is a uuid and nothing else");

console.log("all passed");
