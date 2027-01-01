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
  // rule 256: a job of Daedalus ends as "error" (only an agent's run says "failed"): these were never counted
  assert.equal(S.jobsVerdict([job({ status: "error", error: EXPIRED })], "WIN-07", now).failing, true);
  assert.equal(S.jobsVerdict([job({ status: "error", error: EXPIRED, finishedAt: now - 2 * H }), job({})], "WIN-07", now).failing, false);
  assert.equal(S.jobsVerdict([job({ status: "expired", error: EXPIRED })], "WIN-07", now).failing, false, "nobody ran it");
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

// ─── rule 256: seen coming, and signed in from Daedalus ───

const DAY = 24 * H;
const day = (d) => new Date(2027, 0, d).getTime();

test("when a sign-in ends: read from what Claude Code says, and nothing else believed", () => {
  assert.equal(S.endsAtFrom("2027-01-20T10:00:00.000Z", now), Date.UTC(2027, 0, 20, 10));
  assert.equal(S.endsAtFrom(Date.UTC(2027, 0, 20) / 1000, now), Date.UTC(2027, 0, 20));
  for (const bad of [null, undefined, "", "soon", 0, "1999-01-01", now + 900 * DAY, {}]) assert.equal(S.endsAtFrom(bad, now), undefined, String(bad));
  assert.equal(S.endsFromText("Login method: Claude Max\nSign-in ends: between 2027-01-17 and 2027-01-20 (2027-01-20T10:00:00Z)").from, day(17));
  assert.equal(S.endsFromText("Sign-in ends: any day now").nearly, true);
  assert.equal(S.endsFromText("Sign-in may have ended").nearly, true);
  assert.deepEqual(S.endsFromText("Login method: Claude Max"), {});
});

test("the card comes three days before the first day it may end", () => {
  const e = { endsAt: day(20), endsFrom: day(17) };
  assert.equal(S.endsSoon(e, day(14) - 1), false);
  assert.equal(S.endsSoon(e, day(14)), true);
  assert.equal(S.endsSoon({ endsAt: day(20) }, day(13)), false, "only the last day known: the first is three days earlier");
  assert.equal(S.endsSoon({ endsAt: day(20) }, day(14)), true);
  assert.equal(S.endsSoon({}, now), false);
  assert.equal(S.endsSoon({ nearly: true }, now), true);
  assert.equal(S.endWords(e, day(14)), "between 17 and 20 Jan");
  assert.equal(S.endWords({ endsAt: day(20) }, day(14)), "by 20 Jan");
  assert.equal(S.endWords({ endsAt: day(20), endsFrom: day(17) }, day(18)), "any day now");
  assert.equal(S.endWords({ endsAt: new Date(2027, 1, 1).getTime(), endsFrom: day(29) }, day(20)), "between 29 Jan and 1 Feb");
});

test("versions: older is older, and an unknown one is not old", () => {
  assert.equal(S.olderThan("2.1.210", S.KEEPS_SIGNIN), true);
  assert.equal(S.olderThan("2.1.211", S.KEEPS_SIGNIN), false);
  assert.equal(S.olderThan("2.0.999", S.KEEPS_SIGNIN), true);
  assert.equal(S.olderThan("3.0.0", S.KEEPS_SIGNIN), false);
  assert.equal(S.olderThan(undefined, S.KEEPS_SIGNIN), false);
});

test("a sign-in that ends soon is its own card, with the button where the machine can take it", () => {
  const soon = { checkedAt: day(14), checks: [{ id: "claude-login", level: "warn", signIn: "soon", endsAt: day(20), endsFrom: day(17), account: "Example Support", cli: "2.1.332", detail: "Signed in, but…" }] };
  const [m] = S.signInsFrom([{ host: "WIN-07", label: "WIN-07", button: true }], { "WIN-07": soon }, day(14));
  assert.deepEqual([m.problem, m.endsAt, m.endsFrom, m.button], ["soon", day(20), day(17), true]);
  const t = S.cardText(m, null, day(14));
  assert.equal(t.title, "Claude's sign-in on WIN-07 ends soon");
  assert.match(t.body, /ends between 17 and 20 Jan, and then every task sent to WIN-07 fails.*Press "Sign in again"/);
  assert.doesNotMatch(t.body, /PowerShell|claude auth login|@/);
  const out = { ...m, problem: "out", since: day(20) };
  assert.notEqual(S.cardId(m, null), S.cardId(out, null), "dismissing the first never hides the second");
  assert.deepEqual([S.cardEnds(m), S.cardEnds({ ...m, endsFrom: undefined }), S.cardEnds(out)], [{ ends: day(17), endsFirst: true }, { ends: day(20) }, {}], "what a snooze on it may not outlast");
  assert.match(S.cardId(m, "net1"), /^fleet:signin-net:net1:WIN-07:soon:20Jan$/);
  // an old Claude Code would lose the new sign-in too
  assert.match(S.cardText({ ...out, version: "2.1.210" }, null, day(21)).body, /Update Claude Code there first \(it has 2\.1\.210\)/);
  assert.doesNotMatch(S.cardText({ ...out, version: "2.1.332" }, null, day(21)).body, /Update Claude Code/);
  // a warning that isn't about the end (an old version, an API key) is no card
  assert.equal(S.signInsFrom([{ host: "WIN-07" }], { "WIN-07": { checkedAt: day(14), checks: [{ id: "claude-login", level: "warn", cli: "2.1.210", detail: "Signed in, but…" }] } }, day(14)).length, 0);
});

test("every machine's sign-in for Settings, in its own Health's words", () => {
  assert.equal(S.loginOf(reports["WIN-07"]).state, "out");
  assert.equal(S.loginOf(reports["WIN-08"]).state, "out", "an older version says it in words only");
  assert.equal(S.loginOf(reports["WIN-09"]).state, "failing");
  assert.equal(S.loginOf(reports["WIN-10"]).state, "ok");
  assert.equal(S.loginOf(reports["WIN-11"]).state, "unknown");
  assert.equal(S.loginOf(undefined).state, "unknown");
  assert.deepEqual(S.loginOf({ checkedAt: 5, checks: [{ id: "claude-login", level: "ok", detail: S.SETTLED, cli: "2.1.332" }] }), { state: "ok", text: S.SETTLED, version: "2.1.332", at: 5 }, "signed in from here: its version is kept until it reports");
  const old = S.loginOf({ checkedAt: now, checks: [{ id: "claude-login", level: "warn", cli: "2.1.210", detail: "Signed in (max), but Claude Code here is 2.1.210" }] });
  assert.deepEqual([old.state, old.version], ["ok", "2.1.210"]);
});

test("the new parts of another network's list are cleaned too", () => {
  const [m] = S.cleanSignIns({ machines: [{ host: "WIN-07", label: "WIN-07", problem: "soon", endsAt: now + 5 * DAY, endsFrom: "x", version: "2.1.210; rm", button: "yes", checkedAt: now }] }, now);
  assert.deepEqual([m.endsAt, m.endsFrom, m.version, m.button], [now + 5 * DAY, undefined, undefined, undefined]);
  assert.equal(S.cleanSignIns({ machines: [{ host: "WIN-07", problem: "later" }] }, now).length, 0);
});

test("a proof that Claude runs unattended is about one version and one sign-in", () => {
  const p = { version: "2.1.322", at: now - 24 * DAY, ok: true };
  assert.equal(S.proofStands(p, "2.1.322", now), true);
  assert.equal(S.proofStands(p, "2.1.358", now), false, "another version is tried again");
  assert.equal(S.proofStands({ ...p, lost: true }, "2.1.322", now), false, "the sign-in ran out since: the new one is tried");
  assert.equal(S.proofStands({ ...p, at: now - 30 * DAY }, "2.1.322", now), false, "no sign-in lasts longer than 30 days");
  assert.equal(S.proofStands({ ...p, ok: false, error: "401" }, "2.1.322", now), true, "a failure still stands until it is tried again");
  assert.equal(S.proofStands({ ...p, ok: false, error: "401", lost: true }, "2.1.322", now), false, "but not past the next sign-in");
  assert.equal(S.proofStands(null, "2.1.322", now), false);
});

// ─── rule 261 ───
test("the day a sign-in was first known to work is carried from proof to proof, until it is another one", () => {
  const a = S.nextProof(null, { version: "2.1.299", at: now - 24 * DAY, ok: true });
  assert.deepEqual(a, { version: "2.1.299", at: now - 24 * DAY, ok: true, first: now - 24 * DAY });
  const b = S.nextProof(a, { version: "2.1.358", at: now - DAY, ok: true });
  assert.equal(b.first, now - 24 * DAY, "Claude Code was updated: still the same sign-in");
  const c = S.nextProof(b, { version: "2.1.358", at: now, ok: false, error: "API Error 500" });
  assert.deepEqual([c.ok, c.first, c.error], [false, now - 24 * DAY, "API Error 500"]);
  assert.equal(S.nextProof({ ...b, lost: true }, { version: "2.1.358", at: now, ok: true }).first, now, "it ran out in between: a new one");
  assert.equal(S.nextProof({ version: "2.1.299", at: now - 24 * DAY, ok: true }, { version: "2.1.358", at: now, ok: true }).first, now - 24 * DAY, "a proof from before this rule counts from its own day");
  assert.equal(S.nextProof({ version: "1.0.0", at: now - 31 * DAY, ok: true }, { version: "2.1.358", at: now, ok: true }).first, now, "no sign-in is that old: it was renewed");
  assert.equal("first" in S.nextProof(null, { version: "2.1.358", at: now, ok: false, error: "x" }), false);
});

test("a sign-in that gives no end date has a latest day", () => {
  const p = { version: "2.1.299", at: now - 24 * DAY, ok: true };
  assert.equal(S.latestEnd(p, now), now + 6 * DAY);
  assert.equal(S.latestEnd({ ...p, at: now, first: now - 24 * DAY }, now), now + 6 * DAY, "from the first day, not the newest");
  assert.equal(S.latestEnd({ ...p, ok: false, error: "x", first: now - 24 * DAY }, now), now + 6 * DAY);
  for (const none of [null, { ...p, lost: true }, { ...p, ok: false }, { ...p, at: now - 31 * DAY }, { ...p, at: now + DAY }]) assert.equal(S.latestEnd(none, now), undefined, JSON.stringify(none));
});

test("the card says it is the latest day and why, and who writes meanwhile", () => {
  const report = (c) => ({ "WIN-07": { checkedAt: now - H, checks: [{ id: "claude-login", level: "warn", ...c }] } });
  const names = [{ host: "WIN-07", label: "WIN-07", online: true, button: true }];
  const [soon] = S.signInsFrom(names, report({ signIn: "soon", endsAt: now + 6 * DAY, latest: true, cli: "2.1.299" }), now);
  assert.deepEqual([soon.problem, soon.latest, soon.version], ["soon", true, "2.1.299"]);
  const t = S.cardText(soon, null, now).body;
  assert.match(t, /^It ends by 28 Dec at the latest: it was already in use on 28 Nov, a Claude sign-in lasts 30 days at most, and using it doesn't renew it\. Then every task sent to WIN-07 fails\. Signed in there yourself since 28 Nov\? Then it has longer, and you can dismiss this\./);
  assert.doesNotMatch(S.cardText({ ...soon, version: "2.1.358" }, null, now).body, /dismiss this/, "a newer one says when a new sign-in ends");
  assert.doesNotMatch(S.cardText({ ...soon, latest: undefined }, null, now).body, /at the latest/, "an end Claude Code gave is said as it is");

  const [out] = S.signInsFrom(names, report({ level: "fail", signIn: "out", since: now - 2 * H, standIn: "WIN-08", cli: "2.1.358" }), now);
  assert.equal(out.standIn, "WIN-08");
  assert.match(S.cardText(out, null, now).body, /ran out 2 h(ours)? ago, so every task sent there fails\. Meanwhile WIN-08, which has the same sign-in, writes Daedalus's own texts for it \(updates, notes, briefs\)\./);
  assert.doesNotMatch(S.cardText({ ...soon, standIn: "WIN-08" }, null, now).body, /Meanwhile/, "nothing stands in for one that still works");
  assert.deepEqual([S.loginOf(report({ signIn: "soon", endsAt: now + 6 * DAY, latest: true })["WIN-07"]).latest, S.loginOf(report({ signIn: "out", standIn: "WIN-08" })["WIN-07"]).standIn], [true, "WIN-08"]);
});

test("both parts arrive clean from another network", () => {
  const [a, b] = S.cleanSignIns({ machines: [
    { host: "WIN-07", label: "WIN-07", problem: "soon", endsAt: now + 5 * DAY, latest: true, checkedAt: now },
    { host: "WIN-08", label: "WIN-08", problem: "out", latest: true, standIn: "<b>WIN-09</b>", checkedAt: now },
  ] }, now);
  assert.equal(a.latest, true);
  assert.deepEqual([b.latest, b.standIn], [undefined, "bWIN-09b"], "no end date, no latest; and no markup in a name");
});

console.log(`${n} tests passed`);
