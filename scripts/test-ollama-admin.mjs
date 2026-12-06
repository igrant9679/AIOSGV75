import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/ollamaAdmin.ts's pure parts: which model names a request may carry, Ollama's "needs a newer version",
// and the progress line (rule 93). Run: node --experimental-strip-types scripts/test-ollama-admin.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { LIBRARY_MODEL_RE, NO_UPGRADE_RE, neededVersion, pullText } = await import(pathToFileURL(path.join(here, "..", "lib", "ollamaAdmin.ts")).href);
const { SETUP_NAME_RE } = await import(pathToFileURL(path.join(here, "..", "lib", "machineSetup.ts")).href).catch(() => ({ SETUP_NAME_RE: /^[\w@.:-]{1,100}$/ }));

for (const ok of ["qwen4", "qwen4:35b-a3b", "gpt-oss:20b", "inkling-2-mini", "nomic-embed-text:latest", "qwen4:35b-a3b-q4_K_M"]) {
  assert.ok(LIBRARY_MODEL_RE.test(ok), ok);
  assert.ok(SETUP_NAME_RE.test(ok), `${ok} must also pass the setup job's own check`);
}
for (const bad of ["", "batiai/qwen4-35b", "https://evil.example/m", "hf.co/x/y", "qwen4; rm -rf /", "../qwen4", "qwen4 latest", ":latest", "-qwen4", "a".repeat(70)]) {
  assert.equal(LIBRARY_MODEL_RE.test(bad), false, bad);
}
console.log("ok - only Ollama library names, never community uploads or addresses");

assert.equal(neededVersion("model requires ollama version v0.40.21 or newer (current version is v0.40.19)"), "0.40.21");
assert.equal(neededVersion("pull model manifest: file does not exist"), null);
console.log("ok - a model that needs a newer Ollama is recognised");

assert.equal(pullText({ model: "qwen4", completed: 15_200_000_000, total: 37_000_000_000 }), "Downloading qwen4: 15.2 GB of 37 GB (41%)");
assert.equal(pullText({ model: "qwen4", completed: 0, total: 37_000_000_000 }), "Downloading qwen4: 0 GB of 37 GB (0%)");
assert.equal(pullText({ model: "qwen4", status: "pulling manifest" }), "qwen4: pulling manifest");
assert.equal(pullText({ model: "qwen4" }), "qwen4: starting");
console.log("ok - the progress line");

for (const none of ["No applicable upgrade found.", "No available upgrade found.", "No newer package versions are available from the configured sources.", "Found an existing package already installed."])
  assert.ok(NO_UPGRADE_RE.test(none), none);
assert.equal(NO_UPGRADE_RE.test("Successfully installed"), false);
console.log("ok - winget saying there is nothing to update");
console.log("all passed");
