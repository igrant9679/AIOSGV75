// node scripts/test-claude-signin.mjs : Claude Code signed in again from Daedalus (rule 256): the rules, and a whole
// sign-in with a stand-in for Claude Code that prints, waits and answers like the real one. No real Claude, vault,
// network or account.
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-claude-signin-"));
const home = path.join(tmp, "home");
fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
fs.mkdirSync(path.join(tmp, "vault"));
fs.mkdirSync(path.join(tmp, "data"));
const PAGE = "https://claude.ai/oauth/authorize?z-abcDEF_123";
const account = (id, name) => fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: id, displayName: name, emailAddress: "someone@example.com" } }));
account("one", "Alex");
const fake = path.join(tmp, "fake.mjs");
fs.writeFileSync(fake, `
import fs from "node:fs";
import path from "node:path";
const dir = ${JSON.stringify(tmp)}, home = ${JSON.stringify(home)};
const signed = path.join(dir, "signed.txt");
const args = process.argv.slice(2).join(" ");
if (args.startsWith("auth status")) {
  const on = fs.existsSync(signed);
  console.log(JSON.stringify({ loggedIn: on, email: "someone@example.com", loginExpiresAt: on ? new Date(Date.now() + 30 * 86400000).toISOString() : null }));
  process.exit(0);
}
fs.appendFileSync(path.join(dir, "calls.txt"), args + " | browser " + path.basename(process.env.BROWSER ?? "own") + " | key " + (process.env.ANTHROPIC_API_KEY ?? "none") + "\\n");
process.stdout.write("Opening browser to sign in\\u2026\\nIf the browser didn't open, visit: ${PAGE}");
setTimeout(() => process.stdout.write("\\nPaste code here if prompted > "), 60);
process.stdin.on("data", (d) => {
  const code = String(d).trim();
  if (code === "good-code-1234#state5678" || code === "other-code-1234#state5678") {
    fs.writeFileSync(signed, "1");
    fs.writeFileSync(path.join(home, ".claude", ".credentials.json"), "{}");
    if (code.startsWith("other")) fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "two", displayName: "Sam", emailAddress: "sam@example.com" } }));
    console.log("Login successful.");
    process.exit(0);
  }
  console.error("Couldn't log in: That code wasn't accepted. Run claude auth login for someone@example.com again. ${PAGE}");
  process.exit(1);
});
`);
Object.assign(process.env, { USERPROFILE: home, HOME: home, VAULT_DIR: path.join(tmp, "vault"), MC_NO_PEER: "1", MC_NO_BACKGROUND: "1", ANTHROPIC_API_KEY: "made-up" });
process.chdir(tmp);

const R = await import(lib("claudeSignInRules.ts"));
const C = await import(lib("claudeSignIn.ts"));
const wait = async (f, ms = 15_000) => {
  for (const t = Date.now(); Date.now() - t < ms; ) {
    const v = f();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("waited too long");
};
const calls = () => fs.readFileSync(path.join(tmp, "calls.txt"), "utf8").trim().split("\n");

try {
  // ─── rules ───
  assert.deepEqual([R.claudeTarget("claude"), R.claudeTarget("claude/code"), R.claudeTarget("claude/x"), R.claudeTarget("codex"), R.claudeTarget(undefined)], [{ code: false }, { code: true }, null, null, null]);
  ok("a request names Claude, and where its page opens, nothing else");

  for (const good of [PAGE, "https://claude.com/cai/oauth/authorize?code=true&client_id=1", "https://claude.ai/oauth/authorize?code=true"]) assert.equal(R.claudePageOk(good), good);
  for (const bad of ["http://claude.ai/oauth/authorize?x", "https://claude.ai.evil.example/oauth/authorize?x", "https://claude.ai/login?x", "https://claude.ai/oauth/authorize", "https://a:b@claude.ai/oauth/authorize?x", "https://claude.ai:8443/oauth/authorize?x", "https://evil.example/?u=https://claude.ai/oauth/authorize?x", "javascript:alert(1)", 5, null]) assert.equal(R.claudePageOk(bad), null, String(bad));
  assert.equal(R.claudePageFrom(`visit: ${PAGE}`), null, "a line that isn't finished may go on");
  assert.equal(R.claudePageFrom(`See https://example.com/x \nvisit: \x1b[4m${PAGE}\x1b[0m\nPaste`), PAGE);
  ok("only Claude's own page is opened, and only once its address is whole");

  assert.equal(R.claudeCode("  good-code-1234\n#state5678 "), "good-code-1234#state5678");
  assert.equal(R.claudeCode("https://platform.claude.com/oauth/code/callback?code=abcdefgh12&state=st1"), "abcdefgh12#st1");
  for (const bad of ["", "short", "has;semicolon-long", "https://platform.claude.com/oauth/code/callback", "x".repeat(5000), null]) assert.equal(R.claudeCode(bad), null, String(bad).slice(0, 40));
  ok("the code is taken as people paste it, and nothing that isn't one");

  assert.equal(R.claudeLink("WIN-07"), "/settings#claude=WIN-07");
  assert.equal(R.claudeLink("WIN-07", { front: "https://front.example/", env: "net1" }), "https://front.example/_front/env/net1?to=/settings#claude=WIN-07");
  assert.equal(R.claudeFromHash("#claude=WIN-07"), "WIN-07");
  for (const bad of ["", "#claude=", "#x=WIN-07", "#claude=a%20b", "#claude=%", "#claude=<b>"]) assert.equal(R.claudeFromHash(bad), null, bad);
  ok("a card's link names the machine after the #, here or on another network");

  const jobs = [{ setupAction: "claude-signin", host: "WIN-07", status: "done", reply: "WIN-07 is signed in to Claude again, and a small test task worked.", finishedAt: 100 }, { setupAction: "claude-signin", host: "WIN-08", status: "done", reply: "Cancelled. Nothing was changed on WIN-08.", finishedAt: 100 }];
  assert.equal(R.signedInSince(jobs, "win-07", 50), 100);
  assert.equal(R.signedInSince(jobs, "win-07", 150), undefined, "a newer report has the last word");
  assert.equal(R.signedInSince(jobs, "win-08", 50), undefined, "a cancelled one signed nobody in");
  ok("a sign-in that worked settles the card before that machine's next report arrives");

  // ─── a whole sign-in ───
  const use = { bin: process.execPath, pre: [fake], task: async () => ({ proof: "yes" }) };
  const said = [];
  const run = C.runClaudeSignIn("claude/code", "WIN-07", (t) => said.push(t), use);
  assert.equal(await wait(() => C.waitingClaudePage()), PAGE);
  assert.match(calls().at(-1), /^auth login \| browser (where\.exe|true) \| key none$/, "no browser opens there, and no API key is passed on");
  assert.match(said.at(-1), /Waiting for you/);
  await assert.rejects(C.giveClaudeCode("no;code"), /isn't a code/);
  assert.equal(C.waitingClaudePage(), PAGE, "a slip of the paste ends nothing");
  const r = await C.giveClaudeCode("good-code-1234#state5678\n");
  assert.equal(r.ok, true);
  assert.match(r.say, /^WIN-07 is signed in to Claude again as Alex, and a small test task worked\. It lasts until about \d+ [A-Z][a-z]{2}\.$/);
  assert.equal(await run, r.say);
  assert.equal(C.waitingClaudePage(), null);
  await assert.rejects(C.giveClaudeCode("good-code-1234#state5678"), /isn't waiting any more/);
  for (const t of [...said, r.say]) assert.doesNotMatch(t, /example\.com|https:|good-code/);
  ok("approved in another browser: the code goes to the Claude Code that waits, and a small task proves it");

  const wrong = C.runClaudeSignIn("claude/code", "WIN-07", () => {}, use).catch((e) => e);
  await wait(() => C.waitingClaudePage());
  const w = await C.giveClaudeCode("wrong-code-9999#state5678");
  assert.equal(w.ok, false);
  assert.match(w.say, /didn't accept that code.*Nothing was changed on WIN-07\./);
  assert.equal((await wrong).message, w.say);
  ok("a wrong code is said in words, and is a failure");

  const other = C.runClaudeSignIn("claude/code", "WIN-07", () => {}, use);
  await wait(() => C.waitingClaudePage());
  assert.match((await C.giveClaudeCode("other-code-1234#state5678")).say, /as Sam.*This is a different Claude account than it had \(Alex\)/);
  await other;
  ok("another account than before is said plainly");

  const failing = C.runClaudeSignIn("claude/code", "WIN-07", () => {}, { ...use, task: async () => ({ proof: "no", why: "API Error 403" }) }).catch((e) => e);
  await wait(() => C.waitingClaudePage());
  assert.equal((await C.giveClaudeCode("good-code-1234#state5678")).ok, false);
  assert.match((await failing).message, /a small test task failed: API Error 403/);
  ok("signed in but a task fails: not called done");

  const first = C.runClaudeSignIn("claude", "WIN-07", () => {}, use);
  await wait(() => C.waitingClaudePage());
  assert.match(calls().at(-1), /browser own/, "on its own screen its own browser opens");
  const second = C.runClaudeSignIn("claude/code", "WIN-07", () => {}, use);
  assert.match(await first, /newer sign-in was started/);
  await wait(() => C.waitingClaudePage());
  C.dropClaudeSignIn();
  assert.equal(await second, "Cancelled. Nothing was changed on WIN-07.");
  ok("a second press ends the first one, and Cancel is no failure");

  // ─── does work go there? ───
  const data = path.join(tmp, "data"), file = path.join(data, "claude-signin.json"), creds = path.join(home, ".claude", ".credentials.json");
  const at = (f, t) => fs.utimesSync(f, t / 1000, t / 1000);
  const now = Date.now();
  fs.writeFileSync(file, JSON.stringify({ problem: "out", since: 1 }));
  at(creds, now - 60_000), at(file, now);
  assert.equal(C.claudeSignedOut(home, data), "out");
  at(creds, now + 1000);
  assert.equal(C.claudeSignedOut(home, data), undefined, "signed in since that was written");
  fs.writeFileSync(file, JSON.stringify({ problem: null }));
  assert.equal(C.claudeSignedOut(home, data), undefined);
  fs.rmSync(file);
  assert.equal(C.claudeSignedOut(home, data), undefined, "not known is not signed out");
  ok("a machine counts as signed out until Claude Code signs in or renews");
  console.log(`claude sign-in: all ${n} passed`);
} finally {
  process.chdir(os.tmpdir());
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(0);
