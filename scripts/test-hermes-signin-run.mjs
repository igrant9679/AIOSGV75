// node scripts/test-hermes-signin-run.mjs : a Google AI Ultra sign-in started from Daedalus, end to end (rule 222), with
// a stand-in for Hermes that prints, waits and answers like the real one. No real Hermes, vault, network or account.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-signin-"));
fs.mkdirSync(path.join(tmp, "vault"));
fs.mkdirSync(path.join(tmp, "hermes", "profiles", "neon"), { recursive: true });
fs.mkdirSync(path.join(tmp, "hermes", "profiles", "glm"), { recursive: true });
fs.writeFileSync(path.join(tmp, "hermes", "config.yaml"), "model:\n  default: x\n  provider: nous\n");
fs.writeFileSync(path.join(tmp, "hermes", "profiles", "neon", "config.yaml"), "model:\r\n  default: gemini-4-neon\r\n  provider: google-ai-ultra\r\n");
fs.writeFileSync(path.join(tmp, "hermes", "profiles", "glm", "config.yaml"), "model:\n  default: glm-5.4\n  provider: zai\n");
// the stand-in runs before Node looks at its arguments, so the program called is node itself
const fake = path.join(tmp, "fake.mjs");
fs.writeFileSync(fake, `
import http from "node:http";
import fs from "node:fs";
const log = ${JSON.stringify(path.join(tmp, "calls.txt"))}, left = ${JSON.stringify(path.join(tmp, "left.txt"))};
const args = process.execArgv.concat(process.argv.slice(1)).join(" ");
if (process.env.FAKE_HERMES) {
  if (/auth status/.test(process.env.FAKE_ARGS ?? args) || args.includes("status")) {
    console.log("google-ai-ultra: signed in (Google AI Ultra plan)\\n  - someone@example.com (sub: 1, storage: file, re-sign in ~" + fs.readFileSync(left, "utf8") + ") [active]");
    process.exit(0);
  }
  fs.appendFileSync(log, args + "\\n");
  const state = "S".repeat(24) + process.pid;
  const code = await new Promise((done) => {
    const s = http.createServer((q, r) => {
      const u = new URL(q.url, "http://x");
      r.end("received");
      if (u.pathname === "/oauth2callback" && u.searchParams.get("state") === state) done(u.searchParams.get("error") ?? "code:" + u.searchParams.get("code"));
    });
    s.listen(0, "127.0.0.1", () => console.log("\\nOpen this URL to authorize Hermes with Google AI Ultra plan:\\n  https://accounts.google.com/o/oauth2/v2/auth?client_id=1&redirect_uri=" + encodeURIComponent("http://127.0.0.1:" + s.address().port + "/oauth2callback") + "&state=" + state + "\\n"));
  });
  if (code === "access_denied") console.log("Google AI Ultra plan sign-in was canceled. Existing accounts were kept unchanged.");
  else if (code !== "code:4/good") { console.error("Error: token exchange failed (invalid_grant) for someone@example.com"); process.exit(1); }
  else { fs.writeFileSync(left, "6d"); console.log("Signed in to Google AI Ultra plan (someone@example.com); credential abc123 added to the pool."); }
  process.exit(0);
}
`);
fs.writeFileSync(path.join(tmp, "left.txt"), "1d");
Object.assign(process.env, { HERMES_HOME: path.join(tmp, "hermes"), HERMES_BIN: process.execPath, VAULT_DIR: path.join(tmp, "vault"), MC_NO_PEER: "1", MC_NO_BACKGROUND: "1", FAKE_HERMES: "1", NODE_OPTIONS: `--import ${pathToFileURL(fake).href}` });
process.chdir(tmp);

const S = await import(lib("hermesSignIn.ts"));
const H = await import(lib("hermesSignInHere.ts"));
const wait = async (f, ms = 15_000) => {
  for (const t = Date.now(); Date.now() - t < ms; ) {
    const v = f();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error("waited too long");
};
const calls = () => fs.readFileSync(path.join(tmp, "calls.txt"), "utf8").trim().split("\n");
let n = 0;
const ok = (name) => (n++, console.log("ok -", name));

try {
  // only a Bot on that plan
  await assert.rejects(S.runSignIn("glm", "Legion7"), /doesn't use Google AI Ultra/);
  await assert.rejects(S.runSignIn("nobody", "Legion7"), /no such Hermes Bot/);
  await assert.rejects(S.runSignIn("default", "Legion7"), /no such Hermes Bot/);
  ok("only a Bot that uses the plan can be signed in");

  // approved in another machine's browser: Hermes waits there, that machine's port takes Google's answer and passes it on
  const said = [];
  const run = S.runSignIn("neon/here", "Legion7", (t) => said.push(t));
  const page = await wait(() => S.waitingPage("neon"));
  assert.match(calls().at(-1), /-p neon auth add google-ai-ultra --force-consent --no-browser/);
  await assert.rejects(S.giveAnswer("neon", { code: "4/good", state: "someone else's" }), /isn't the answer/);
  const probe = http.createServer().listen(0, "127.0.0.1");
  await new Promise((r) => probe.once("listening", r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  let passed = 0;
  await H.listenForGoogle({ ...page, port }, (a) => (passed++, S.giveAnswer("neon", a)));
  await assert.rejects(H.listenForGoogle({ ...page, port }, async () => ({ ok: true, say: "" })), /EADDRINUSE/, "a port that is taken is said, not waited on");
  const get = (p) => fetch(`http://127.0.0.1:${port}${p}`).then(async (r) => ({ status: r.status, text: await r.text() }));
  assert.equal((await get("/")).status, 404);
  assert.equal((await get("/oauth2callback?code=4/good&state=wrong")).status, 400);
  assert.equal(passed, 0, "a stranger's answer goes nowhere");
  const done = await get(`/oauth2callback?code=4/good&scope=x&state=${page.state}`);
  assert.equal(done.status, 200);
  assert.match(done.text, /<h1>Done<\/h1><p>Signed in: Hermes · neon on Legion7 is good until about/);
  assert.match(await run, /^Signed in: Hermes · neon on Legion7 is good until about/);
  assert.equal(said.at(-1), "Google said yes. Checking with Hermes how long it lasts…");
  assert.equal(S.waitingPage("neon"), null);
  await assert.rejects(get("/"), "the port is closed again");
  const kept = fs.readFileSync(path.join(tmp, "data", "hermes-signin.json"), "utf8");
  assert.equal(JSON.parse(kept).bots.neon.hoursLeft, 144);
  assert.doesNotMatch(kept, /example\.com|4\/good|accounts\.google/);
  ok("approved from another machine's browser, and confirmed with the days left");

  // Cancel at Google
  const second = S.runSignIn("neon/here", "Legion7").catch((e) => e);
  const p2 = await wait(() => S.waitingPage("neon"));
  const r2 = await S.giveAnswer("neon", { error: "access_denied", state: p2.state });
  assert.equal(r2.ok, false);
  assert.match(r2.say, /pressed Cancel/);
  assert.match((await second).message, /pressed Cancel/);
  await assert.rejects(S.giveAnswer("neon", { code: "4/good", state: p2.state }), /isn't waiting any more/);
  ok("Cancel at Google changes nothing and says so");

  // refused by Google: said without the account's address
  const third = S.runSignIn("neon/here", "Legion7").catch((e) => e);
  const p3 = await wait(() => S.waitingPage("neon"));
  await S.giveAnswer("neon", { code: "4/bad", state: p3.state });
  assert.match((await third).message, /token exchange failed/);
  assert.doesNotMatch((await third).message, /example\.com/);
  ok("a failed sign-in is said in words, without the account");

  // on that machine's own screen; pressed twice: the first one is ended
  const a = S.runSignIn("neon", "Legion7").catch((e) => e);
  await wait(() => calls().length === 4);
  assert.doesNotMatch(calls().at(-1), /--no-browser/);
  assert.equal(S.waitingPage("neon"), null, "its page isn't offered to another browser");
  const b = S.runSignIn("neon/here", "Legion7").catch((e) => e);
  assert.match((await a).message, /started again/);
  await wait(() => S.waitingPage("neon"));
  S.dropSignIn("neon");
  assert.match((await b).message, /started again/);
  ok("pressing it again ends the one that was waiting");
  console.log(`hermes sign-in run: all ${n} passed`);
} finally {
  process.chdir(os.tmpdir());
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(0);
