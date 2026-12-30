import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rules 268 to 270 as they run: the report schedule with a copied repository, the Friday draft beside one that waits, and
// the check that ticks off the morning brief. The real code with a pretend GitHub, Claude and clock, in a folder of its
// own. Run: node --experimental-transform-types scripts/test-less-repetition.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.LESS_TEST_DIR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-less-"));
  for (const d of ["data", "vault/AI/Cluster"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, LESS_TEST_DIR: dir, PORT: "9", TZ: "America/New_York" } });
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}
const DIR = process.env.LESS_TEST_DIR;
const H = 3_600_000;
const MIN = 60_000;

const W = (globalThis.__w = { asked: [], answer: () => ({ text: "{}" }), commits: {}, files: {}, rows: [], mails: [], rang: [], notes: [], drafts: 180, quiet: ["00:00", "00:00"], brief: null, facts: null, marked: [], master: true, paused: false, out: null, rewriting: false });
const w = "const w = globalThis.__w;";
const stubs = {
  "./aiModels": `export const modelFor = () => "sonnet";`,
  "./folderRepo": `export const repoOfFolder = () => undefined;`,
  "./vault": `export const vaultInfo = () => ({ root: ${JSON.stringify(path.join(DIR, "vault"))}, base: ${JSON.stringify(path.join(DIR, "vault", "AI"))} });`,
  "./githubReport": `${w} export const claudeNoTools = async (p) => { w.asked.push(p); return w.answer(p); }; export const extractJson = (t) => { try { return JSON.parse(t); } catch { return null; } };
    export const readGithubReport = async () => ({ since: "2026-12-01", repos: Object.keys(w.commits).map((id) => ({ id, name: id.split("/")[1], account: "me", pushedAt: "2026-12-28T20:00:00Z", prs: { merged: [] }, releases: [], issues: { closed: [] }, waiting: [], docs: [], commits: { items: [] } })) });`,
  "./github": `${w} export const ghToken = () => "t"; export const rest = async (u) => {
    const [, repo, tail] = /^\\/repos\\/([^/]+\\/[^/]+)\\/(.*)$/.exec(u); const list = w.commits[repo] ?? [];
    const one = /^commits\\/(\\w+)$/.exec(tail); if (one) return { files: (w.files[one[1]] ?? ["src/app.ts"]).map((filename) => ({ filename })), stats: { additions: 1, deletions: 0 }, commit: { message: list.find((c) => c.sha === one[1])?.title } };
    const q = new URLSearchParams(tail.split("?")[1]); const from = Date.parse(q.get("since")), to = q.get("until") ? Date.parse(q.get("until")) : Infinity;
    return Number(q.get("page") ?? 1) > 1 ? [] : list.filter((c) => c.at >= from && c.at < to).sort((a, b) => b.at - a.at).slice(0, Number(q.get("per_page") ?? 100)).map((c) => ({ sha: c.sha, commit: { message: c.title, committer: { date: new Date(c.at).toISOString() } } })); };`,
  "./sessionIndex": `${w} export const readAllIndexes = async () => [{ label: "One", rows: w.rows }];`,
  "./sessionReportRules": `export const dedupeRows = (l) => l;`,
  "./vaultBackup": `export const readBackupConfig = () => null;`,
  "./levelup": `export const readAreas = () => ({ repos: {}, clients: [] });`,
  "./workHome": `export const readWorkHome = () => ({ host: "x" }); export const isWorkHome = () => true;`,
  "./repoTasks": `export const readTasks = async () => [];`,
  "./projectPages": `export const readProjectPage = async () => undefined;`,
  "./fleetPause": `${w} export const isPaused = () => w.paused;`,
  "./standIn": `${w} export const claudeOut = async () => w.out;`,
  "./netSettings": `${w} export const productName = () => "Daedalus"; export const effectiveNetSettings = () => ({ alertsDrafts: w.drafts });`,
  "./outputs": `export const readOutputs = () => null; export const outputsFolderHere = () => null;`,
  "./mailAgent": `${w} export const sendAsOwner = async (m) => { w.mails.push(m); };`,
  "./sessionDigest": `export const redactSecrets = (t) => t;`,
  "./cluster": `${w} export const isMasterNow = async () => w.master;`,
  "./agentHome": `export const agentHome = async () => ({ isThis: true });`,
  "./modules": `export const moduleOn = () => true;`,
  "./push": `${w} export const sendPush = async (n) => { w.rang.push(n.title); w.notes.push(n); };`,
  "./telegram": `export const sendTelegram = async () => {};`,
  "./draftRewrite": `${w} export const isRewriting = () => w.rewriting; export const wishesFor = () => undefined;`,
  "./morning": `${w} export const todaysBrief = async () => w.brief; export const morningNow = async () => ({ facts: w.facts });`,
  "./morningOnce": `${w} export const noteLooked = async () => {}; export const markPoints = async (at, marks) => { w.marked.push(marks); w.brief.marks = { ...(w.brief.marks ?? {}), ...marks }; return true; };`,
  "./talosNotify": `${w} export const readTalosSettings = async () => ({ quietFrom: w.quiet[0], quietTo: w.quiet[1] }); export const localDay = (d) => d.toISOString().slice(0, 10);`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, `${f}.ts`).replace(/\\/g, "/")}`).href);
let clock = new Date("2026-12-29T09:00:00-05:00").getTime();
Date.now = () => clock;
const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, "data", f), "utf8"));
const sha = (s) => s.padEnd(40, "0");

// 1. the report schedule (rule 268)
{
  const P = await lib("projectReports");
  const at = Date.parse("2026-12-28T15:00:00-05:00");
  const fix = { sha: sha("aa11"), title: "Checkout: the total is rounded once", at };
  W.commits = { "me/garden-shop-copy": [fix], "me/garden-shop": [fix, { sha: sha("bb22"), title: "Fix the basket", at }], "me/recipe-notes": [{ sha: sha("cc33"), title: "docs: where the origin is", at }], "me/quiet": [], "me/recipe-box": [{ sha: sha("dd44"), title: "The shopping list keeps its order", at }] };
  W.files = { [sha("cc33")]: ["README.md", ".gitignore"] };
  W.rows = { a: { project: "garden-shop", folder: "C:\\code\\garden-shop", repo: "me/garden-shop", updatedAt: at, startedAt: at - H, userTurns: 3, title: "Checkout" }, h: { project: "9c1e5a7d2b3f4061a8c9d0e1f2a3b4c5", folder: "C:\\repos\\9c1e5a7d2b3f4061a8c9d0e1f2a3b4c5", updatedAt: at, startedAt: at - H, userTurns: 3, title: "Elsewhere" } };
  W.answer = () => ({ text: JSON.stringify({ inShort: ["One change went live."], releases: [], sections: [], liveChanges: [], waiting: [] }) });
  await P.saveSettings({ kinds: { daily: true, weekly: false, monthly: false } });
  await P.projectReportsTick(clock);
  assert.deepEqual(read("project-reports.json").map((e) => [e.key, e.state]), [["gardenshop", "done"]], "the project its sessions work in comes first");
  clock += 11 * MIN;
  await P.projectReportsTick(clock);
  const log = read("project-reports.json");
  assert.deepEqual(Object.fromEntries(log.map((e) => [e.key, e.state])), { gardenshop: "done", gardenshopcopy: "same", recipenotes: "small", quiet: "empty", recipebox: "done" }, "what needs no report doesn't cost ten minutes each; a folder named by a number is no project");
  assert.equal(log.find((e) => e.key === "gardenshopcopy").note, "The same changes as garden-shop: they are in its report.");
  assert.equal(W.asked.length, 2, "Claude wrote two reports, not four");
  assert.ok(!("marks" in P.recentReports()[0]) && P.recentReports().some((e) => e.note), "what a report told stays on this machine");
  clock += 11 * MIN;
  await P.projectReportsTick(clock);
  assert.equal(W.mails.length, 1);
  assert.match(W.mails[0].subject, /2 reports$/);
  assert.match(W.mails[0].text, /No report of their own:\n- (garden-shop-copy|recipe-notes) · 28 December 2026: /);
  assert.equal(await P.sendDigest(clock + 2 * H).then((r) => r.count), 0, "told once");
  // on demand it is always written; switched off, everything with work gets its own again
  const list = await P.listProjects(clock);
  const day = { kind: "daily", from: Date.parse("2026-12-28T00:00:00-05:00"), to: Date.parse("2026-12-29T00:00:00-05:00"), label: "28 December 2026", key: "daily:2026-12-28" };
  const notes = list.find((p) => p.key === "recipenotes");
  assert.equal((await P.makeReport(notes, day, "you")).state, "done");
  await P.saveSettings({ once: false });
  assert.equal((await P.makeReport(notes, day, "schedule")).state, "done");
  assert.equal(P.readSettings().kinds.weekly, false, "the other settings stay");
}

// 2. one waiting draft per stream (rule 269)
{
  const T = await lib("teamsUpdates");
  W.asked = [];
  const friday = Date.parse("2027-01-01T15:03:00-05:00");
  clock = friday;
  const c1 = { sha: sha("e1"), title: "The list has a search box", at: friday - 20 * H };
  const c2 = { sha: sha("e2"), title: "Rows can be sorted", at: friday - 2 * H };
  const wrote = (refs) => ({ text: JSON.stringify({ title: "What's new in App One", whatsNew: refs.map((r) => ({ text: `About ${r}`, refs: [r] })), howTo: [{ heading: "Search", steps: ["Open **List**."], refs: [refs[0]] }] }) });
  const stream = { id: "appone", name: "App One", app: "App One", chatId: "19:0123456789abcdef0123456789abcdef@thread.v2", chatName: "App One", sources: [{ kind: "commits", repo: "someone/app-one", branch: "main" }], schedule: { weekday: 5, time: "15:00", tz: "America/New_York" }, enabled: true, enabledAt: friday - 20 * 24 * H, avoid: [], createdAt: 1, lastPostAt: friday - 7 * 24 * H, coveredTo: friday - 7 * 24 * H, area: "CommunityForce" };
  const waiting = { id: "tu-old", stream: "appone", streamName: "App One", chatName: "App One", target: "teams", kind: "update", by: "work", ranAt: friday - 10 * H, toldAt: friday - 10 * H, since: 1, until: friday - 10 * H, state: "drafted", commits: [{ sha: c1.sha, title: c1.title, date: c1.at }], text: "What's new in App One", hash: "h1" };
  const put = (runs, more = {}) => fs.writeFileSync(path.join(DIR, "data", "teams-updates.json"), JSON.stringify({ streams: [stream], runs, ...more }));
  const now = () => { const s = read("teams-updates.json"); return { runs: s.runs.map((r) => [r.id === "tu-old" ? "old" : r.by, r.state]), slot: s.streams[0].lastSlot, old: s.runs.find((r) => r.id === "tu-old"), s }; };
  const slot = Date.parse("2027-01-01T15:00:00-05:00");

  // nothing newer: the draft that waits is the week's draft
  W.commits = { "someone/app-one": [c1] };
  W.answer = () => wrote([c1.sha.slice(0, 7)]);
  put([waiting]);
  await T.teamsUpdatesTick(clock);
  assert.deepEqual([now().runs, now().slot, W.asked.length, W.rang.length], [[["old", "drafted"]], slot, 0, 0]);

  // newer work: written again in its place, and the phone isn't told a second time
  W.commits["someone/app-one"] = [c1, c2];
  W.answer = () => wrote([c1.sha.slice(0, 7), c2.sha.slice(0, 7)]);
  put([waiting]);
  await T.teamsUpdatesTick(clock);
  assert.deepEqual(now().runs, [["schedule", "drafted"], ["old", "declined"]]);
  assert.deepEqual([now().old.declinedBy, now().old.reason, W.rang.length], ["Daedalus", "Replaced by the scheduled draft: more work landed.", 0]);

  // words the owner changed stay; the draft says newer work is out there
  put([{ ...waiting, edited: true }]);
  await T.teamsUpdatesTick(clock);
  assert.deepEqual([now().runs, now().old.newerAt, now().slot], [[["old", "drafted"]], clock, slot]);

  // one that is being written again right now is looked at in a minute
  W.rewriting = true;
  put([waiting]);
  await T.teamsUpdatesTick(clock);
  assert.deepEqual([now().runs, now().slot], [[["old", "drafted"]], undefined]);
  W.rewriting = false;

  // the writer failed: the one that waits still stands
  W.answer = () => ({ text: "", error: "busy" });
  put([waiting]);
  await T.teamsUpdatesTick(clock);
  assert.deepEqual(now().runs, [["schedule", "failed"], ["old", "drafted"]]);

  // Draft now takes the place of the one that waits; a recap stands beside it
  W.answer = () => wrote([c1.sha.slice(0, 7)]);
  put([waiting], { asked: ["appone"] });
  await T.teamsUpdatesTick(clock);
  assert.deepEqual(now().runs, [["you", "drafted"], ["old", "declined"]]);
  assert.equal(W.rang.length, 0, "the one that waits was told hours ago");
  put([waiting], { asked: ["appone"], askedHow: { appone: { days: 7 } } });
  await T.teamsUpdatesTick(clock);
  assert.deepEqual(now().runs, [["you", "drafted"], ["old", "drafted"]]);

  // the Yes: another draft with the same changes steps back, one about something else stays
  const other = (id, c) => ({ ...waiting, id, ranAt: waiting.ranAt - 1, commits: [{ sha: c.sha, title: c.title, date: c.at }] });
  put([waiting, other("tu-same", c1), other("tu-else", c2)]);
  const r = await T.teamsUpdatesPost({ action: "approve", id: "tu-old", hash: "h1", to: [] }, { name: "Owner", role: "owner" });
  assert.match(r.said, /Another draft with the same changes stepped back\.$/);
  assert.deepEqual(now().s.runs.map((x) => [x.id, x.state]), [["tu-old", "approved"], ["tu-same", "declined"], ["tu-else", "drafted"]]);
}

// 2b. updates written by themselves ring together (rule 290)
{
  const T = await lib("teamsUpdates");
  const at = Date.parse("2027-01-08T15:03:00-05:00");
  clock = at;
  W.rang = [];
  W.notes = [];
  const run = (id, name, more = {}) => ({ id, stream: id.slice(3), streamName: name, chatName: name, target: "site", kind: "update", by: "work", ranAt: at - H, since: 1, until: at - H, state: "drafted", commits: [{ sha: sha("f1"), title: "x", date: at }], text: "New", hash: "h", untold: at - H, ...more });
  const put = (runs) => fs.writeFileSync(path.join(DIR, "data", "teams-updates.json"), JSON.stringify({ streams: [], runs }));
  const runs = () => read("teams-updates.json").runs;
  put([run("tu-a", "App One", { untold: at - 20 * MIN }), run("tu-b", "App Two", { untold: at - 50 * MIN, problems: ["it names a price"] }), run("tu-c", "App Three", { state: "declined" }), run("tu-d", "App Four", { by: "schedule", state: "posted", untold: undefined, toldAt: at - 2 * H })]);
  await T.teamsUpdatesTick(clock);
  assert.deepEqual(W.rang, [], "the last one rang two hours ago");
  clock = at + H;
  W.quiet = ["00:00", "23:59"];
  await T.teamsUpdatesTick(clock);
  assert.deepEqual(W.rang, [], "not during quiet hours");
  W.quiet = ["00:00", "00:00"];
  await T.teamsUpdatesTick(clock);
  assert.deepEqual(W.notes, [{ title: "2 updates are ready for your Yes", body: "App Two and App One. Nothing goes out until you press Yes. One of them needs a change first.", tag: "teams-updates", url: "/inbox?one=agent%3Ateams%3Adraft%3Atu-b,agent%3Ateams%3Adraft%3Atu-a" }]);
  assert.deepEqual(runs().filter((r) => r.toldAt === clock).map((r) => [r.id, r.untold]), [["tu-a", undefined], ["tu-b", undefined]]);
  await T.teamsUpdatesTick(clock + MIN);
  assert.equal(W.rang.length, 1, "told once");
  // each one rings when the owner wants that
  W.drafts = 0;
  put([run("tu-a", "App One", { toldAt: clock, untold: undefined }), run("tu-e", "App Five")]);
  await T.teamsUpdatesTick(clock + 2 * MIN);
  assert.deepEqual([W.rang.at(-1), W.notes.at(-1).url], ["Site update ready: App Five", "/inbox?draft=update%3Atu-e"]);
  W.drafts = 180;
}

// 3. the check of the morning brief (rule 270)
{
  const C = await lib("briefCheck");
  W.asked = [];
  const at = new Date("2026-12-30T08:00:00-05:00").getTime();
  clock = at + 2 * MIN;
  W.brief = { at, text: "**Today**\n1. **Sign in on One.** Hours are left.\n2. **The blog fix** isn't committed yet." };
  const facts = (waiting, said) => ({ now: clock, since: at, waiting, worked: [{ title: "Blog", machine: "Two", at: clock, said, saidAt: clock, open: [] }], machines: [{ host: "a", label: "One", online: true, health: [] }], failed: [], schedules: [], limited: [], paused: false });
  const card = { id: "signin:one", kind: "signin", kindLabel: "Sign in again", title: "Claude on One", state: "waiting", machine: "One", at };
  W.facts = facts([card], "Still working on the fix.");
  W.answer = (p) => { const m = /no longer waiting on the owner: [^\n]+/.exec(p); return { text: JSON.stringify({ done: m ? [{ id: "p1", why: "Signed in again", seen: m[0] }, { id: "p2", why: "Committed", seen: "the fix is committed" }] : [] }) }; };
  await C.briefCheckTick(clock);
  assert.equal(W.asked.length, 0, "the first look only notes how things stand");
  assert.equal(read("brief-check.json").then.waiting[0].id, "signin:one");
  clock = at + 20 * MIN;
  await C.briefCheckTick(clock);
  assert.equal(W.asked.length, 0, "half an hour first");
  clock = at + 40 * MIN;
  W.facts = facts([], "Still working on the fix.");
  W.out = "signed out";
  await C.briefCheckTick(clock);
  W.out = null;
  W.master = false;
  await C.briefCheckTick(clock);
  W.master = true;
  assert.equal(W.asked.length, 0, "not while Claude is signed out, and only on the master");
  await C.briefCheckTick(clock);
  assert.equal(W.asked.length, 1);
  assert.match(W.asked[0], /- no longer waiting on the owner: Sign in again: Claude on One \(One\)/);
  assert.deepEqual(W.marked, [{ p1: { done: true, by: "daedalus", at: clock, why: "Signed in again" } }], "words that aren't in the facts tick nothing");
  // the same again is no reason to ask
  clock += 31 * MIN;
  await C.briefCheckTick(clock);
  assert.equal(W.asked.length, 1);
  assert.equal(read("brief-check.json").checks, 1);
  // something new: only what is open is asked about
  clock += 31 * MIN;
  W.facts = facts([], "The fix is committed and pushed.");
  await C.briefCheckTick(clock);
  assert.ok(W.asked.length === 2 && !/^p1:/m.test(W.asked[1]) && /^p2:/m.test(W.asked[1]));
  assert.equal(W.brief.marks.p2.done, true);
  // everything is done: it isn't looked at again
  clock += 3 * H;
  W.facts = facts([], "Something else.");
  await C.briefCheckTick(clock);
  assert.equal(W.asked.length, 2);
  // a point the owner opened again is left to them; a new brief starts afresh
  W.brief.marks = { p1: { done: false, by: "you", at: clock }, p2: W.brief.marks.p2 };
  await C.briefCheckTick(clock);
  assert.equal(W.asked.length, 2);
  W.brief = { at: clock, text: W.brief.text };
  await C.briefCheckTick(clock + MIN);
  assert.deepEqual([read("brief-check.json").at, read("brief-check.json").checks, W.asked.length], [clock, 0, 2]);
}

console.log("less repetition: 3 parts ok");
