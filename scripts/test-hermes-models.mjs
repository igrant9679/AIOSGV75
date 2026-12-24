import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/hermesModelRules.ts: which model each machine's Hermes runs, read from config.yaml (rule 202).
// Run: node --experimental-strip-types scripts/test-hermes-models.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const r = await import(pathToFileURL(path.join(here, "..", "lib", "hermesModelRules.ts")).href);

const cfg = "model:\n  default: z-ai/glm-5.3\n  provider: nous\n  base_url: https://inference-api.example/v1\nagent:\n  provider: other\n";
const want = { model: "z-ai/glm-5.3", provider: "nous" };

// 1. the same answer whatever the line endings (Hermes writes \r\n on Windows: the provider used to be lost)
assert.deepEqual(r.modelFromConfig(cfg), want);
assert.deepEqual(r.modelFromConfig(cfg.replace(/\n/g, "\r\n")), want);
assert.deepEqual(r.modelFromConfig("\uFEFF" + cfg.replace(/\n/g, "\r\n")), want);

// 2. other shapes: quotes, `model:` as the key inside, one line, nothing, a provider that isn't a name
assert.deepEqual(r.modelFromConfig('model:\r\n    default: "anthropic/claude-sonnet-5.6"\r\n    provider: "auto"\r\n'), { model: "anthropic/claude-sonnet-5.6", provider: "auto" });
assert.deepEqual(r.modelFromConfig("model:\n  model: a/b\n"), { model: "a/b" });
assert.deepEqual(r.modelFromConfig("model: a/b\n"), { model: "a/b" });
assert.deepEqual(r.modelFromConfig("agent:\n  default: nope\n  provider: nope\n"), {});
assert.deepEqual(r.modelFromConfig("model:\n  default: ''\n  provider: two words\n"), {});
assert.deepEqual(r.modelFromConfig(""), {});

// 3. what a card shows; an older version sends no provider, and that is never called "none picked"
assert.equal(r.modelText({ bot: "default", model: "a/b", provider: "nous" }), "a/b · Nous");
assert.equal(r.modelText({ bot: "neon", model: "gemini-4-neon", provider: "google-ai-ultra" }), "gemini-4-neon · Google AI Ultra");
assert.equal(r.modelText({ bot: "default", model: "a/b", provider: "someone-new" }), "a/b · someone-new");
assert.equal(r.modelText({ bot: "default", model: "a/b" }), "a/b");
assert.equal(r.modelText({ bot: "default", model: "a/b", provider: "auto" }), "a/b · no provider picked");
assert.equal(r.modelText({ bot: "default" }), "no model set");
assert.equal(r.noProviderPicked(undefined), false);

// 4. Hermes itself first, then its Bots by name; undefined stays undefined
assert.deepEqual(r.hermesModels([{ name: "qwen", model: "q" }, { name: "default", model: "a/b", provider: "nous" }, { name: "glm" }]).map((h) => h.bot), ["default", "glm", "qwen"]);
assert.equal(r.hermesModels(undefined), undefined);

// 5. one line for the fleet: by model, most machines first; Bots don't count; a machine that doesn't say is left out
const own = (model, provider) => r.hermesModels([{ name: "default", ...(model ? { model } : {}), ...(provider ? { provider } : {}) }, { name: "glm", model: "glm-5.4" }]);
assert.deepEqual(
  r.modelGroups([
    { label: "C", hermes: own("a/b", "auto") },
    { label: "B", hermes: own("a/b", "nous") },
    { label: "A", hermes: own("a/b") },
    { label: "D", hermes: own() },
    { label: "E" },
  ]),
  [
    { text: "a/b", on: ["A", "B"], attention: false },
    { text: "a/b · no provider picked", on: ["C"], attention: true },
    { text: "no model set", on: ["D"], attention: true },
  ],
);

// 6. the command to paste has the program's full path when it is known
assert.equal(r.hermesCommand("C:\\x y\\hermes.exe", "portal"), '& "C:\\x y\\hermes.exe" portal');
assert.equal(r.hermesCommand("hermes", "portal"), "hermes portal");
assert.equal(r.hermesCommand("/usr/local/bin/hermes", "model"), '"/usr/local/bin/hermes" model');

console.log("hermes models: all passed");
