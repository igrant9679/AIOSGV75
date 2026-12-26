import assert from "node:assert/strict";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/levelupRules.ts: LevelUp hand-offs — where they run, what happens next, what LevelUp is told.
// Run: node scripts/test-levelup.mjs
// levelupRules imports workStepRules without an extension, as the app's compiler wants (see test-talos.mjs)
register("data:text/javascript," + encodeURIComponent('export async function resolve(s, c, next) { try { return await next(s, c); } catch (e) { if (s.startsWith(".") && !/\\.[a-z]+$/.test(s)) return next(s + ".ts", c); throw e; } }'));
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "levelupRules.ts")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
const item = (over = {}, data = {}) => ({ id: 7, status: "requested", title: "Draft three LinkedIn posts", refType: "task", refId: "9", data: { kind: "task", access: "edit", area: { type: "client", name: "MeYouSocial" }, updates: [], ...data }, ...over });
const place = (o) => ({ key: o.label, kind: "machine", edit: true, local: true, lan: true, tool: "claude", ...o });
const pick = (ps) => ps[0] ?? null;
const usipPlace = place({ label: "Raider18 · Claude Code", host: "R", hostLabel: "Raider18", folder: "C:/Users/idris/usip" });
const areaPlace = place({ label: "Legion7 · Claude Code", host: "L", hostLabel: "Legion7", folder: "D:/MYS 2026" });
const ctx = { repos: ["igrant9679/usip", "igrant9679/levelup-second-brain", "sgrant5724/app"], places: { "igrant9679/usip": [usipPlace] }, areaPlaces: { MeYouSocial: areaPlace }, pick, myLabel: "Raider18" };

t("areas: the owner's choice, then obvious names, else none", () => {
  assert.equal(R.areaOfRepo("igrant9679/usip", { "igrant9679/USIP": "LSI Media" }), "LSI Media");
  assert.equal(R.areaOfRepo("x/communityforce-portal"), "CommunityForce");
  assert.equal(R.areaOfRepo("x/mys-site"), "MeYouSocial");
  assert.equal(R.areaOfRepo("x/lsi-media-web"), "LSI Media");
  assert.equal(R.areaOfRepo("igrant9679/mission-control"), "Personal");
  assert.equal(R.areaOfRepo("x/islsimilar"), null); // "lsi" inside a word is not LSI
  assert.equal(R.areaOfRepo("igrant9679/usip"), null);
});

t("a repository the text names: full name, or a unique whole-word short name", () => {
  assert.equal(R.repoMentioned("fix the login in igrant9679/usip please", ctx.repos), "igrant9679/usip");
  assert.equal(R.repoMentioned("look at usip's campaign page", ctx.repos), "igrant9679/usip");
  assert.equal(R.repoMentioned("the app is slow", ctx.repos), null); // "app" is under 4 letters
  assert.equal(R.repoMentioned("usipx stuff", ctx.repos), null);
});

t("plan: a named repository wins, with its best place", () => {
  const p = R.planFor(item({}, { instructions: "Change the onboarding copy in usip" }), ctx);
  assert.equal(p.repo, "igrant9679/usip");
  assert.equal(p.place.label, "Raider18 · Claude Code");
  assert.equal(p.access, "edit");
  assert.match(p.summary, /may change files/);
});

t("plan: a repository of ANOTHER client is not used; the area's own folder (or answer only) instead", () => {
  const lsi = { area: { type: "client", name: "LSI Media" }, instructions: "Look at what the meyousocial repo does for this" };
  const repos = [...ctx.repos, "igrant9679/meyousocial"];
  const places = { ...ctx.places, "igrant9679/meyousocial": [{ ...areaPlace, folder: "C:/meyousocial", label: "Legion7 · Claude Code" }] };
  const none = R.planFor(item({}, lsi), { ...ctx, repos, places, areaPlaces: {} });
  assert.equal(none.repo, null);
  assert.equal(none.place, null, "no LSI Media folder: answer only, not edits in another client's repository");
  assert.equal(none.access, "answer");
  assert.match(none.why, /belongs to MeYouSocial, not LSI Media/);
  const own = R.planFor(item({}, lsi), { ...ctx, repos, places, areaPlaces: { "LSI Media": { ...areaPlace, folder: "D:/LSI" } } });
  assert.equal(own.place.folder, "D:/LSI", "the area's own work folder");
  const same = R.planFor(item({}, { ...lsi, area: { type: "client", name: "MeYouSocial" } }), { ...ctx, repos, places, areaPlaces: {} });
  assert.equal(same.repo, "igrant9679/meyousocial", "a repository of the same client still wins");
  const chosen = R.planFor(item({}, lsi), { ...ctx, repos, places, areaPlaces: {}, repoAreas: { "igrant9679/meyousocial": "LSI Media" } });
  assert.equal(chosen.repo, "igrant9679/meyousocial", "the owner's own area choice for a repository counts");
});

t("plan: else the area's work folder; a machine that doesn't allow edits makes it answer only", () => {
  const p = R.planFor(item(), ctx);
  assert.equal(p.place.folder, "D:/MYS 2026");
  assert.equal(p.access, "edit");
  const ro = R.planFor(item(), { ...ctx, areaPlaces: { MeYouSocial: { ...areaPlace, edit: false } } });
  assert.equal(ro.access, "answer");
});

t("plan: no repository and no area folder → home folder, answer only, and it says how to allow edits", () => {
  const p = R.planFor(item({}, { area: { type: "personal", name: "Personal", goalTitle: "Run a marathon" } }), ctx);
  assert.equal(p.place, null);
  assert.equal(p.access, "answer");
  assert.match(p.summary, /no files changed/);
  assert.match(p.summary, /set a work folder for Personal/);
  assert.doesNotMatch(R.planFor(item({}, { access: "answer", area: null }), ctx).summary, /to let it change files/);
});

t("next step: propose new ones; only the claiming machine moves it on", () => {
  assert.equal(R.nextStep(item(), undefined, "Raider18", "2026-11-27"), "propose");
  assert.equal(R.nextStep(item({ status: "requested" }, { claimedBy: "Legion7" }), undefined, "Raider18", "2026-11-27"), "none");
  assert.equal(R.nextStep(item({ status: "proposed" }, { claimedBy: "Raider18" }), { status: "todo", approval: "waiting" }, "Raider18", "2026-11-27"), "none");
  assert.equal(R.nextStep(item({ status: "proposed" }, { claimedBy: "Raider18" }), { status: "todo", approval: "approved" }, "Raider18", "2026-11-27"), "approve");
  assert.equal(R.nextStep(item({ status: "approved" }, { claimedBy: "Legion7" }), { status: "todo" }, "Raider18", "2026-11-27"), "none");
});

t("next step: approved work starts on its day, once", () => {
  const a = item({ status: "approved" }, { claimedBy: "Raider18", when: "2026-11-30" });
  assert.equal(R.nextStep(a, { status: "todo" }, "Raider18", "2026-11-27"), "none");
  assert.equal(R.nextStep(a, { status: "todo" }, "Raider18", "2026-11-30"), "start");
  assert.equal(R.nextStep(a, { status: "doing" }, "Raider18", "2026-11-30"), "none");
  // sent back from review: our copy is in review, LevelUp says approved again → start again
  assert.equal(R.nextStep(item({ status: "approved" }, { claimedBy: "Raider18" }), { status: "review" }, "Raider18", "2026-11-27"), "start");
});

t("next step: running → finish / fail; review → done when accepted here", () => {
  const r = item({ status: "running" }, { claimedBy: "Raider18" });
  assert.equal(R.nextStep(r, { status: "doing" }, "Raider18", "x"), "none");
  assert.equal(R.nextStep(r, { status: "review", result: { text: "ok" } }, "Raider18", "x"), "finish");
  assert.equal(R.nextStep(r, { status: "todo", result: { text: "", error: "boom" } }, "Raider18", "x"), "fail");
  assert.equal(R.nextStep(r, undefined, "Raider18", "x"), "fail");
  assert.equal(R.nextStep(item({ status: "review" }, { claimedBy: "Raider18" }), { status: "done" }, "Raider18", "x"), "done");
  assert.equal(R.nextStep(item({ status: "review" }, { claimedBy: "Raider18" }), { status: "review" }, "Raider18", "x"), "none");
});

t("next step: a cancel is acknowledged once, then mirrored; done is mirrored", () => {
  assert.equal(R.nextStep(item({ status: "cancelled" }, { claimedBy: "Raider18", cancelAck: false }), { status: "doing" }, "Raider18", "x"), "ack");
  assert.equal(R.nextStep(item({ status: "cancelled" }, { claimedBy: "Raider18", cancelAck: true }), { status: "dismissed" }, "Raider18", "x"), "none");
  assert.equal(R.nextStep(item({ status: "done" }, { claimedBy: "Raider18" }), { status: "review" }, "Raider18", "x"), "mirror");
  assert.equal(R.nextStep(item({ status: "done" }, { claimedBy: "Raider18" }), { status: "done" }, "Raider18", "x"), "none");
});

t("the worker's prompt carries the owner's words, the area, and what was sent back", () => {
  const it = item({}, { instructions: "Friendly, under 150 words each", snapshot: { notes: "Use the brand guide", subtasks: ["Post 1", "Post 2"], projectName: "Spring", due: "2026-12-01" }, updates: [{ at: "x", by: "owner", text: "Sent back: shorter please" }, { at: "y", by: "fleet", text: "Started" }] });
  const p = R.luPrompt(it, "answer", R.sentBackNotes(it));
  for (const s of ["their client MeYouSocial", "Friendly, under 150 words", "Use the brand guide", "- Post 2", "Due: 2026-12-01", "shorter please", "Don't change any files"]) assert.ok(p.includes(s), s);
  const proj = R.luPrompt(item({}, { kind: "project", area: { type: "personal", name: "Personal", goalTitle: "Run a marathon" } }), "edit");
  assert.match(proj, /a personal goal: Run a marathon/);
  assert.match(proj, /Plan it into steps first/);
  assert.match(proj, /may change files/);
});

t("the outbox: the owner's own tasks and results to review, never LevelUp's own hand-offs", () => {
  const base = { source: { kind: "doc", label: "STATUS.md" }, priority: 2, updatedAt: Date.now() };
  const out = R.outboxFrom([
    { ...base, id: "a", repo: "igrant9679/usip", title: "Sign in to Railway", status: "todo", assignee: { kind: "me" } },
    { ...base, id: "b", repo: "x/communityforce-portal", title: "Fix tests", status: "review", assignee: { kind: "machine" } },
    { ...base, id: "c", repo: "levelup", title: "From LevelUp", status: "review", assignee: { kind: "machine" }, origin: { kind: "levelup" } },
    { ...base, id: "d", repo: "x/y", title: "Done one", status: "done", assignee: { kind: "me" } },
  ], { "igrant9679/usip": "LSI Media" });
  assert.deepEqual(out.map((o) => [o.id, o.kind, o.area]), [["a", "yours", "LSI Media"], ["b", "review", "CommunityForce"]]);
});

// ─── progress notes and the overview (LevelUp build -298) ───
t("progress: still working after 10 min, then every 30; nothing before or for another machine", () => {
  const now = Date.parse("2026-11-29T16:00:00Z");
  const ago = (m) => new Date(now - m * 60000).toISOString();
  const run = (ups, startedMin) => [item({ status: "running" }, { claimedBy: "Raider18", updates: ups }), { status: "doing", job: { id: "j", startedAt: now - startedMin * 60000 } }];
  const o = { me: "Raider18", now, today: "2026-11-29", paused: false, who: "Legion7 · Claude Code" };
  let [i, w] = run([{ at: ago(12), by: "fleet", text: "Started with Legion7 · Claude Code", state: "running" }], 12);
  assert.equal(R.progressNote(i, w, o), "Still working: 12 min so far on Legion7 · Claude Code");
  [i, w] = run([{ at: ago(5), by: "fleet", text: "Started", state: "running" }], 5);
  assert.equal(R.progressNote(i, w, o), null);
  [i, w] = run([{ at: ago(40), by: "fleet", text: "Started", state: "running" }, { at: ago(20), by: "fleet", text: "Still working: 20 min so far" }], 40);
  assert.equal(R.progressNote(i, w, o), null); // the last one is 20 min old: wait for 30
  [i, w] = run([{ at: ago(60), by: "fleet", text: "Started", state: "running" }, { at: ago(31), by: "fleet", text: "Still working: 29 min so far" }], 60);
  assert.equal(R.progressNote(i, w, o), "Still working: 60 min so far on Legion7 · Claude Code");
  assert.equal(R.progressNote(i, w, { ...o, me: "Legion7" }), null);
});
t("progress: held while paused, waiting for its day, each said once per approval; outputs once", () => {
  const o = { me: "Raider18", now: Date.parse("2026-11-29T16:00:00Z"), today: "2026-11-29", paused: true };
  const appr = { at: "2026-11-29T15:00:00Z", by: "owner", text: "Approved", state: "approved" };
  let i = item({ status: "approved" }, { claimedBy: "Raider18", updates: [appr] });
  assert.match(R.progressNote(i, undefined, o), /^Held: the fleet is paused/);
  i = item({ status: "approved" }, { claimedBy: "Raider18", updates: [appr, { at: "2026-11-29T15:01:00Z", by: "fleet", text: "Held: the fleet is paused in Mission Control" }] });
  assert.equal(R.progressNote(i, undefined, o), null);
  // sent back later: a new approval, so it is said again
  i = item({ status: "approved" }, { claimedBy: "Raider18", updates: [appr, { at: "2026-11-29T15:01:00Z", by: "fleet", text: "Held: the fleet is paused" }, { at: "2026-11-29T15:30:00Z", by: "owner", text: "Sent back: shorter", state: "approved" }] });
  assert.match(R.progressNote(i, undefined, o), /^Held/);
  i = item({ status: "approved" }, { claimedBy: "Raider18", when: "2026-12-01", updates: [appr] });
  assert.equal(R.progressNote(i, undefined, { ...o, paused: false }), "Waiting for its start day (2026-12-01); it starts then.");
  assert.equal(R.progressNote(item({ status: "approved" }, { claimedBy: "Raider18", updates: [appr] }), undefined, { ...o, paused: false }), null);
  const rev = item({ status: "review" }, { claimedBy: "Raider18", updates: [] });
  assert.equal(R.progressNote(rev, undefined, { ...o, outputs: "copied to LSI-Media/2026-11-29 1530 Draft (3 files)" }), "Saved in Fleet Outputs: LSI-Media/2026-11-29 1530 Draft (3 files)");
  assert.equal(R.progressNote(rev, undefined, { ...o, outputs: "not copied: the folder is missing" }), null);
  const said = item({ status: "done" }, { claimedBy: "Raider18", updates: [{ at: "2026-11-29T15:40:00Z", by: "fleet", text: "Saved in Fleet Outputs: x" }] });
  assert.equal(R.progressNote(said, undefined, { ...o, outputs: "copied to x" }), null);
});
t("overview: one row per login, names only, schedules judged, notes kept short", () => {
  const sub = (o) => ({ tool: "claude", plan: "Max", status: "ok", ...o });
  const snap = {
    at: Date.parse("2026-11-29T16:00:00Z"), pause: { paused: false },
    machines: [
      { label: "Legion7", host: "L", online: true, master: true, load: { cpu: 39, memUsed: 30, commitUsed: 52 }, version: "977fc32", localModel: "gpt-oss:20b", health: [{ level: "warn", label: "Ollama", detail: "not answering" }], subscriptions: [sub({ account: "a1", accountLabel: "Main", usedPercent: 40 }), sub({ tool: "codex", account: "c1", status: "not_set_up" })] },
      { label: "WINAI5", host: "W", online: true, load: { cpu: 6, memUsed: 52 }, subscriptions: [sub({ account: "a1", accountLabel: "Main", usedPercent: 70, status: "limited" })] },
      { label: "Raider18", host: "R", online: false, subscriptions: [] },
    ],
    sessions: { counts: { open: 5, working: 1, waiting: 0 }, open: [{ state: "working", title: "Fix the deck", machine: "Legion7", tool: "claude", lastActivityMinutesAgo: 2 }, { state: "idle (open, doing nothing)", title: "x" }] },
    jobs: { active: [{ mode: "new", machine: "WINAI5", tool: "claude", title: "Research", status: "running" }], failedLast24h: [{ mode: "reply", machine: "Idris-2-16gb", error: "Not logged in" }] },
    approvals: [], permissionPrompts: [{ id: 1 }],
    schedules: [{ title: "Chief of Staff", enabled: true, lastStatus: "delivered to Telegram", lastRun: "x" }, { title: "LSI Monday Status", enabled: true, lastStatus: "mission failed: timed out" }, { title: "Off", enabled: false }],
    notReachedOverLan: ["IdrisArea51 (timeout)"],
  };
  const ov = R.overviewFrom(snap, { from: "IdrisLegion7", work: { open: 3 }, backup: { lastAt: null, by: "", result: "No copy yet", repo: "o/r" } });
  assert.equal(ov.machines.length, 3);
  assert.deepEqual([ov.machines[0].mem, ov.machines[1].mem, ov.machines[0].issues], [52, 52, ["Ollama: not answering"]]);
  assert.deepEqual(ov.accounts, [{ tool: "claude", name: "Main", status: "limited", used: 70, resetsAt: null, machines: 2 }]);
  assert.deepEqual(ov.counts, { sessionsOpen: 5, working: 1, waiting: 0, jobsActive: 1, failed24h: 1, approvals: 0, permissionPrompts: 1 });
  assert.deepEqual(ov.running.map((r) => r.title), ["Research", "Fix the deck"]);
  assert.deepEqual(ov.failed, [{ title: "A reply", machine: "Idris-2-16gb", error: "Not logged in" }]);
  assert.deepEqual(ov.schedules.map((s) => s.ok), [true, false]);
  assert.deepEqual(ov.notes, ["Not reached: IdrisArea51 (timeout)"]);
  assert.equal(ov.from, "IdrisLegion7");
});
t("work counts: open by status, yours, by area (the task's own, else its repository's)", () => {
  const w = R.workCounts([
    { status: "todo", assignee: { kind: "me" }, repo: "igrant9679/usip" },
    { status: "doing", assignee: { kind: "machine" }, repo: "igrant9679/meyousocial-site", area: null },
    { status: "inbox", assignee: { kind: "none" }, repo: "levelup", area: "Personal" },
    { status: "dismissed", assignee: { kind: "me" }, repo: "x/y" },
  ], { "igrant9679/usip": "LSI Media" });
  assert.deepEqual([w.open, w.todo, w.doing, w.inbox, w.yours], [3, 1, 1, 1, 1]);
  assert.deepEqual(w.byArea.map((a) => a.name).sort(), ["LSI Media", "MeYouSocial", "Personal"]);
});

console.log(`\n${n} tests passed`);
