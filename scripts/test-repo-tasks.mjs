import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Unit tests for lib/repoTaskRules.ts (Work: task ids, repository of a git remote, who does a task).
// Run: node scripts/test-repo-tasks.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const {taskId, normalizeText, repoOfRemote, suggestAssignee, pickPlace, preferCoder, cleanCoder, cleanRoutes, routeMatches, applyRoutes, routeBots, routeTools, meterUsable, modelMenu, checkPick, cleanPicker, ULTRA_MODELS } = await import(pathToFileURL(path.join(here, "..", "lib", "repoTaskRules.ts")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};

t("a task keeps its id when re-worded only in form", () => {
  const a = taskId("igrant9679/usip", "todo.md", "**Add** the OpenRouter key.");
  assert.equal(a, taskId("IGRANT9679/USIP", "todo.md", "add   the openrouter key"));
  assert.notEqual(a, taskId("igrant9679/usip", "HANDOFF.md", "add the openrouter key"), "a different source is a different task");
  assert.notEqual(a, taskId("igrant9679/usip", "todo.md", "add the anthropic key"));
  assert.equal(normalizeText("See [the guide](http://x) now:"), "see the guide now");
  assert.match(a, /^t[0-9a-z]+$/);
});

t("git remotes → owner/name", () => {
  assert.equal(repoOfRemote("https://github.com/igrant9679/AIOSGV75"), "igrant9679/aiosgv75");
  assert.equal(repoOfRemote("https://github.com/igrant9679/usip.git"), "igrant9679/usip");
  assert.equal(repoOfRemote("git@github.com:sgrant5724/spark.git"), "sgrant5724/spark");
  assert.equal(repoOfRemote("https://igrant9679@github.com/igrant9679/producer-studio.git\n"), "igrant9679/producer-studio");
  assert.equal(repoOfRemote("https://gitlab.com/a/b.git"), null);
});

t("owner tasks go to the owner; development work to an AI; nothing without a folder", () => {
  assert.equal(suggestAssignee({ title: "Run update.cmd on Legion7", owner: true, sourceKind: "doc" }, true).who, "owner");
  assert.equal(suggestAssignee({ title: "Paste the three app secrets in Settings", owner: false, sourceKind: "doc" }, true).who, "owner");
  assert.equal(suggestAssignee({ title: "Merge Velocity's OpenRouter change", owner: false, sourceKind: "doc" }, true).who, "owner");
  assert.equal(suggestAssignee({ title: "Sign in to Gemini", owner: false, sourceKind: "doc" }, true).who, "owner");
  assert.equal(suggestAssignee({ title: "Add image cropping to the upload form", owner: false, sourceKind: "doc" }, true).who, "agent");
  assert.equal(suggestAssignee({ title: "Fix the header font on the pricing page", owner: false, sourceKind: "issue" }, true).who, "agent");
  assert.equal(suggestAssignee({ title: "Add image cropping", owner: false, sourceKind: "doc" }, false).who, "nobody");
  // the same words inside a feature description are not owner actions
  assert.equal(suggestAssignee({ title: "Add weekly digest email functionality", owner: false, sourceKind: "doc" }, true).who, "agent");
  assert.equal(suggestAssignee({ title: "Merge variable live-resolution at send: recent news", owner: false, sourceKind: "doc" }, true).who, "agent");
  assert.equal(suggestAssignee({ title: "Real SMTP transport (send only marks the row)", owner: false, sourceKind: "doc" }, true).who, "agent");
  assert.equal(suggestAssignee({ title: "2 — Merge Velocity's OpenRouter change", owner: false, sourceKind: "doc" }, true).who, "owner", "a numbered instruction still starts with its verb");
  assert.equal(suggestAssignee({ title: "Store the Stripe API key in Railway", owner: false, sourceKind: "doc" }, true).who, "owner", "secrets wherever they appear");
  // found in the real repositories: features and findings that only mention these words
  assert.equal(suggestAssignee({ title: "Merge variable live-resolution at send: recent news, job changes, funding events", owner: false, sourceKind: "doc" }, true).who, "agent");
  assert.equal(suggestAssignee({ title: "Security: password-policy section (min length, complexity, rotation) — deferred", owner: false, sourceKind: "doc" }, true).who, "agent");
  assert.equal(suggestAssignee({ title: "Auth is client-side only; passwords live in the JSON blob and /api/* is fully open", owner: false, sourceKind: "doc" }, true).who, "agent");
  assert.equal(suggestAssignee({ title: "Publish → Publisher rename and the move to /publisher/: done 23 Sept", owner: false, sourceKind: "doc" }, true).who, "agent");
  assert.equal(suggestAssignee({ title: "Review the plan and approve it", owner: false, sourceKind: "doc" }, true).who, "owner");
  assert.equal(suggestAssignee({ title: "Paste the three app secrets", owner: false, sourceKind: "doc" }, true).who, "owner");
});

t("the best place: teammate, then this machine, then LAN; Claude before Codex", () => {
  const places = [
    { kind: "machine", local: false, lan: false, tool: "claude", id: "far" },
    { kind: "machine", local: false, lan: true, tool: "codex", id: "lan-codex" },
    { kind: "machine", local: true, tool: "codex", id: "here-codex" },
    { kind: "machine", local: true, tool: "claude", id: "here-claude" },
  ];
  assert.equal(pickPlace(places).id, "here-claude");
  assert.equal(pickPlace([...places, { kind: "teammate", id: "ada" }]).id, "ada");
  assert.equal(pickPlace(places.filter((p) => !p.local)).id, "lan-codex");
  assert.equal(pickPlace([]), null);
});

t("the owner's coding Bot: cleaned, and preferred only where a machine with it has the folder (2026-12-12)", () => {
  assert.deepEqual(cleanCoder({ tool: "hermes", bot: "neon" }), { tool: "hermes", bot: "neon" });
  for (const bad of [null, {}, { tool: "claude", bot: "neon" }, { tool: "hermes", bot: "Neon" }, { tool: "hermes", bot: "../x" }, { tool: "hermes", bot: "default" }, { tool: "hermes", bot: "a b" }]) assert.equal(cleanCoder(bad), undefined);
  const neon = { tool: "hermes", bot: "neon" };
  const places = [
    { kind: "teammate", id: "ada" },
    { kind: "machine", local: true, tool: "claude", id: "here-claude" },
    { kind: "machine", local: false, lan: true, tool: "hermes", bot: "neon", id: "legion-neon" },
    { kind: "machine", local: false, lan: true, tool: "hermes", bot: "other", id: "legion-other" },
  ];
  assert.deepEqual(preferCoder(places, neon).map((p) => p.id), ["legion-neon"]);
  assert.equal(pickPlace(preferCoder(places, neon)).id, "legion-neon"); // over a teammate and this machine's Claude
  const noNeon = places.filter((p) => p.bot !== "neon");
  assert.equal(preferCoder(noNeon, neon), noNeon); // none has the folder: the usual rules, same list
  assert.equal(pickPlace(preferCoder(noNeon, neon)).id, "ada");
  assert.equal(preferCoder(places, undefined), places); // not set: unchanged
});

t("the owner's job rules, the model menus and the picker's answer (2026-12-12)", () => {
  // cleaning: a rule needs a condition and a target; junk is dropped, never passed on
  const rs = cleanRoutes([
    { id: "usip", name: "usip to neon", repos: ["igrant9679/USIP"], to: { tool: "hermes", bot: "neon", model: "gemini-4-hydrogen" } },
    { area: "CommunityForce", to: { tool: "claude", model: "opus" } },
    { words: ["Docs", "readme", "x"], to: { tool: "claude", model: "haiku" }, on: false },
    { repos: ["a/b"], to: {} },
    { to: { tool: "claude" } },
    { repos: ["a/b"], to: { tool: "claude", model: "opus; rm -rf /" } },
    { repos: ["../x"], words: ["deploy"], to: { tool: "nope", host: "IdrisLegion7" } },
    "junk",
  ]);
  assert.equal(rs.length, 5);
  assert.deepEqual(rs[0], { id: "usip", on: true, name: "usip to neon", repos: ["igrant9679/usip"], to: { tool: "hermes", bot: "neon", model: "gemini-4-hydrogen" } });
  assert.deepEqual(rs[2].words, ["docs", "readme"]);
  assert.equal(rs[2].on, false);
  assert.deepEqual(rs[3].to, { tool: "claude" }); // the bad model is dropped, the rule kept
  assert.deepEqual(rs[4], { ...rs[4], words: ["deploy"], to: { host: "IdrisLegion7" } });
  assert.equal(rs[4].repos, undefined);
  assert.equal(cleanRoutes("x"), undefined);

  // matching: every part the rule has must hold; words are whole words
  const usip = { repo: "igrant9679/usip", title: "Fix the login page", area: null };
  assert.equal(routeMatches(usip, rs[0]), true);
  assert.equal(routeMatches({ ...usip, repo: "igrant9679/createup" }, rs[0]), false);
  assert.equal(routeMatches({ repo: null, title: "Plan the launch", area: "CommunityForce" }, rs[1]), true);
  assert.equal(routeMatches({ repo: null, title: "Plan the launch", area: "LSI Media" }, rs[1]), false);
  const docs = { ...rs[2], on: true };
  assert.equal(routeMatches({ repo: "a/b", title: "Update the README for v2" }, docs), true);
  assert.equal(routeMatches({ repo: "a/b", title: "Write documentation" }, docs), false);
  assert.equal(routeMatches({ repo: "a/b", title: "x", text: "see the docs folder" }, docs), true);
  assert.equal(routeMatches({ repo: "a/b", title: "Update the README" }, rs[2]), false); // off

  // applying: the first rule with a place wins, with its model; a rule with no place is skipped
  const places = [
    { kind: "machine", tool: "claude", host: "WIN-C2ANEVBHN6Q", id: "r-claude" },
    { kind: "machine", tool: "claude", host: "IdrisLegion7", id: "l-claude" },
    { kind: "machine", tool: "hermes", bot: "neon", host: "IdrisLegion7", id: "l-neon" },
    { kind: "teammate", id: "ada" },
  ];
  const a1 = applyRoutes(places, usip, rs);
  assert.deepEqual(a1.places.map((p) => p.id), ["l-neon"]);
  assert.equal(a1.model, "gemini-4-hydrogen");
  assert.equal(a1.route.id, "usip");
  const noNeon = places.filter((p) => p.bot !== "neon");
  const deploy = { repo: "igrant9679/usip", title: "deploy it", area: null };
  const a2 = applyRoutes(noNeon, deploy, rs); // usip rule has no place → next match: the deploy rule's machine
  assert.deepEqual(a2.places.map((p) => p.id), ["l-claude"]);
  assert.equal(a2.model, undefined);
  const a3 = applyRoutes(noNeon, { repo: "igrant9679/usip", title: "Fix the login" }, rs);
  assert.equal(a3.route, undefined);
  assert.equal(a3.places, noNeon); // nothing fits: unchanged
  assert.equal(applyRoutes(places, usip, undefined).places, places);

  // the Bots Work must offer as places
  assert.deepEqual(routeBots(rs, { tool: "hermes", bot: "coder" }).sort(), ["coder", "neon"]);
  assert.deepEqual(routeBots(undefined, undefined), []);

  // GLM and Pi are places only when an enabled rule names them, and only where their meter is ready (2026-12-17)
  const toolRules = cleanRoutes([
    { words: ["docs"], to: { tool: "pi" } },
    { repos: ["a/b"], to: { tool: "glm" } },
    { words: ["x1"], to: { tool: "glm" }, on: false },
    { words: ["y1"], to: { tool: "hermes", bot: "qwen" } },
  ]);
  assert.equal(toolRules.length, 4);
  assert.deepEqual(toolRules[0].to, { tool: "pi" }); // "pi" is a tool a rule may name
  assert.deepEqual(routeTools(toolRules).sort(), ["glm", "pi"]);
  assert.deepEqual(routeTools([toolRules[2], toolRules[3]]), []); // off, and Hermes Bots are routeBots' job
  assert.deepEqual(routeTools(undefined), []);
  assert.equal(meterUsable("unknown"), true); // Pi's ready meter reads "unknown"
  assert.equal(meterUsable("ok"), true);
  assert.equal(meterUsable("near"), true);
  assert.equal(meterUsable("not_set_up"), false);
  assert.equal(meterUsable("limited"), false);
  assert.equal(meterUsable(undefined), false); // an older machine with no meter
  const withPi = [...places, { kind: "machine", tool: "pi", host: "IdrisLegion7", id: "l-pi" }];
  const a4 = applyRoutes(withPi, { repo: "a/b", title: "Update the docs" }, toolRules);
  assert.deepEqual(a4.places.map((p) => p.id), ["l-pi"]);
  const a5 = applyRoutes(withPi, { repo: "a/b", title: "Fix a bug" }, toolRules); // glm rule, no glm place: skipped
  assert.equal(a5.route, undefined);
  assert.equal(pickPlace(withPi.filter((p) => p.kind === "machine" && p.host === "IdrisLegion7")).id, "l-claude"); // without a rule, Claude first

  // model menus
  assert.deepEqual(modelMenu("claude"), ["opus", "sonnet", "haiku"]);
  assert.deepEqual(modelMenu("hermes", { provider: "google-ai-ultra", model: "gemini-4-neon" }), ULTRA_MODELS);
  assert.deepEqual(modelMenu("hermes", { model: "gemini-4-neon" }), ULTRA_MODELS);
  assert.deepEqual(modelMenu("hermes", { provider: "ollama", model: "qwen4" }), ["qwen4"]);
  assert.deepEqual(modelMenu("codex"), []);
  assert.deepEqual(modelMenu("hermes", null), []);

  // the picker
  assert.deepEqual(cleanPicker({ tool: "hermes", bot: "neon" }), { tool: "hermes", bot: "neon" });
  for (const bad of [null, { tool: "claude", bot: "neon" }, { tool: "hermes", bot: "default" }, { tool: "hermes", bot: "A" }]) assert.equal(cleanPicker(bad), undefined);
  const offered = [{ key: "l-neon", menu: ULTRA_MODELS }, { key: "r-claude", menu: ["opus", "sonnet", "haiku"] }];
  assert.deepEqual(checkPick({ who: "agent", place: "l-neon", model: "gemini-4-carbon", level: "easy", access: "edit", why: "small fix" }, offered), { who: "agent", place: "l-neon", model: "gemini-4-carbon", access: "edit", level: "easy", why: "small fix" });
  assert.deepEqual(checkPick({ who: "agent", place: "r-claude", model: "gemini-4-carbon" }, offered), { who: "agent", place: "r-claude", why: "" }); // model not on that place
  assert.deepEqual(checkPick({ who: "agent", place: "somewhere-else", model: "opus" }, offered), { who: "agent", why: "" }); // place not offered
  assert.equal(checkPick({ who: "maybe" }, offered).who, null);
  assert.equal(checkPick({ who: "owner", why: "x".repeat(500) }, offered).why.length, 200);
});

console.log(`\n${n} tests passed`);
