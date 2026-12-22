import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "node:module";

// Tests lib/signInRules.ts (rule 200: a machine whose Claude Code sign-in ran out becomes a "Sign in again" card, here
// and in a managing network's Inbox) and the wider sign-in failure words in lib/fleetAgentRules.ts.
// Run: node scripts/test-sign-ins.mjs
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); }
  catch (e) { if (/^\\.\\.?\\//.test(specifier) && !/\\.[cm]?[jt]sx?$/.test(specifier)) return next(specifier + ".ts", context); throw e; }
}`), import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const lib = (f) => pathToFileURL(path.join(here, "..", "lib", f)).href;
const S = await import(lib("signInRules.ts"));
const { isSignInFailure } = await import(lib("fleetAgentRules.ts"));

let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok -", name); };
const H = 3600e3;
const now = Date.UTC(2026, 11, 22, 16, 0);

// Claude Code's own words, as the self-test got them on 2026-12-22 (made-up machines below)
const EXPIRED = "Failed: Failed to authenticate: OAuth session expired and could not be refreshed";
const TIME_LIMIT = "Failed: Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again, or use `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN for unattended jobs";

test("sign-in errors are recognised; limits, missing programs and ordinary failures are not", () => {
  for (const e of [EXPIRED, TIME_LIMIT, "Not logged in · Please run /login", "Invalid API key · Please run /login", "API Error: 401 {\"type\":\"authentication_error\"}"]) assert.equal(S.isAuthExpired(e), true, e);
  for (const e of ["You've hit your limit · resets 6pm", "claude: command not found", "The turn took longer than 30 minutes", "", undefined]) assert.equal(S.isAuthExpired(e), false, String(e));
});

test("Auto's retry on another machine now knows the expired sign-in words too", () => {
  assert.equal(isSignInFailure(EXPIRED), true);
  assert.equal(isSignInFailure(TIME_LIMIT), true);
  assert.equal(isSignInFailure("Not logged in"), true); // as before
  assert.equal(isSignInFailure("You've hit your limit · resets 6pm"), false);
});

test("the error is shortened to what went wrong, without the advice that follows", () => {
  assert.equal(S.shortError(TIME_LIMIT), "Failed to authenticate: this login reached its time limit and cannot be renewed");
  assert.equal(S.shortError(EXPIRED), "Failed to authenticate: OAuth session expired and could not be refreshed");
  assert.ok(S.shortError("x".repeat(500)).length <= 160);
});

test("signed in on paper: the newest Claude task this machine ran decides", () => {
  const job = (o) => ({ tool: "claude", host: "WIN-07", status: "done", finishedAt: now - H, ...o });
  // the newest failed with a sign-in error
  let v = S.jobsVerdict([job({ finishedAt: now - 3 * H }), job({ status: "failed", error: EXPIRED, finishedAt: now - H })], "win-07", now);
  assert.equal(v.failing, true);
  assert.equal(v.at, now - H);
  assert.equal(v.error, "Failed to authenticate: OAuth session expired and could not be refreshed");
  // a later task worked: fine
  v = S.jobsVerdict([job({ status: "failed", error: EXPIRED, finishedAt: now - 2 * H }), job({ finishedAt: now - H })], "WIN-07", now);
  assert.equal(v.failing, false);
  // failed for another reason: not a sign-in problem
  assert.equal(S.jobsVerdict([job({ status: "failed", error: "The turn took longer than 30 minutes" })], "WIN-07", now).failing, false);
  // another machine's task, another tool, a reply handed to an open window, or over a day old: not counted
  assert.equal(S.jobsVerdict([job({ host: "WIN-08", status: "failed", error: EXPIRED })], "WIN-07", now).failing, false);
  assert.equal(S.jobsVerdict([job({ tool: "codex", status: "failed", error: EXPIRED })], "WIN-07", now).failing, false);
  assert.equal(S.jobsVerdict([job({ live: true, status: "failed", error: EXPIRED })], "WIN-07", now).failing, false);
  assert.equal(S.jobsVerdict([job({ status: "failed", error: EXPIRED, finishedAt: now - 25 * H })], "WIN-07", now).failing, false);
  // signed in again (the sign-in file changed) after the failure: no longer counts
  assert.equal(S.jobsVerdict([job({ status: "failed", error: EXPIRED, finishedAt: now - H })], "WIN-07", now, now - 10 * 60e3).failing, false);
  assert.equal(S.jobsVerdict([job({ status: "failed", error: EXPIRED, finishedAt: now - H })], "WIN-07", now, now - 2 * H).failing, true);
  assert.equal(S.jobsVerdict([], "WIN-07", now).failing, false);
});

test("since is kept while the sign-in stays unusable and cleared once it works", () => {
  let m = S.nextMemory(null, "out", now - 5 * H);
  assert.deepEqual(m, { problem: "out", since: now - 5 * H });
  m = S.nextMemory(m, "out", now);
  assert.equal(m.since, now - 5 * H);
  m = S.nextMemory(m, "failing", now); // still one stretch without a working sign-in
  assert.deepEqual(m, { problem: "failing", since: now - 5 * H });
  m = S.nextMemory(m, null, now);
  assert.deepEqual(m, { problem: null });
  assert.equal(S.nextMemory(m, "out", now).since, now);
  assert.equal(S.nextMemory({ problem: "out", since: now + H }, "out", now).since, now); // a time from the future is not kept
});

test("an account is shown by name, never by address", () => {
  assert.equal(S.accountShown("Claude · Pat Example"), "Pat Example");
  assert.equal(S.accountShown("Example Support"), "Example Support");
  assert.equal(S.accountShown("Claude · pat@example.com"), undefined);
  assert.equal(S.accountShown("Claude"), undefined);
  assert.equal(S.accountShown(42), undefined);
});

const nodes = [
  { host: "WIN-07", label: "WIN-07", online: true },
  { host: "WIN-08", label: "WIN-08", online: true },
  { host: "WIN-09", label: "WIN-09", online: false },
  { host: "WIN-10", label: "WIN-10", online: true },
  { host: "WIN-11", label: "WIN-11", online: true },
  { host: "WIN-12", label: "WIN-12", online: true },
];
const login = (o) => ({ id: "claude-login", label: "Claude Code CLI login", level: "fail", detail: "Signed out — the login expired or was never set up.", ...o });
const reports = {
  "WIN-07": { checkedAt: now - 5 * 60e3, checks: [login({ signIn: "out", since: now - 8 * 24 * H, account: "Example Support" })] },
  // an older version: the words only
  "WIN-08": { checkedAt: now - 5 * 60e3, checks: [login({})] },
  // off, last heard an hour ago, says it fails to sign in
  "WIN-09": { checkedAt: now - H, checks: [login({ signIn: "failing", since: now - 2 * H, signInError: EXPIRED, detail: "Says it is signed in, but …" })] },
  // fine
  "WIN-10": { checkedAt: now - 5 * 60e3, checks: [{ id: "claude-login", level: "ok", detail: "Signed in (team subscription)." }] },
  // not installed: nothing to sign in to
  "WIN-11": { checkedAt: now - 5 * 60e3, checks: [{ id: "claude-login", level: "fail", detail: "The claude command isn't installed or isn't on PATH." }] },
  // an old report proves nothing
  "WIN-12": { checkedAt: now - 7 * H, checks: [login({ signIn: "out" })] },
};

test("a network's machines with a sign-in problem come from their own Health reports", () => {
  const list = S.signInsFrom(nodes, reports, now);
  assert.deepEqual(list.map((m) => [m.host, m.problem]), [["WIN-07", "out"], ["WIN-08", "out"], ["WIN-09", "failing"]]);
  assert.equal(list[0].account, "Example Support");
  assert.equal(list[0].since, now - 8 * 24 * H);
  assert.equal(list[1].since, undefined);
  assert.equal(list[2].online, false);
  assert.equal(list[2].error, "Failed to authenticate: OAuth session expired and could not be refreshed");
});

test("a list from another network is cleaned before it is shown", () => {
  const raw = { machines: [
    { host: "WIN-07", label: "WIN-07 <b>", problem: "out", since: now - H, account: "Claude · pat@example.com", checkedAt: now },
    { host: "../etc", problem: "out" },
    { host: "WIN-08", problem: "maybe" },
    { host: "WIN-09", problem: "failing", since: now + 10 * H, error: TIME_LIMIT, online: false },
  ] };
  const list = S.cleanSignIns(raw, now);
  assert.equal(list.length, 2);
  assert.equal(list[0].label, "WIN-07 b");
  assert.equal(list[0].account, undefined);
  assert.equal(list[1].since, undefined);
  assert.equal(list[1].error, "Failed to authenticate: this login reached its time limit and cannot be renewed");
  assert.deepEqual(S.cleanSignIns("nonsense", now), []);
});

test("the card says what is wrong, since when, with which account, and what to type at that machine", () => {
  const [out, , failing] = S.signInsFrom(nodes, reports, now);
  const a = S.cardText(out, null, now);
  assert.equal(a.title, "Sign in to Claude again on WIN-07");
  assert.match(a.body, /sign-in on WIN-07 ran out 8 days ago, so every task sent there fails/);
  assert.match(a.body, /the account it had: Example Support/);
  assert.match(a.body, /claude auth login/);
  assert.match(a.body, /\.local\\bin\\claude\.exe/);
  assert.match(a.body, /not a terminal inside the Claude app/);
  assert.doesNotMatch(a.body, /`/); // the card is plain text, not Markdown
  const b = S.cardText(failing, "Example Network", now);
  assert.equal(b.title, "Sign in to Claude again on WIN-09 (Example Network)");
  assert.match(b.body, /still says it is signed in, but its tasks have been failing to sign in for 2 hours \("Failed to authenticate/);
  assert.match(S.cardText({ ...failing, since: now - 60e3 }, null, now).body, /for a few minutes/);
  assert.doesNotMatch(S.cardText({ ...out, since: undefined }, null, now).body, /ran out ,|undefined/);
  assert.match(b.body, /WIN-09 is off right now/);
  assert.doesNotMatch(a.body + b.body, /@/);
});

test("a card's id changes with a new stretch, so a dismissed one comes back next time; other networks' are marked", () => {
  const m = S.signInsFrom(nodes, reports, now)[0];
  assert.equal(S.cardId(m, null), `fleet:signin:WIN-07:${now - 8 * 24 * H}`);
  assert.notEqual(S.cardId({ ...m, since: now }, null), S.cardId(m, null));
  assert.ok(S.cardId(m, "abc123").startsWith("fleet:signin-net:abc123:WIN-07:"));
});

console.log(`${n} tests passed`);
