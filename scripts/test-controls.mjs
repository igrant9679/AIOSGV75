// node scripts/test-controls.mjs : the settings Daedalus may change in Hermes and for its own work (rule 204)
import assert from "node:assert/strict";
const c = await import("../lib/controlRules.ts");

// what a request may name
const ok = (t) => c.parseChange(t);
assert.equal(ok("default/model=nous:anthropic/claude-sonnet-5.6").value, "nous:anthropic/claude-sonnet-5.6");
assert.equal(ok("neon/effort=high").setting.path, "agent.reasoning_effort");
assert.equal(ok("default/effort=").value, "");
assert.equal(ok("default/turns=060").value, "60");
assert.equal(ok("default/fallback=off").value, "off");
for (const bad of [
  "default/approvals=off", // switching a protection off is never offered
  "default/api_key=x", "default/model=sonnet", "default/model=auto:x", "default/model=nous:a b", "default/model=nous:x;rm",
  "neon/telegram=true", // Hermes's own channel, not a Bot's
  "Default/effort=high", "../x/effort=high", "default/turns=-1", "default/turns=5000", "default/memory=maybe", "default/effort=ultra high", "effort=high", 7, null,
]) assert.equal(ok(bad), null, String(bad));

// what Hermes's CLI is given
assert.deepEqual(c.configSteps(ok("default/model=nous:z-ai/glm-5.3:US")), [["model.provider", "nous"], ["model.default", "z-ai/glm-5.3:US"]]);
assert.deepEqual(c.configSteps(ok("default/fallback=nous:tencent/hy3:free")), [["fallback_providers", '[{"provider":"nous","model":"tencent/hy3:free"}]']]);
assert.deepEqual(c.configSteps(ok("default/fallback=off")), [["fallback_providers", "[]"]]);
assert.deepEqual(c.configSteps(ok("default/turns=0")), [["agent.max_turns", "null"]]);
assert.deepEqual(c.configSteps(ok("default/telegram=false")), [["platforms.telegram.enabled", "false"]]);

// reading Hermes's file, with Windows line endings
const yaml = [
  "model:", "  default: z-ai/glm-5.3", "  provider: nous",
  "agent:", "  max_turns: 60", "  reasoning_effort: medium", "  personalities:", "    telegram: hi", "    enabled: true",
  "fallback_providers:", "- provider: nous", "  model: tencent/hy3:free", "- provider: zai", "  model: glm-5.4",
  "compression:", "  enabled: true  # keep", "display:", "  show_reasoning: false",
  "platforms:", "  discord:", "    enabled: true", "  telegram:", "    extra:", "      enabled: true", "    enabled: false",
  "platform_toolsets:", "  telegram:", "    - hermes-telegram",
  "approvals:", "  mode: 'off'", "memory:", "  memory_enabled: yes", "secret_api_key: abc",
].join("\r\n");
assert.deepEqual(c.settingsFromConfig(yaml), { fallback: "nous:tencent/hy3:free", effort: "medium", turns: "60", memory: "true", compression: "true", reasoning: "false", approvals: "off", telegram: "false" });
assert.deepEqual(c.settingsFromConfig("fallback_providers: []\nagent:\n  max_turns: null\n  reasoning_effort: ''\n"), { fallback: "off", effort: "", turns: "0" });
assert.deepEqual(c.settingsFromConfig(""), {});
assert.equal(c.yamlAt("agent: {max_turns: 3}\n", ["agent", "max_turns"]), undefined);
// "Hermes isn't set up there": a machine whose Hermes has a provider and a model counts, before its first conversation
assert.equal(c.modelChosen("model:\n  default: tencent/hy3:free\n  provider: nous\n"), true);
assert.equal(c.modelChosen("model:\n  default: x\n  provider: auto\n"), false);
assert.equal(c.modelChosen("model:\n  provider: nous\n"), false);
assert.equal(c.modelChosen(""), false);
assert.equal(c.yamlAt("agentic:\n  max_turns: 3\n", ["agent", "max_turns"]), undefined);

// what another machine's summary may say
assert.deepEqual(c.cleanSettings({ effort: "high", turns: "9", approvals: "off", telegram: "maybe", key: "secret", memory: true }), { effort: "high", turns: "9", approvals: "off" });
assert.equal(c.cleanSettings(null), undefined);

// words
const s = (k) => c.hermesSetting(k);
assert.equal(c.valueText(s("turns"), undefined), "no limit");
assert.equal(c.valueText(s("memory"), undefined), "on");
assert.equal(c.valueText(s("telegram"), undefined), "not set");
assert.equal(c.valueText(s("approvals"), "off"), "off");
assert.equal(c.valueText(s("fallback"), "nous:tencent/hy3:free"), "tencent/hy3:free");

// Daedalus's own work
assert.equal(new Set(c.OWN_USES.map((u) => u.id)).size, c.OWN_USES.length);
assert.deepEqual(c.cleanAiSettings({ own: { email: "sonnet", hub: "sonnet", nope: "opus", work: "gpt" }, claude: { model: "opus", effort: "huge" }, codex: { model: "gpt-5.6-luna", effort: "high" } }), {
  own: { email: "sonnet" }, claude: { model: "opus" }, codex: { model: "gpt-5.6-luna", effort: "high" },
});
assert.deepEqual(c.cleanAiSettings(null), { own: {}, claude: {}, codex: {} });
assert.deepEqual(c.codexModels({ models: [{ slug: "a-1", display_name: "A", visibility: "list", supported_reasoning_levels: [{ effort: "low" }, "high", "odd"] }, { slug: "b", visibility: "hide" }] }), [{ id: "a-1", name: "A", efforts: ["low", "high"] }]);

// each tool's own default goes to that tool only: Codex's once went onto Hermes's command line (caught 2026-12-23)
{
  const src = (await import("node:fs")).readFileSync(new URL("../lib/sessionActions.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const codex = src.indexOf("\n  // Codex\n");
  assert.ok(codex > 0);
  assert.equal(src.split("readAiSettings().codex").length, 2);
  assert.ok(src.indexOf("readAiSettings().codex") > codex && src.indexOf("readAiSettings().claude") < codex);
}

// where every other setting is: each address is a page of the app, each panel exists, Project homes comes first
import fs from "node:fs";
import path from "node:path";
const x = await import("../lib/settingsIndex.ts");
const root = path.join(import.meta.dirname, "..");
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx$/.test(e.name) ? [path.join(d, e.name)] : []));
const ids = new Set(walk(path.join(root, "components")).flatMap((f) => [...fs.readFileSync(f, "utf8").matchAll(/<(?:Fold)?Panel\b[^>]*?\btitle=(?:"([^"]+)"|\{(?:[^`"}]*)[`"]([^`"$]+))/gs)].map((m) => x.panelId(m[1] ?? m[2]))));
const tsx = walk(path.join(root, "components")).map((f) => fs.readFileSync(f, "utf8"));
for (const t of tsx) for (const m of t.matchAll(/<Anchor\b[^>]*?\bid="([^"]+)"/g)) ids.add(m[1]);
// a tab named in an address (/mail?tab=rules, rule 296) is one a page has
const tabs = new Set(tsx.flatMap((t) => [...t.matchAll(/useTabInAddress\(\[([^\]]+)\]/g)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((y) => y[1]))));
for (const s of x.SETTING_PLACES) {
  const [p, hash] = s.href.split("#");
  const page = p.split("?")[0];
  assert.ok(page === "/" || fs.existsSync(path.join(root, "app", page.slice(1), "page.tsx")), `${s.label}: ${page} is not a page`);
  const tab = new URLSearchParams(p.split("?")[1] ?? "").get("tab");
  if (tab) assert.ok(tabs.has(tab), `${s.label}: no tab "${tab}"`);
  if (hash) assert.ok(ids.has(hash), `${s.label}: no panel "${hash}"`);
}
assert.equal(x.panelId("Agents & fallback · this machine"), "agents-fallback");
assert.equal(x.findSettings("folder machine")[0].label, "Project homes");
assert.ok(x.findSettings("telegram").some((s) => s.label === "Alerts go to"));
assert.equal(x.findSettings("zzz").length, 0);
assert.equal(x.findSettings("").length, x.SETTING_PLACES.length);
assert.equal(x.findSettings("claude sign in")[0].label, "Claude's sign-in on each machine");
// rule 256: a machine says it can sign Claude in from this number on, and the job has a name
assert.ok(c.CONTROLS >= c.CLAUDE_SIGNIN_CONTROLS && c.CLAUDE_SIGNIN_CONTROLS > c.SIGNIN_CONTROLS);
assert.equal(c.controlTitle("claude-signin", "claude/code"), "Claude sign-in");
console.log("controls: ok");
