// node scripts/test-codex-signin.mjs : Codex's sign-in really tried, and signed in again from Daedalus (rule 267): the
// rules, and whole conversations with a stand-in for Codex's app-server that answers in the words of the real one
// (0.180.0, asked in a throwaway folder). No real Codex, vault, network or account.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); }
  catch (e) { if (/^\\.\\.?\\//.test(specifier) && !/\\.[cm]?[jt]sx?$/.test(specifier)) return next(specifier + ".ts", context); throw e; }
}`), import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const lib = (f) => pathToFileURL(path.join(here, "..", "lib", f)).href;
let n = 0;
const ok = (name) => (n++, console.log("ok -", name));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-codex-signin-"));
const home = path.join(tmp, "home");
const codexHome = path.join(home, ".codex");
fs.mkdirSync(codexHome, { recursive: true });
fs.mkdirSync(path.join(tmp, "vault"));
fs.mkdirSync(path.join(tmp, "data"));
const auth = path.join(codexHome, "auth.json");
const PAGE = "https://auth.openai.com/codex/device";
const REFUSED = 'failed to fetch codex rate limits: GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized; content-type=text/plain; body={ "error": { "message": "Your authentication token is not from a valid issuer.", "code": "invalid_issuer" } }';
const fake = path.join(tmp, "fake.mjs");
fs.writeFileSync(fake, `
import fs from "node:fs";
import path from "node:path";
const dir = ${JSON.stringify(tmp)}, auth = ${JSON.stringify(auth)};
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const log = (t) => fs.appendFileSync(path.join(dir, "calls.txt"), t + "\\n");
const mode = () => { try { return fs.readFileSync(path.join(dir, "mode.txt"), "utf8"); } catch { return ""; } };
log("start " + process.argv.slice(2).join(" ") + " | key " + (process.env.OPENAI_API_KEY ?? "none"));
let login = null, buf = "";
const poll = setInterval(() => {
  if (!login) return;
  const m = mode();
  if (m === "approve" || m === "approve-other") {
    fs.writeFileSync(auth, JSON.stringify({ who: m === "approve" ? "one" : "two" }));
    say({ method: "account/login/completed", params: { loginId: login, success: true, error: null } });
    login = null;
  } else if (m === "expire") { say({ method: "account/login/completed", params: { loginId: login, success: false, error: "device auth timed out after 15 minutes" } }); login = null; }
}, 20);
process.stdin.on("end", () => { clearInterval(poll); process.exit(0); });
process.stdin.on("data", (d) => {
  buf += d;
  for (let i = buf.indexOf("\\n"); i >= 0; i = buf.indexOf("\\n")) {
    const j = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    log(j.method);
    if (j.method === "initialize") { say({ id: j.id, result: { userAgent: "x" } }); say({ method: "remoteControl/status/changed", params: { status: "disabled" } }); }
    else if (j.method === "account/rateLimits/read") {
      const m = mode();
      const who = fs.existsSync(auth) ? JSON.parse(fs.readFileSync(auth, "utf8")).who : null;
      if (m === "offline") say({ id: j.id, error: { code: -32603, message: "failed to fetch codex rate limits: error sending request for url (https://chatgpt.com/backend-api/wham/usage)" } });
      else if (!who) say({ id: j.id, error: { code: -32600, message: "codex account authentication required to read rate limits" } });
      else if (who === "dead" || (m === "once" && !fs.existsSync(path.join(dir, "asked.txt")))) { fs.writeFileSync(path.join(dir, "asked.txt"), "1"); say({ id: j.id, error: { code: -32603, message: ${JSON.stringify(REFUSED)} } }); }
      else say({ id: j.id, result: { rateLimits: { primary: { usedPercent: 12.4, windowDurationMins: 10080, resetsAt: 1799250429 }, secondary: null, planType: "prolite", rateLimitReachedType: null }, accountId: "acct-" + who } });
    } else if (j.method === "account/login/start") {
      if (mode() === "old") say({ id: j.id, error: { code: -32600, message: "Invalid request: unknown variant \`chatgptDeviceCode\`, expected one of \`apiKey\`, \`chatgpt\`" } });
      else { login = "login-" + process.pid; say({ id: j.id, result: { type: "chatgptDeviceCode", loginId: login, verificationUrl: mode() === "elsewhere" ? "https://openai.example/codex/device" : "${PAGE}", userCode: "AB12-CDE34" } }); }
    } else if (j.method === "account/login/cancel") { say({ id: j.id, result: { status: "canceled" } }); say({ method: "account/login/completed", params: { loginId: j.params.loginId, success: false, error: "Login was not completed" } }); login = null; }
  }
});
`);
Object.assign(process.env, { USERPROFILE: home, HOME: home, CODEX_HOME: codexHome, VAULT_DIR: path.join(tmp, "vault"), MC_NO_PEER: "1", MC_NO_BACKGROUND: "1", OPENAI_API_KEY: "made-up" });
process.chdir(tmp);

const R = await import(lib("codexSignInRules.ts"));
const C = await import(lib("codexSignIn.ts"));
const { signedInSince } = await import(lib("claudeSignInRules.ts"));
const mode = (m) => fs.writeFileSync(path.join(tmp, "mode.txt"), m);
const calls = () => fs.readFileSync(path.join(tmp, "calls.txt"), "utf8").trim().split("\n");
const signIn = (who) => fs.writeFileSync(auth, JSON.stringify({ who }));
const wait = async (f, ms = 15_000) => {
  for (const t = Date.now(); Date.now() - t < ms; ) {
    const v = f();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("waited too long");
};
const DAY = 86400e3;

try {
  // ─── rules ───
  assert.equal(R.codexPageOk(PAGE), PAGE);
  for (const bad of ["http://auth.openai.com/codex/device", "https://auth.openai.com.evil.example/codex/device", "https://auth.openai.com/authorize", `${PAGE}?next=https://evil.example`, `${PAGE}#x`, "https://a:b@auth.openai.com/codex/device", "https://auth.openai.com:8443/codex/device", "javascript:alert(1)", 5, null]) assert.equal(R.codexPageOk(bad), null, String(bad));
  assert.deepEqual(R.codexPage({ verificationUrl: PAGE, userCode: "AB12-CDE34" }), { url: PAGE, code: "AB12-CDE34" });
  assert.deepEqual(R.codexPage({ url: PAGE, code: "ABCD-EFGH" }), { url: PAGE, code: "ABCD-EFGH" });
  for (const bad of [{ url: PAGE }, { url: PAGE, code: "<b>AB12</b>" }, { url: PAGE, code: "ab12-cde34" }, { url: "https://x.example", code: "ABCD-EFGH" }, null, "x"]) assert.equal(R.codexPage(bad), null);
  ok("only OpenAI's own page and a real code are shown");

  assert.equal(R.codexLink("WIN-07"), "/settings#codex=WIN-07");
  assert.equal(R.codexLink("WIN-07", { front: "https://front.example/", env: "net1" }), "https://front.example/_front/env/net1?to=/settings#codex=WIN-07");
  assert.equal(R.codexFromHash("#codex=WIN-07"), "WIN-07");
  for (const bad of ["", "#codex=", "#claude=WIN-07", "#codex=<b>", "#codex=a b"]) assert.equal(R.codexFromHash(bad), null, bad);
  assert.deepEqual([R.codexTarget("codex"), R.codexTarget("codex/code"), R.codexTarget("claude"), R.codexTarget(undefined)], [true, false, false, false]);
  ok("a card's link names the machine after the #, here or on another network");

  const now = Date.now();
  assert.deepEqual(R.codexAnswer({ error: REFUSED }, now), { kind: "no", error: "OpenAI doesn't accept it any more" });
  for (const no of ["codex account authentication required to read rate limits", "Your access token could not be refreshed. Please log out and sign in again.", "Your access token could not be refreshed because your refresh token was already used."]) assert.equal(R.codexAnswer({ error: no }, now).kind, "no", no);
  for (const maybe of ["error sending request for url (https://chatgpt.com/backend-api/wham/usage)", "failed: 503 Service Unavailable", "failed: 403 Forbidden", "Codex took too long to answer", "Codex ended without an answer", "Invalid request: unknown variant `account/rateLimits/read`, expected one of `initialize`"]) assert.equal(R.codexAnswer({ error: maybe }, now).kind, "unknown", maybe);
  assert.equal(R.codexAnswer({ result: {} }, now).kind, "unknown");
  ok("only OpenAI's no counts as one: no network, a busy server or an older Codex says nothing about the sign-in");

  const good = { state: "ok", at: now, fileAt: 5, okAt: now };
  assert.deepEqual([R.timeToProve(null, 5, now, false), R.timeToProve(good, 5, now + 3600e3, false), R.timeToProve(good, 6, now + 60_000, false), R.timeToProve(good, 5, now + DAY / 2 + 1, false), R.timeToProve(good, 5, now + 60_000, true), R.timeToProve(good, 5, now + 5_000, true)], [true, false, true, true, true, false]);
  const no = { kind: "no", error: "it ran out" };
  const f1 = R.nextCodex(good, { signedIn: true, answer: no, fileAt: 5 }, now + 10);
  assert.deepEqual([f1.state, f1.since, f1.okAt, f1.error], ["failing", now + 10, now, "it ran out"]);
  const f2 = R.nextCodex(f1, { signedIn: false, fileAt: 0 }, now + 20);
  assert.deepEqual([f2.state, f2.since], ["out", now + 10], "one stretch without a working sign-in");
  assert.deepEqual([R.timeToProve(f1, 5, now + 60_000, false), R.timeToProve(f1, 9, now + 60_000, false), R.timeToProve(f1, 5, now + 2 * 3600e3, false)], [false, true, true]);
  assert.equal(R.nextCodex(f1, { signedIn: true, answer: { kind: "unknown", why: "x" }, fileAt: 5 }, now + 30), f1, "no network changes nothing");
  assert.equal(R.nextCodex(null, { signedIn: false, fileAt: 0 }, now).state, "never");
  assert.equal(R.nextCodex(null, { signedIn: false, before: true, fileAt: 0 }, now).state, "out", "it has Codex sessions, so it was signed in once");
  assert.deepEqual([R.codexOutNow(f1, 5), R.codexOutNow(f1, 6), R.codexOutNow(good, 5), R.codexOutNow(null, 5), R.codexOutNow({ state: "never", at: 1, fileAt: 0 }, 0)], ["failing", undefined, undefined, undefined, undefined]);
  ok("asked twice a day, at once when its file changed; work stays away only until somebody signed in since");

  // ─── reports, from this network and another ───
  const rep = (codex, level = "warn", detail = "") => ({ checkedAt: now, checks: [{ id: "codex-login", level, detail, codex }] });
  const nodes = [{ host: "WIN-07", label: "Desk", online: true, button: true }, { host: "WIN-08", online: false }, { host: "WIN-09" }, { host: "WIN-10" }, { host: "WIN-11" }];
  const reports = { "WIN-07": rep({ state: "failing", since: now - 2 * 3600e3, error: "it ran out" }), "WIN-08": rep({ state: "out", since: now - 3 * DAY }), "WIN-09": rep({ state: "never" }, "info"), "WIN-10": { checkedAt: now, checks: [{ id: "codex-login", level: "warn", detail: "Signed out." }] }, "WIN-11": { ...rep({ state: "out", since: 1 }), checkedAt: now - DAY } };
  const p = R.codexProblems(nodes, reports, now);
  assert.deepEqual(p.map((m) => m.host), ["WIN-07", "WIN-08"], "never signed in, an older version's words and an old report make no card");
  const c1 = R.codexCard(p[0], null, now), c2 = R.codexCard(p[1], { id: "net1", name: "Acme" }, now);
  assert.equal(c1.title, "Sign in to Codex again on Desk");
  assert.match(c1.body, /stopped working 2 hours ago: it ran out\. Daedalus gives its work to other tools.*you get a code and enter it on OpenAI's page/);
  assert.match(c2.body, /was signed out 3 days ago\..*codex login.*WIN-08 is off right now\./);
  assert.match(c2.id, /^fleet:codex-net:net1:WIN-08:\d+$/);
  for (const c of [c1, c2]) assert.match(c.id, R.CODEX_CARD_RE);
  assert.doesNotMatch("fleet:signin:WIN-07:1", R.CODEX_CARD_RE);
  const sent = JSON.parse(JSON.stringify(p));
  assert.deepEqual(R.cleanCodexMachines(sent, now).map((m) => [m.host, m.label, m.state, m.button ?? false]), [["WIN-07", "Desk", "failing", true], ["WIN-08", "WIN-08", "out", false]]);
  assert.deepEqual(R.cleanCodexMachines([{ host: "a b", state: "out" }, { host: "WIN-1", state: "ok" }, null, { host: "WIN-2", state: "out", label: "<b>x</b>", error: "someone@example.com", since: now + DAY }], now), [{ state: "out", host: "WIN-2", label: "bxb", online: true }]);
  assert.deepEqual([R.codexLoginOf({ checkedAt: 5, checks: [{ id: "codex-login", level: "ok", detail: "Signed in using ChatGPT." }] }), R.codexLoginOf({ checks: [{ id: "codex-login", level: "skip" }] }), R.codexLoginOf(undefined)], [{ state: "ok", at: 5 }, { state: "none" }, { state: "unknown" }]);
  ok("a card for a sign-in that worked and stopped; none for a machine that never had one; nothing from elsewhere is trusted");

  // ─── is it really signed in? ───
  const use = { bin: process.execPath, pre: [fake], file: path.join(tmp, "data", "codex-signin.json") };
  signIn("one");
  mode("");
  let m = await C.proveCodex({ signedIn: true }, use);
  assert.deepEqual([m.state, m.limits.plan, m.limits.primary.used_percent, R.limitWords(m.limits)], ["ok", "prolite", 12.4, "Pro Lite plan, 12% of the week used"]);
  assert.match(m.account, /^[0-9a-f]{12}$/, "a fingerprint, not the account");
  assert.doesNotMatch(fs.readFileSync(use.file, "utf8"), /acct-/);
  assert.match(calls()[0], /^start app-server \| key none$/, "no API key is passed on");
  const asks = () => calls().filter((x) => x === "account/rateLimits/read").length;
  const before = asks();
  await C.proveCodex({ signedIn: true }, use);
  assert.equal(asks(), before, "not asked again within twelve hours");
  signIn("dead");
  fs.utimesSync(auth, new Date(now + 5000), new Date(now + 5000));
  m = await C.proveCodex({ signedIn: true }, use);
  assert.deepEqual([m.state, asks() - before], ["failing", 2], "a no is asked for twice");
  assert.equal(C.codexSignedOut(), "failing");
  mode("offline");
  assert.equal((await C.proveCodex({ signedIn: true, fresh: true }, use)).state, "failing");
  signIn("one");
  fs.utimesSync(auth, new Date(now + 9000), new Date(now + 9000));
  assert.equal(C.codexSignedOut(), undefined, "somebody signed in since: it is worth a try");
  mode("once");
  assert.equal((await C.proveCodex({ signedIn: true }, use)).state, "ok", "another Codex had just renewed it");
  ok("“Logged in” is tried with a question to OpenAI, kept, and asked twice before it counts as a no");

  // ─── a whole sign-in ───
  signIn("one");
  mode("");
  const said = [];
  const run = C.runCodexSignIn("codex", "WIN-07", (t) => said.push(t), use);
  assert.deepEqual(await wait(() => C.waitingCodexPage()), { url: PAGE, code: "AB12-CDE34" });
  assert.match(said.at(-1), /Waiting for you/);
  assert.equal(JSON.parse(fs.readFileSync(auth, "utf8")).who, "one", "the old sign-in stays while it waits");
  mode("approve");
  const done = await run;
  assert.equal(done, "WIN-07 is signed in to Codex, and OpenAI answered for it (Pro Lite plan, 12% of the week used).");
  assert.equal(C.waitingCodexPage(), null);
  for (const t of [...said, done]) assert.doesNotMatch(t, /AB12|https:|acct-/, "the code is never in the job");
  assert.equal(signedInSince([{ setupAction: "codex-signin", host: "WIN-07", status: "done", reply: done, finishedAt: 100 }], "win-07", 50, "codex-signin", R.CODEX_SIGNED_IN_RE), 100, "and it settles the card at once");
  ok("the code is entered in any browser; Codex hears it from OpenAI, and the new sign-in is tried");

  mode("");
  const other = C.runCodexSignIn("codex", "WIN-07", () => {}, use);
  await wait(() => C.waitingCodexPage());
  mode("approve-other");
  assert.match(await other, /This is a different ChatGPT account than it had, so its work now counts/);
  ok("another account than before is said plainly");

  signIn("one");
  mode("");
  const first = C.runCodexSignIn("codex", "WIN-07", () => {}, use);
  await wait(() => C.waitingCodexPage());
  const second = C.runCodexSignIn("codex", "WIN-07", () => {}, use);
  assert.match(await first, /newer sign-in was started/);
  await wait(() => C.waitingCodexPage());
  C.dropCodexSignIn();
  assert.equal(await second, "Cancelled. Nothing was changed on WIN-07.");
  assert.equal(calls().filter((x) => x === "account/login/cancel").length, 2, "Codex is told, so the code is worth nothing any more");
  assert.equal(JSON.parse(fs.readFileSync(auth, "utf8")).who, "one");
  ok("a second press ends the first one, and Cancel leaves the old sign-in as it was");

  mode("expire");
  await assert.rejects(C.runCodexSignIn("codex", "WIN-07", () => {}, use), /The code ran out before it was entered\. Nothing was changed on WIN-07\./);
  mode("old");
  await assert.rejects(C.runCodexSignIn("codex", "WIN-07", () => {}, use), /didn't work: Codex there is too old for this\. Update it under Versions, then try again\. Nothing was changed/);
  mode("elsewhere");
  await assert.rejects(C.runCodexSignIn("codex", "WIN-07", () => {}, use), /didn't give OpenAI's page and a code\. Nothing was changed/);
  await assert.rejects(C.runCodexSignIn("codex/x", "WIN-07", () => {}, use), /bad setup change/);
  assert.equal(C.waitingCodexPage(), null);
  ok("a code that ran out, an older Codex and a page that isn't OpenAI's end in plain words");

  // ─── where work goes ───
  const { toolUsable, blockedReason } = await import(lib("runPlacement.ts"));
  const at = (signIn) => ({ host: "WIN-07", online: true, home: false, subs: [{ tool: "codex", status: "ok", ...(signIn ? { signIn } : {}) }, { tool: "claude", status: "ok" }] });
  assert.deepEqual([toolUsable(at(), "codex"), toolUsable(at("failing"), "codex"), toolUsable(at("failing"), "claude")], [true, false, true]);
  assert.equal(blockedReason(at("out"), { id: "t" }, "codex"), "Codex is signed out there");
  ok("no Codex work goes to a machine whose Codex is signed out; its Claude work does");
  console.log(`\n${n} ok`);
} finally {
  process.chdir(os.tmpdir());
  // the last stand-in is still closing, and Windows keeps its folder until it has
  for (let i = 0; i < 40; i++) {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
      break;
    } catch (e) {
      if (i === 39) console.log(`left behind: ${tmp} (${e.code})`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}
process.exit(0);
