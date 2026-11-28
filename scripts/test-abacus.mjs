import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/abacusSessions.ts parseAbacusResult: what the Abacus CLI prints in print mode. Run: node scripts/test-abacus.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { parseAbacusResult } = await import(pathToFileURL(path.join(here, "..", "lib", "abacusSessions.ts")).href);
const ok = '{"type":"result","subtype":"success","is_error":false,"result":"CLI test ok.","credits_used":5.58,"errors":[],"session_id":"130022bf18"}';
assert.deepEqual(parseAbacusResult(ok), { reply: "CLI test ok.", sessionId: "130022bf18", credits: 5.58, error: undefined });
assert.deepEqual(parseAbacusResult(`some banner
{"type":"system"}
${ok}
`).reply, "CLI test ok.");
assert.equal(parseAbacusResult('{"type":"result","is_error":true,"result":"","errors":["Not logged in"],"session_id":"x"}').error, "Not logged in");
assert.deepEqual(parseAbacusResult("not json at all"), { reply: "", error: undefined });
console.log("ok - the result line is read; an error is reported; junk is not a reply");
console.log("1 test passed");
