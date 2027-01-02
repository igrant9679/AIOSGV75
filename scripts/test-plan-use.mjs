import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 277: how much of a Claude plan is used, from the line every headless run prints: the rules alone, then the real
// `runClaudeText` (lib/runners.ts) with a stand-in `claude`, and the store it fills, in a folder of its own.
// Run: node --experimental-transform-types scripts/test-plan-use.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.PLAN_TEST_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-plan-"));
  for (const d of ["data", "vault", "home", "bin"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  // the stand-in: what it prints is in say.txt, in pieces that cut lines and letters in two
  fs.writeFileSync(path.join(dir, "bin", "fake.js"), `const b = require("fs").readFileSync(process.env.PLAN_TEST_DIR + "/say.txt"); require("fs").writeFileSync(process.env.PLAN_TEST_DIR + "/args.txt", process.argv.slice(2).join(" ")); (async () => { for (let i = 0; i < b.length; i += 700) { process.stdout.write(b.subarray(i, i + 700)); await new Promise((r) => setTimeout(r, 2)); } })();`);
  fs.writeFileSync(path.join(dir, "bin", "claude.cmd"), `@"${process.execPath}" "%~dp0fake.js" %*\r\n`);
  fs.writeFileSync(path.join(dir, "bin", "claude"), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake.js" "$@"\n`, { mode: 0o755 });
  const home = path.join(dir, "home");
  const env = { ...process.env, PLAN_TEST_DIR: dir, VAULT_DIR: path.join(dir, "vault"), USERPROFILE: home, HOME: home, APPDATA: home, LOCALAPPDATA: home, PORT: "9" };
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  env[key] = `${path.join(dir, "bin")}${path.delimiter}${env[key]}`;
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env });
  for (let i = 0; i < 20; i++)
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  process.exit(r.status ?? 1);
}
const DIR = process.env.PLAN_TEST_DIR;
const W = (globalThis.__p = { account: "abc123", subs: [], remote: [], asked: 0, onAsk: null });
const stubs = {
  "./sessions": `const w = globalThis.__p; export const claudeAccountLabel = async () => ({ label: "Claude", account: w.account }); export const sessionsSnapshot = async () => ({ sessions: [], subscriptions: w.subs });`,
  "./sessionShare": `const w = globalThis.__p; export const mergeRemoteSessions = async () => ({ sessions: [], remote: w.remote });`,
  "./githubReport": `const w = globalThis.__p; export const claudeHere = async () => { w.asked++; await w.onAsk?.(); return { text: "ok" }; };`,
};
const plain = new Set(["./vault", "./netSettings", "./agents-config", "./registry", "./retrieval", "./usage", "./nousModels", "./sessionTools"]);
registerHooks({
  resolve: (s, c, next) => (s in stubs || (plain.has(s) && /runners\.ts$/.test(c.parentURL ?? "")) ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) =>
    u.startsWith("stub:")
      ? { format: "module", shortCircuit: true, source: stubs[u.slice(5)] ?? `const f = () => undefined; export const vaultInfo = () => ({ base: process.env.VAULT_DIR }); export { f as productName, f as readRegistry, f as isLocalEndpoint, f as gatherContext, f as memoryBlock, f as memorySystemBlock, f as recordUsage, f as needsWeb, f as pickHermesModel, f as hermesToolsets }; export const AGENT_DEFS = []; export const EMPTY_CONTEXT = {};` }
      : next(u, c),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
const P = await lib("planUseRules");
const U = await lib("planUse");
const { runClaudeText } = await lib("runners");
let n = 0;
const t = async (name, fn) => {
  await fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};
const H = 3_600_000;
const now = Date.now();
const event = (windows, more = {}) => ({ type: "rate_limit_event", rate_limit_info: { status: "allowed", resetsAt: Math.round((now + 90 * H) / 1000), rateLimitType: "seven_day", isUsingOverage: false, ...(windows ? { unifiedWindows: windows } : {}), ...more } });
const sec = (ms) => Math.round(ms / 1000);

await t("the line of a run, in every shape seen: shares, several limits, an older one without the list", () => {
  assert.deepEqual(P.readRateEvent(event({ seven_day: { utilization: 0.15, resetsAt: sec(now + 90 * H), status: "allowed" } }), now), [{ label: "weekly", used: 15, resetsAt: sec(now + 90 * H) * 1000, at: now }]);
  assert.deepEqual(P.readRateEvent(event({ five_hour: { utilization: 0.4 }, seven_day: { utilization: 0.823 }, seven_day_opus: { utilization: 1.02 } }), now).map((w) => [w.label, w.used]), [["5h window", 40], ["weekly", 82], ["weekly, Opus", 100]]);
  assert.deepEqual(P.readRateEvent(event(null, { utilization: 0.5, rateLimitType: "five_hour" }), now).map((w) => [w.label, w.used]), [["5h window", 50]]);
  for (const e of [null, {}, { type: "result" }, event(null), event({ seven_day: {} }), event({ "../x": { utilization: 0.5 } }), { type: "rate_limit_event" }]) assert.deepEqual(P.readRateEvent(e, now), []);
});
await t("rule 378: what the same line says about extra usage", () => {
  const says = (more) => P.readExtra(event(null, more), now)?.says;
  assert.equal(says({ overageStatus: "rejected", overageDisabledReason: "org_level_disabled" }), "off");
  assert.equal(says({ overageStatus: "rejected" }), "off");
  assert.equal(says({ overageStatus: "rejected", overageDisabledReason: "out_of_credits" }), "empty");
  assert.equal(says({ overageStatus: "rejected", overageDisabledReason: "org_level_disabled_until" }), "empty", "a spending cap was reached");
  for (const why of ["overage_not_provisioned", "seat_tier_level_disabled", "member_zero_credit_limit", "a later version's word"]) assert.equal(says({ overageStatus: "rejected", overageDisabledReason: why }), "off");
  for (const why of ["unknown", "fetch_error"]) assert.equal(says({ overageStatus: "rejected", overageDisabledReason: why }), undefined, "it couldn't find out: nothing is claimed");
  assert.equal(P.readExtra(event(null, { isUsingOverage: true, resetsAt: sec(now + H) }), now).until, sec(now + H) * 1000);
  assert.equal(says({ overageStatus: "allowed" }), "on");
  assert.equal(says({ overageStatus: "allowed_warning" }), "on");
  assert.equal(says({ overageStatus: "allowed", isUsingOverage: true }), "using");
  assert.equal(says({}), undefined, "an older version doesn't say");
  for (const e of [null, {}, { type: "result" }, { type: "rate_limit_event" }, { type: "rate_limit_event", rate_limit_info: "x" }]) assert.equal(P.readExtra(e, now), null);
  for (const x of [null, "off", { says: "maybe", at: 1 }, { says: "on" }]) assert.equal(P.cleanExtra(x), undefined);
  assert.deepEqual(P.cleanExtra({ says: "on", at: 5, more: "x" }), { says: "on", at: 5 });
  for (const x of ["off", "on", "using", "empty"]) assert.match(P.extraWords({ says: x, at: 1 }), /\.$/);
  // the switch in the login's own profile, known before anything ran here
  assert.deepEqual(P.switchOf({ hasExtraUsageEnabled: true, profileFetchedAt: 7 }), { says: "on", at: 7, switch: true });
  assert.deepEqual(P.cleanExtra(P.switchOf({ hasExtraUsageEnabled: false, profileFetchedAt: 7 })), { says: "off", at: 7, switch: true });
  for (const x of [undefined, null, {}, { hasExtraUsageEnabled: null, profileFetchedAt: 7 }, { hasExtraUsageEnabled: true }]) assert.equal(P.switchOf(x), undefined);
});
await t("readings put together: the newest of each limit, without those that have started again", () => {
  const w = (label, used, at, resetsAt) => ({ label, used, at, ...(resetsAt ? { resetsAt } : {}) });
  assert.deepEqual(P.mergeWindows([[w("weekly", 40, now - H, now + H), w("5h window", 90, now - 6 * H, now - H)], undefined, [w("weekly", 44, now, now + H)]], now), [w("weekly", 44, now, now + H)]);
  assert.deepEqual(P.cleanWindows([{ label: "weekly", used: 140, at: 5, extra: "x" }, { label: 5, used: 1, at: 1 }, "x", null]), [{ label: "weekly", used: 100, at: 5 }]);
  assert.deepEqual(P.cleanWindows("no"), []);
});
await t("time to leave the rest to the owner: the limit that takes longest to start again", () => {
  const ws = [{ label: "5h window", used: 95, resetsAt: now + H, at: now }, { label: "weekly", used: 81, resetsAt: now + 50 * H, at: now }];
  assert.equal(P.pastShare(ws, 20, now).label, "weekly");
  assert.equal(P.pastShare(ws, 10, now).label, "5h window");
  assert.equal(P.pastShare(ws, 0, now), null, "all of it is the run's");
  assert.equal(P.pastShare(ws, 20, now + 60 * H), null, "both have started again");
  assert.deepEqual(["weekly", "weekly, Opus", "5h window", "daily", "strange"].map(P.windowWords), ["this week's plan", "this week's plan for Opus", "this 5-hour window", "today's plan", "the plan"]);
});

const say = (...lines) => fs.writeFileSync(path.join(DIR, "say.txt"), lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n"));
const file = path.join(DIR, "data", "plan-use.json");
await t("a small call: the answer as before, and the plan's figure kept on the way", async () => {
  const long = "Für alle — ".repeat(400) + "✓";
  say({ type: "system", subtype: "init", session_id: "s1" }, event({ seven_day: { utilization: 0.31, resetsAt: sec(now + 90 * H) } }), { type: "assistant", message: { content: [{ type: "text", text: 'It said {"type":"result"} once.' }] } }, { type: "result", subtype: "success", is_error: false, result: long, session_id: "s1", total_cost_usd: 0.01, usage: { input_tokens: 5, output_tokens: 7 } });
  const r = await runClaudeText("hello", ["--model", "haiku"], DIR);
  assert.equal(r.text, long, "no letter was broken by the pieces it came in");
  assert.deepEqual([r.error, r.costUsd, r.tokensIn, r.tokensOut, r.sessionId], [undefined, 0.01, 5, 7, "s1"]);
  assert.match(fs.readFileSync(path.join(DIR, "args.txt"), "utf8"), /^-p --output-format stream-json --verbose --model haiku/);
  await new Promise((x) => setTimeout(x, 150));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).accounts.abc123.map((w) => [w.label, w.used]), [["weekly", 31]]);
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /@/);
});
await t("rule 378: extra usage is kept beside the figures, and neither loses the other", async () => {
  await U.noteRate(event(null, { overageStatus: "allowed", isUsingOverage: true }));
  assert.equal((await U.planExtra("abc123")).says, "using", "also from a line without a figure");
  assert.equal((await U.planWindows("abc123"))[0].used, 31);
  await U.noteRate(event({ seven_day: { utilization: 0.31, resetsAt: sec(now + 90 * H) } }));
  assert.equal((await U.planExtra("abc123")).says, "using", "a line that doesn't say changes nothing");
  await U.noteRate(event(null, { overageStatus: "allowed", isUsingOverage: false }));
  assert.equal((await U.planExtra("abc123")).says, "using", "nor does the next small call, which wasn't charged");
  await U.noteRate(event(null, { overageStatus: "rejected", overageDisabledReason: "org_level_disabled" }));
  assert.equal((await U.planExtra("abc123")).says, "off");
  assert.equal(await U.planExtra("other"), undefined);
  assert.equal(await U.planExtra(undefined), undefined);
  W.subs = [{ tool: "claude", account: "abc123", label: "Claude", accountLabel: "Nina's login", tokens5h: 0, tokens7d: 0, status: "ok", note: "", extra: { says: "off", at: now - H } }];
  W.remote = [{ host: "PC2", label: "Office PC", subscriptions: [{ ...W.subs[0], extra: { says: "using", at: now } }] }, { host: "PC3", label: "Shed PC", subscriptions: [{ ...W.subs[0], account: "zzz", extra: { says: "using", at: now - 9 * H } }] }];
  assert.deepEqual(await U.chargedNow(), [{ account: "claude:abc123", label: "Nina's login", at: now }], "the newest of the login's machines counts; nine hours ago is over");
  W.subs = [];
  W.remote = [];
});
await t("an error stays an error, and plain words are still read", async () => {
  say({ type: "result", is_error: true, result: "Claude usage limit reached.", session_id: "s2" });
  assert.equal((await runClaudeText("x", [], DIR)).error, "Claude usage limit reached.");
  say("Credit balance is too low");
  assert.deepEqual([(await runClaudeText("x", [], DIR)).text, (await runClaudeText("x", [], DIR)).error], ["Credit balance is too low", undefined]);
  say("");
  assert.equal((await runClaudeText("x", [], DIR)).error, "no output");
});
await t("another account on this machine doesn't get the first one's figure", async () => {
  assert.equal((await U.planWindows("abc123"))[0].used, 31);
  assert.deepEqual(await U.planWindows("other"), []);
  assert.deepEqual(await U.planWindows(undefined), []);
});
await t("the newest of every machine on the account counts; Claude is asked only when nobody knows it lately", async () => {
  W.remote = [
    { subscriptions: [{ tool: "claude", account: "abc123", windows: [{ label: "weekly", used: 47, resetsAt: now + 90 * H, at: Date.now() + 1000 }] }] },
    { subscriptions: [{ tool: "claude", account: "someone-else", windows: [{ label: "weekly", used: 99, resetsAt: now + 90 * H, at: Date.now() + 9000 }] }] },
    { subscriptions: [{ tool: "claude", account: "abc123" }] },
  ];
  assert.equal((await U.planOf("claude", 30 * 60_000))[0].used, 47);
  assert.equal(W.asked, 0);
  W.remote = [];
  const old = JSON.parse(fs.readFileSync(file, "utf8"));
  old.accounts.abc123[0].at = now - 2 * H;
  fs.writeFileSync(file, JSON.stringify(old));
  assert.equal((await U.planOf("claude"))[0].used, 31, "just looking asks nobody");
  assert.equal(W.asked, 0);
  W.onAsk = () => void U.noteRate(event({ seven_day: { utilization: 0.52, resetsAt: sec(now + 90 * H) } }));
  assert.equal((await U.planOf("claude", 30 * 60_000))[0].used, 52);
  assert.equal(W.asked, 1);
});
await t("Codex's own figures work the same way, and are never asked for", async () => {
  W.subs = [{ tool: "codex", account: "c9", windows: [{ label: "weekly", used: 88, resetsAt: now + H, at: now - 5 * H }] }];
  assert.equal((await U.planOf("codex", 60_000))[0].used, 88);
  assert.deepEqual(await U.planOf("glm", 60_000), []);
  assert.equal(W.asked, 1);
});
console.log(`${n} checks passed`);
