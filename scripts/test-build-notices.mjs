import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 338: a failed build that has passed since takes its notice away. The rules, the questions to GitHub (a stand-in
// GitHub and GitHub CLI) and the real email agent on top of them.
// Run: node --experimental-transform-types scripts/test-build-notices.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.BUILD_NOTICE_TEST) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-builds-"));
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, BUILD_NOTICE_TEST: dir, VAULT_DIR: dir, USERPROFILE: dir, HOME: dir, PORT: "9" } });
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}

const W = (globalThis.__w = { logins: ["oakline", "ferncorp"], told: [], quiet: false, ran: [] });
const stubs = {
  "./runQuiet": `const w = globalThis.__w; export const runQuiet = async (file, args) => {
    w.ran.push([file, ...args].join(" "));
    if (args[1] === "status") return { out: "", err: w.logins.map((l, i) => "Logged in to github.com account " + l + " (keyring)\\n - Active account: " + (i === 0)).join("\\n"), code: 0 };
    if (args[1] === "token") return { out: "tok_for_" + args.at(-1) + "_0123456789", err: "", code: 0 };
    return { out: "", err: "", code: -1 };
  };`,
  "./githubReport": `export const extractJson = (t) => JSON.parse(t); export const claudeNoTools = async () => ({ text: "{}" });`,
  "./push": `export const sendPush = async (m) => void globalThis.__w.told.push([m.title, m.body]);`,
  "./telegram": `export const sendTelegram = async () => {};`,
  "./talosNotify": `export const readTalosSettings = async () => ({ quietFrom: "22:00", quietTo: "07:00" }); export const inQuiet = () => globalThis.__w.quiet;`,
  "./morning": `export const inMorningMessage = async () => true;`,
  "./levelup": `export const levelupConnected = async () => false; export const levelupCapture = async () => ({});`,
  "./mailHabits": `export const habitsTick = async () => {}; export const habitsView = async () => ({ items: [] });`,
  "./modules": `export const moduleOn = (m) => !(globalThis.__w.off ?? []).includes(m);`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, f).replace(/\\/g, "/")}`).href);
const { buildNotice, keptSubject, runOf, passedLater, pullDone, buildSays, askAgainIn } = await lib("buildNoticeRules.ts");

const GH = '"oakline" <notifications@github.com>';
const HOUR = 3_600_000;
const T0 = Math.floor(Date.now() / 1000) * 1000;
const iso = (hoursAgo) => new Date(T0 - hoursAgo * HOUR).toISOString().replace(".000", "");

// 1. which emails are such a notice
assert.deepEqual(buildNotice(GH, "[oakline/garden] Run failed: CI - main (1a2b3c4)"), { repo: "oakline/garden", pr: false, rest: "CI - main", sha: "1a2b3c4" });
assert.deepEqual(buildNotice("notifications@github.com", "Re: [oak-line/garden.js] PR run failed: Build - all - Roses (red) climb (1A2B3C4)"), { repo: "oak-line/garden.js", pr: true, rest: "Build - all - Roses (red) climb", sha: "1a2b3c4" });
assert.equal(buildNotice(GH, "[oakline/garden] Run failed at startup: .github/workflows/ci.yml - main (1a2b3c4)").rest, ".github/workflows/ci.yml - main");
for (const [from, subject] of [
  ["GitHub <notifications@github.com.evil.example>", "[oakline/garden] Run failed: CI - main (1a2b3c4)"],
  ["ada@lane.example", "[oakline/garden] Run failed: CI - main (1a2b3c4)"],
  [GH, "[oakline/garden] Run cancelled: CI - main (1a2b3c4)"],
  [GH, "[oakline/garden] Roses run failed: see (1a2b3c4)"],
  [GH, "[oakline/..] Run failed: CI - main (1a2b3c4)"],
  [GH, "[../garden] Run failed: CI - main (1a2b3c4)"],
  [GH, "[oakline/garden/x?y] Run failed: CI - main (1a2b3c4)"],
  [GH, "[oakline/garden] Run failed: CI - main"],
  [GH, "Your garden needs water"],
]) assert.equal(buildNotice(from, subject), null, subject);
// a pull request's title can be long, and the commit stands behind it
const long = `[oakline/garden] PR run failed: CI - ${"Roses ".repeat(45)}(1a2b3c4)`;
assert.equal(buildNotice(GH, keptSubject(GH, long)).sha, "1a2b3c4");
assert.equal(keptSubject("ada@lane.example", long).length, 200);

// 2. which run it was, and what settles it
let n = 0;
const SHA = "1a2b3c4".padEnd(40, "0");
const run = (o = {}) => ({ id: ++n, name: "CI", workflow_id: 7, head_branch: "main", head_sha: SHA, event: "push", conclusion: "failure", run_number: 50, run_attempt: 1, created_at: iso(5), updated_at: iso(4.9), html_url: `https://github.com/oakline/garden/actions/runs/${n}`, ...o });
const ENDED = T0 - 4.9 * HOUR; // when those runs ended, and the email came
const notice = (rest = "CI - main", pr = false) => ({ repo: "oakline/garden", sha: "1a2b3c4", pr, rest });
{
  const ci = run(), nightly = run({ name: "CI - nightly", workflow_id: 8 }), pr = run({ event: "pull_request", head_branch: "roses" });
  assert.equal(runOf(notice(), [pr, nightly, ci], ENDED), ci);
  assert.equal(runOf(notice("CI - nightly - main"), [ci, nightly], ENDED), nightly, "the longer name is the one meant");
  assert.equal(runOf(notice("CI - Roses", true), [ci, pr], ENDED), pr);
  assert.equal(runOf(notice("Old name - main"), [ci, pr], ENDED), ci, "renamed since: the only one there is");
  assert.equal(runOf(notice("Old name - main"), [ci, nightly], ENDED), null);
  assert.equal(runOf(notice(), [run({ head_sha: "9".repeat(40) })], ENDED), null);
  assert.equal(runOf(notice(), [run({ conclusion: "success" })], ENDED), null, "it never failed: another email than we think");
  const again = run({ conclusion: "success", run_attempt: 2 });
  assert.equal(runOf(notice(), [again], ENDED), again);
  assert.match(buildSays(again, [], []).says, /^CI passed when it was run again$/);
}
{
  // the same commit on two branches: the one the subject names (found by a reader on 1 January: main still failed, and its notice went with the other's)
  const main = run(), prod = run({ head_branch: "production" });
  assert.equal(runOf(notice(), [prod, main], ENDED), main);
  assert.equal(runOf(notice("CI - production"), [main, prod], ENDED), prod);
  assert.equal(runOf(notice("CI - gone"), [main, prod], ENDED), null, "neither is the one named");
  // and for a change as well as at night: the one that ended when the email came
  const night = run({ event: "schedule", created_at: iso(1), updated_at: iso(0.9) });
  assert.equal(runOf(notice(), [night, main], ENDED), main);
  assert.equal(runOf(notice(), [night, main], T0 - 0.9 * HOUR), night);
  // the first passed on a second try, the second fails: the first email is settled, the second isn't
  const again = run({ conclusion: "success", run_attempt: 2, updated_at: iso(3) });
  assert.equal(runOf(notice(), [night, again], ENDED), again);
  assert.equal(runOf(notice(), [night, again], T0 - 0.9 * HOUR), night);
}
{
  const failed = run();
  const good = (o) => run({ conclusion: "success", run_number: 60, created_at: iso(1), updated_at: iso(0.9), ...o });
  assert.equal(passedLater(failed, [good({ run_number: 49 })]), null, "an earlier one says nothing");
  for (const o of [{ workflow_id: 8 }, { head_branch: "roses" }, { event: "schedule" }, { conclusion: "cancelled" }, { conclusion: null }, { conclusion: "failure" }]) assert.equal(passedLater(failed, [good(o)]), null, JSON.stringify(o));
  const first = good({ run_number: 55, updated_at: iso(3) });
  assert.equal(passedLater(failed, [good(), first]), first, "the first that passed");
  assert.deepEqual(buildSays(failed, [good(), first], []), { over: true, at: Date.parse(iso(3)), says: "CI passed again on main", url: first.html_url });
  assert.deepEqual(buildSays(failed, [], []), { over: false, url: failed.html_url });
}
{
  const failed = run({ event: "pull_request", head_branch: "roses" });
  const pull = (o) => ({ number: 12, html_url: "https://github.com/oakline/garden/pull/12", head: { ref: "roses" }, ...o });
  assert.equal(pullDone(failed, [pull({})]), null, "still open");
  assert.equal(pullDone(failed, [pull({ merged_at: iso(3), closed_at: iso(3) })]).says, "its pull request #12 was merged");
  assert.equal(pullDone(failed, [pull({ closed_at: iso(3) })]).says, "its pull request #12 was closed");
  // what a commit on main came from was merged before main was built: main is still broken
  assert.equal(pullDone(run(), [pull({ merged_at: iso(5.1) })]), null);
  assert.equal(pullDone(run(), [pull({ merged_at: iso(1) })]), null, "another branch");
}
assert.ok(askAgainIn(HOUR) < askAgainIn(24 * HOUR) && askAgainIn(24 * HOUR) < askAgainIn(200 * HOUR));

// 3. the questions: a stand-in GitHub that two accounts see different things of
const hub = { asked: [], repos: {}, status: 0 };
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url);
  assert.equal(u.origin, "https://api.github.com");
  const who = /^Bearer tok_for_(\w+)_\d+$/.exec(o.headers?.Authorization ?? "")?.[1];
  hub.asked.push(`${who} ${u.pathname}${u.search}`);
  const answer = (status, body) => ({ ok: status < 300, status, json: async () => body, headers: new Headers(hub.headers) });
  if (hub.status === -1) throw new TypeError("fetch failed");
  if (hub.status) return answer(hub.status, { message: "no" });
  const [, , owner, name, ...rest] = u.pathname.split("/");
  const r = hub.repos[`${owner}/${name}`];
  if (r?.closed?.includes(who)) return answer(403, { message: "Resource protected by organization SAML enforcement" });
  if (!r || !r.seen.includes(who)) return answer(404, { message: "Not Found" });
  const q = u.searchParams;
  if (rest[0] === "commits" && rest[2] === "pulls") return answer(200, r.pulls ?? []);
  if (rest[0] === "commits") return ((x) => (x ? answer(200, { sha: x }) : answer(422, { message: "No commit found" })))(r.runs.map((x) => x.head_sha).find((s) => s.startsWith(rest[1])));
  if (rest[1] === "runs") return answer(200, { workflow_runs: r.runs.filter((x) => x.head_sha === q.get("head_sha")) });
  const list = r.runs.filter((x) => String(x.workflow_id) === rest[2] && x.head_branch === q.get("branch") && x.event === q.get("event") && x.conclusion === q.get("status") && x.created_at >= q.get("created").slice(2)).sort((a, b) => b.run_number - a.run_number);
  return answer(200, { total_count: list.length, workflow_runs: list.slice((Number(q.get("page")) - 1) * Number(q.get("per_page")), Number(q.get("page")) * Number(q.get("per_page"))) });
};
const { askBuilds } = await lib("buildNotices.ts");
const clock = globalThis.__mcBuildAsk;
const mail = (id, subject, hoursAgo = 5) => ({ id, from: GH, subject, at: T0 - hoursAgo * HOUR });
const failing = run();
const passed = [51, 52, 53].map((x) => run({ conclusion: "success", run_number: x, head_sha: String(x).padEnd(40, "0"), created_at: iso(60 / x), updated_at: iso(60 / x) }));
hub.repos["oakline/garden"] = { seen: ["oakline"], runs: [failing, ...passed] };
hub.repos["ferncorp/shop"] = { seen: ["ferncorp"], runs: [run()] };
{
  const open = [mail("a", "[oakline/garden] Run failed: CI - main (1a2b3c4)"), mail("b", "[ferncorp/shop] Run failed: CI - main (1a2b3c4)"), { id: "c", from: "x@y.example", subject: "Hello", at: T0 }];
  const says = await askBuilds(open);
  assert.deepEqual([...says.keys()], ["a", "b"]);
  assert.deepEqual([says.get("a").over, says.get("a").url, says.get("b").over], [true, passed[0].html_url, false]);
  assert.ok(hub.asked.every((x) => x.startsWith(x.includes("/ferncorp/") ? "ferncorp " : "oakline ")), "the account it belongs to is asked first");
  hub.asked.length = 0;
  assert.equal((await askBuilds(open)).size, 0);
  assert.deepEqual(hub.asked, [], "not again within ten minutes");
  await askBuilds([]);
  assert.equal(clock.size, 0, "what left the list is forgotten");
}
{
  // a repository of a company: only the second account sees it
  hub.repos["bigbarn/app"] = { seen: ["ferncorp"], runs: [run({ conclusion: "success", run_attempt: 2 })] };
  assert.equal((await askBuilds([mail("d", "[bigbarn/app] Run failed: CI - main (1a2b3c4)")])).get("d").says, "CI passed when it was run again");
  // nobody sees it, no internet, or GitHub is in trouble: nothing is claimed
  for (const [s, asks] of [[0, 2], [-1, 1], [502, 1]]) {
    clock.clear();
    hub.status = s;
    hub.asked.length = 0;
    assert.equal((await askBuilds([mail("e", "[nobody/none] Run failed: CI - main (1a2b3c4)")])).size, 0);
    assert.equal(hub.asked.length, asks, `status ${s}`);
  }
  // one repository is closed to an account: the other account is tried, and the other notices are asked about
  clock.clear();
  hub.status = 0;
  hub.repos["maple/app"] = { seen: [], closed: ["oakline", "ferncorp"], runs: [] };
  hub.repos["maple/web"] = { seen: ["ferncorp"], closed: ["oakline"], runs: [run()] };
  const both = await askBuilds([mail("h", "[maple/app] Run failed: CI - main (1a2b3c4)", 1), mail("i", "[maple/web] Run failed: CI - main (1a2b3c4)", 2), mail("j", "[oakline/garden] Run failed: CI - main (1a2b3c4)", 5)]);
  assert.deepEqual([...both].map(([id, x]) => [id, x.over]), [["i", false], ["j", true]]);
  assert.ok(clock.get("h") > Date.now() + 50 * 60_000 && clock.get("i") < Date.now() + 15 * 60_000, "only the closed one rests");
  // too many questions: everything waits an hour
  clock.clear();
  hub.status = 403;
  hub.headers = { "x-ratelimit-remaining": "0" };
  await askBuilds([mail("f", "[oakline/garden] Run failed: CI - main (1a2b3c4)"), mail("g", "[oakline/garden] Run failed: CI - main (1a2b3c4)")]);
  assert.ok([...clock.values()].every((t) => t > Date.now() + 50 * 60_000) && clock.size === 2);
  hub.status = 0;
  hub.headers = undefined;
  clock.clear();
}

// 4. the email agent: the notice leaves the lists, the one that still stands says so, and the all-clear only goes to who was alarmed
const agent = await lib("mailAgent.ts");
const save = (f, v) => (fs.mkdirSync("data", { recursive: true }), fs.writeFileSync(path.join("data", f), JSON.stringify(v)));
const state = () => JSON.parse(fs.readFileSync("data/mail-agent-state.json", "utf8"));
const look = (id, subject, o = {}) => ({ ...mail(id, subject), account: "h", ref: `h:${id}`, kind: "failed", why: "CI failed", status: "open", ...o });
save("mail-accounts.json", []);
save("mail-agent.json", { enabled: true, rules: [], reportHour: 23 });
const A = "[oakline/garden] Run failed: CI - main (1a2b3c4)", B = "[ferncorp/shop] Run failed: CI - main (1a2b3c4)";
save("mail-agent-state.json", {
  seen: [], activity: [], pending: [], followups: [], reports: [],
  looks: [look("l-1", A), look("l-2", B), look("l-3", A, { kept: 5 }), look("l-4", "Backup failed", { from: "nas@barn.example" })],
  important: [look("i-1", A, { toldAt: T0 - HOUR, why: "failure of yours" }), look("i-2", A, { toldAt: 0 })],
});
await agent.mailTick();
{
  const st = state();
  const how = Object.fromEntries([...st.looks, ...st.important].map((x) => [x.id, x.status]));
  assert.deepEqual(how, { "l-1": "over", "l-2": "open", "l-3": "open", "l-4": "open", "i-1": "over", "i-2": "over" }, "one the owner opened again stays");
  assert.equal(st.looks[1].build.url, hub.repos["ferncorp/shop"].runs[0].html_url);
  assert.equal(W.told.length, 1, "only the one that had rung");
  assert.match(W.told[0][0], /^Solved after \d+ h$/);
  assert.match(W.told[0][1], /CI passed again on main/);
  const v = await agent.mailView();
  assert.deepEqual(v.over.map((x) => [x.id, x.says, x.url]).sort(), ["i-1", "i-2", "l-1"].map((id) => [id, "CI passed again on main", passed[0].html_url]));
  assert.deepEqual(v.looks.map((x) => [x.id, !!x.build]), [["l-2", true], ["l-3", false], ["l-4", false]]);
  await agent.mailTick();
  assert.equal(W.told.length, 1, "told once");
  // the machine was off for days: what it finds out now is on the lists now, though the build passed long ago
  {
    const x = state();
    x.looks[0].over.at = T0 - 9 * 24 * HOUR;
    save("mail-agent-state.json", x);
    const o = (await agent.mailView()).over.find((y) => y.id === "l-1");
    assert.equal(o?.overAt, T0 - 9 * 24 * HOUR);
  }
  // opened again by the owner: it stays, whatever GitHub says
  await agent.notOver("l-1");
  clock.clear();
  await agent.mailTick();
  assert.equal(state().looks[0].status, "open");
}
{
  // the second is repaired: gone at its next turn. And with the GitHub part switched off nobody asks.
  hub.repos["ferncorp/shop"].runs.push(run({ conclusion: "success", run_number: 70, head_sha: "7".repeat(40), created_at: iso(0.5), updated_at: iso(0.4) }));
  W.off = ["github"];
  hub.asked.length = 0;
  clock.clear();
  await agent.mailTick();
  assert.deepEqual([state().looks[1].status, hub.asked.length], ["open", 0]);
  W.off = [];
  await agent.mailTick();
  assert.deepEqual([state().looks[1].status, state().looks[1].build, W.told.length], ["over", undefined, 1]);
  // nothing of it is open any more: GitHub and its CLI are left alone
  hub.asked.length = W.ran.length = 0;
  clock.clear();
  await agent.mailTick();
  assert.deepEqual([hub.asked.length, W.ran.length], [0, 0]);
}

// 5. the Inbox card says what GitHub said
const { agentItems } = await lib("agentWaitingRules.ts");
{
  const f = (o) => agentItems({ mail: { pending: [], asked: [], failed: [{ id: "l-2", at: T0, from: GH, subject: B, why: "CI failed on main", ...o }] } }, T0)[0].detail;
  assert.equal(f({ stands: true }), "CI failed on main · GitHub says it hasn't passed since");
  assert.equal(f({}), "CI failed on main");
}
console.log("build notices: ok");
