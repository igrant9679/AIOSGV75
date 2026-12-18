// Tests for lib/hermesWebappRules.ts (rule 182): reading Hermes's own words while moving from its retired
// dashboard to the gateway's Webapp. Run: node scripts/test-hermes-webapp.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "hermesWebappRules.ts")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};

t("one-use link: only this machine's own Webapp with a ticket", () => {
  const out = "→ Reusing Hermes Webapp renderer at C:\\x (--skip-build)\nOpen the Webapp with this one-use link (valid for 60 seconds):\n  http://127.0.0.1:9119/webapp/launch#ticket=abcDEF123_-xyz\n";
  assert.equal(R.launchLink(out), "http://127.0.0.1:9119/webapp/launch#ticket=abcDEF123_-xyz");
  assert.equal(R.launchLink("http://evil.example.com/webapp/launch#ticket=abcDEF123456"), null);
  assert.equal(R.launchLink("http://127.0.0.1:9119/other#ticket=abcDEF123456"), null);
  assert.equal(R.launchLink("http://127.0.0.1:9119/webapp/launch"), null);
  assert.equal(R.launchLink("https://127.0.0.1:9119/webapp/launch#ticket=abcDEF123456"), null);
});

t("status: serving address or nothing", () => {
  assert.equal(R.servingAt("Serving at http://127.0.0.1:9119"), "http://127.0.0.1:9119");
  assert.equal(R.servingAt("The Webapp is off. Set webapp.enabled: true in C:\\x\\config.yaml"), null);
  assert.equal(R.servingAt("Serving at javascript:alert(1)"), null);
});

t("config values and ports", () => {
  assert.equal(R.configBool("False"), false);
  assert.equal(R.configBool("True"), true);
  assert.equal(R.configBool("warning line\nTrue"), true);
  assert.equal(R.configBool("something odd"), undefined);
  assert.equal(R.portOf("9120"), 9120);
  assert.equal(R.portOf(""), 9119);
  assert.equal(R.portOf("99999"), 9119);
});

t("gateway running, in Hermes's words", () => {
  assert.equal(R.gatewayRunning("✓ Gateway is running (PID: 26680)\n  (Running manually, not as a system service)"), true);
  assert.equal(R.gatewayRunning("✗ Gateway is not running"), false);
  assert.equal(R.gatewayRunning("No gateway process detected"), false);
});

t("has the Webapp: its own usage line", () => {
  assert.equal(R.hasWebapp("usage: hermes webapp [-h] [--no-open]", 0), true);
  assert.equal(R.hasWebapp("hermes: error: argument command: invalid choice: 'webapp'", 2), false);
  assert.equal(R.hermesVersion("Hermes Agent v0.23.6+1810.g0df7a0a (2026.9.24) · stable"), "0.23.6");
});

t("when to try the move", () => {
  const at = 1_000_000_000;
  assert.equal(R.shouldTryMove(null, { bin: "h", at }), true);
  assert.equal(R.shouldTryMove({ state: "moved", at, bin: "h" }, { bin: "h", at: at + 1e9 }), false);
  assert.equal(R.shouldTryMove({ state: "moved", at, bin: "old" }, { bin: "h", at }), true);
  assert.equal(R.shouldTryMove({ state: "failed", at, bin: "h" }, { bin: "h", at: at + 60_000 }), false);
  assert.equal(R.shouldTryMove({ state: "failed", at, bin: "h" }, { bin: "h", at: at + R.RETRY_FAILED_MS + 1 }), true);
  assert.equal(R.shouldTryMove({ state: "unsupported", at, bin: "h", version: "0.18.2" }, { bin: "h", version: "0.18.2", at: at + 60_000 }), false);
  assert.equal(R.shouldTryMove({ state: "unsupported", at, bin: "h", version: "0.18.2" }, { bin: "h", version: "0.23.6", at: at + 60_000 }), true);
});

t("tail hides tickets", () => {
  assert.ok(!R.tail("open http://127.0.0.1:9119/webapp/launch#ticket=SECRETSECRET").includes("SECRET"));
});

console.log(`\n${n} passed`);
