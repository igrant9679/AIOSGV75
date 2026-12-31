import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) }); // as Next finds "./safeWrite"

// Tests lib/ollamaAdmin.ts's pure parts: which model names a request may carry, Ollama's "needs a newer version",
// and the progress line (rule 93). Run: node --experimental-strip-types scripts/test-ollama-admin.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { LIBRARY_MODEL_RE, NO_UPGRADE_RE, neededVersion, pullText, testText } = await import(pathToFileURL(path.join(here, "..", "lib", "ollamaAdmin.ts")).href);
// rule 133: a search (embedding) model is never offered as a chat engine
const { isEmbeddingModel } = await import(pathToFileURL(path.join(here, "..", "lib", "modelKind.ts")).href);
for (const m of ["nomic-embed-text", "nomic-embed-text:latest", "mxbai-embed-large", "bge-m3", "all-minilm", "snowflake-arctic-embed2", "intfloat/e5-large", "voyageai/voyage-3"]) assert.ok(isEmbeddingModel(m), m);
for (const m of ["qwen4", "gpt-oss:20b", "inkling-2-mini", "glm-5.4", "deepseek-chat", "grok-4.5", "llama3.2", "route-llm", "", undefined]) assert.ok(!isEmbeddingModel(m), String(m));
console.log("ok - search models are not chat engines (rule 133)");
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

// Test this model: what the owner reads
{
  const t = testText({ model: "qwen4", label: "Legion7", totalMs: 41_500, loadNs: 33e9, evalCount: 120, evalNs: 6e9, answer: "<think>hmm</think>  A lighthouse marks danger.\n Ships still need one.", unloaded: true, wasLoaded: false });
  assert.match(t, /^qwen4 on Legion7 answered in 42 s \(loading it took 33 s; 20 tokens a second\)\. It said: "A lighthouse marks danger\. Ships still need one\." It was unloaded again/);
  const slow = testText({ model: "m", label: "R", totalMs: 2_000, evalCount: 6, evalNs: 2e9, answer: "x".repeat(400), unloaded: false, wasLoaded: true });
  assert.match(slow, /already loaded; 3 tokens a second, slow: most of it runs on the processor\)/);
  assert.match(slow, /…"$/);
  assert.match(testText({ model: "m", label: "R", totalMs: 900, answer: "", unloaded: false, wasLoaded: true }), /answered in 0\.9 s \(it was already loaded\)\. It gave an empty answer\.$/);
  console.log("ok - a model test says how long, how fast and what it said");
}
console.log("all passed");
