import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) }); // as Next finds "./safeWrite"

// Tests lib/abacusSessions.ts parseAbacusResult: what the Abacus CLI prints in print mode. Run: node scripts/test-abacus.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { parseAbacusResult, parseAbacusStatus, abacusFingerprint } = await import(pathToFileURL(path.join(here, "..", "lib", "abacusSessions.ts")).href);
const ok = '{"type":"result","subtype":"success","is_error":false,"result":"CLI test ok.","credits_used":5.58,"errors":[],"session_id":"130022bf18"}';
assert.deepEqual(parseAbacusResult(ok), { reply: "CLI test ok.", sessionId: "130022bf18", credits: 5.58, error: undefined });
assert.deepEqual(parseAbacusResult(`some banner
{"type":"system"}
${ok}
`).reply, "CLI test ok.");
assert.equal(parseAbacusResult('{"type":"result","is_error":true,"result":"","errors":["Not logged in"],"session_id":"x"}').error, "Not logged in");
assert.deepEqual(parseAbacusResult("not json at all"), { reply: "", error: undefined });
console.log("ok - the result line is read; an error is reported; junk is not a reply");
const st = parseAbacusStatus(["Authentication Status", "  Method: device code", "  Name:   A Person", "  Email:  Someone@Example.com", "  Org:    Some Org", ""].join(String.fromCharCode(10)));
assert.deepEqual(st, { email: "someone@example.com", org: "Some Org" });
assert.equal(abacusFingerprint("Someone@Example.com", "Some Org"), abacusFingerprint("someone@example.com", " some org "));
assert.notEqual(abacusFingerprint("someone@example.com", "Some Org"), abacusFingerprint("someone@example.com", "Other Org"));
assert.match(abacusFingerprint("a@b.c"), /^[0-9a-f]{12}$/);
assert.deepEqual(parseAbacusStatus("Not logged in"), { email: undefined, org: undefined });
console.log("ok - the same login and organisation give one fingerprint on any machine");
console.log("2 tests passed");
