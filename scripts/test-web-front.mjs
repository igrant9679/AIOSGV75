import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/webFrontRules.ts: what the hosted web front may ask a machine to do. Run: node scripts/test-web-front.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { frontAllows, cleanPath, describeRequest, looksLikeSetupCode, networkKeyNote } = await import(pathToFileURL(path.join(here, "..", "lib", "webFrontRules.ts")).href);
const ok = (...a) => assert.equal(frontAllows(...a), null, JSON.stringify(a));
const no = (...a) => assert.equal(typeof frontAllows(...a), "string", JSON.stringify(a));

// 1. the default is everything on: reads and ordinary actions go through
ok("full", "GET", "/api/system");
ok("full", "GET", "/api/work?x=1");
ok("full", "POST", "/api/work", { action: "start", id: "t1" });
ok("full", "POST", "/api/hub/sessions", { action: "new", host: "a", prompt: "hi" });
ok("full", "POST", "/api/talos", { op: "act" });
ok("full", "POST", "/api/hub/updates", { action: "update", host: "a" });
ok("full", "GET", "/api/registry");
console.log("ok - full mode: reads and actions are allowed");

// 2. keys and guard rails stay on the machine
no("full", "POST", "/api/registry", { apiKey: "x" });
no("full", "PUT", "/api/mcp", {});
no("full", "POST", "/api/hub/sharing", { remoteReplies: "edit" });
no("full", "POST", "/api/runs/checks", {});
no("full", "POST", "/api/runs/checks", { folder: "C:/x", checks: [{ name: "t", command: "del *" }] });
ok("full", "POST", "/api/runs/checks", { action: "run", folder: "C:/x", name: "tests" }); // running a check the machine defines is fine
no("view", "POST", "/api/runs/checks", { action: "run", folder: "C:/x", name: "tests" });
no("full", "POST", "/api/hub/agents-setup", {});
no("full", "POST", "/api/work", { action: "levelup-connect", key: "k" });
no("full", "POST", "/api/hub/sessions", { action: "open", what: "terminal" });
no("full", "GET", "/api/web-front");
no("full", "POST", "/api/web-front", { action: "mode", mode: "full" });
no("full", "GET", "/api/phone");
no("full", "GET", "/api/hub/inbox?session=abcdefgh"); // an open session's messages are for that session only
no("full", "GET", "/api/hermes/config");
ok("full", "GET", "/api/registryx"); // a different endpoint, not a prefix match
console.log("ok - settings that take keys, the front's own switch and machine-only actions are refused");

// 3. view only and off
ok("view", "GET", "/api/hub");
no("view", "POST", "/api/work", { action: "start" });
no("view", "DELETE", "/api/tasks");
no("off", "GET", "/api/system");
console.log("ok - view only refuses every change; off refuses everything");

// 4. only this server's own API paths
const BS = String.fromCharCode(92), NL = String.fromCharCode(10);
for (const bad of ["http://evil/api/x", "//evil/api/x", "/apix", "/api/../secret", "/api/a/./b", "/api/x" + BS + "y", "/api/x" + NL + "Host: y", "/_next/x", ""]) assert.equal(cleanPath(bad), null, bad);
assert.equal(cleanPath("/api/hub/sessions?thread=claude:1"), "/api/hub/sessions?thread=claude:1");
no("full", "GET", "/api/../data/registry.json");
console.log("ok - only /api paths, no host, no dot segments");

assert.equal(describeRequest("POST", "/api/work?x=1", { action: "start" }), "POST /api/work (start)");
assert.equal(looksLikeSetupCode("ABCDEFGH"), true);
assert.equal(looksLikeSetupCode("ABCDEFG1"), false); // 1 and 0, I, L, O are not in the alphabet
assert.equal(looksLikeSetupCode("abcdefgh"), false);

// 5. rule 241: a network's own key on its own machines is right; a wrong one is said
const on = (viaFront) => ({ online: true, viaFront });
const note = (others, settled = true, networkKey = true) => networkKeyNote({ networkKey, others, settled });
assert.deepEqual(note([on(false)], true, false), { warn: false, note: "" });
assert.equal(note([]).warn, false); // a network of one machine
assert.equal(note([on(true), on(true), on(false)]).warn, false);
assert.match(note([on(true)]).note, /its network's own key/);
assert.equal(note([{ online: false, viaFront: false }]).warn, false); // the others are off: nothing to judge by
assert.equal(note([on(false), on(false)]).warn, true);
assert.match(note([on(false), on(false)]).note, /none of the 2 other machines .* Paste the key/);
assert.match(note([on(false)]).note, /the one other machine/);
assert.equal(note([on(false)], false).warn, false); // just started: nobody is heard yet
console.log("ok - a network key is judged by the machine's own group");
console.log("5 tests passed");
