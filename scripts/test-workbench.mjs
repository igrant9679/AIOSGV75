/** Rule 347: what the Workbench opens on, what it offers first, and how a project stands. node --experimental-transform-types scripts/test-workbench.mjs */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { benchPlaces, changesStand, firstPlace, isReview, latelyIn, nameIn, notAProject, placeName, saveStand, sessionStand, sessionsIn } = await import("../lib/workbenchRules.ts");

const h = 3600e3, now = Date.UTC(2027, 0, 1, 12);
let n = 0;
const s = (host, cwd, hoursAgo, more = {}) => ({ key: `claude:${++n}`, host, cwd, project: "Garden shop", title: "Make the basket", userTurns: 4, origin: "cli", updatedAt: now - hoursAgo * h, status: "ended", ...more });
const errand = { project: "Unsorted", userTurns: 1, origin: "sdk-cli" };
const places = (sessions, more = {}) => benchPlaces({ sessions, made: [], gone: new Set(), here: "PC1", label: (x) => ({ PC1: "Office PC", PC2: "Kitchen PC" })[x] ?? x, away: (x) => x === "PC9", ...more });
const names = (list) => list.map((p) => p.name);

{
  for (const f of ["C:\\Users\\kim\\AppData\\Local\\Temp\\claude\\x\\scratchpad", "C:\\Windows\\System32", "C:\\Users\\kim\\.helper\\workspace", "/home/kim/.helper", "/tmp/try", "C:\\Users\\kim\\Documents", "C:\\Users\\kim\\Documents\\Codex\\2026-10-02\\what-is-this", "C:\\Users\\kim\\AppData\\Roaming\\Claude\\scratch-workspaces\\a\\b\\scratch-2026", "D:\\code\\mission-control\\data\\teams-updates-work", "C:\\Program Files (x86)\\Tool", "D:\\"]) assert.equal(notAProject(f), true, f);
  for (const f of ["C:\\Users\\kim\\garden-shop", "D:\\code\\mission-control", "/home/kim/garden-shop", "C:\\Users\\kim\\garden-shop\\.claude\\worktrees\\fix-basket", "D:\\windows-app", "C:\\Users\\kim\\temperature"]) assert.equal(notAProject(f), false, f);
  assert.equal(placeName("C:\\Users\\kim\\garden-shop\\.claude\\worktrees\\fix-basket"), "garden-shop, copy fix-basket");
  assert.equal(placeName("/home/kim/garden-shop/"), "garden-shop");
  console.log("ok - which folders are projects, and what a copy is called");
}

const shop = "C:\\Users\\kim\\garden-shop", notes = "C:\\Notes", lab = "C:\\Users\\kim\\lab";
const all = places([
  s("PC1", lab, 240),
  s("PC2", shop, 2),
  s("PC2", shop.toUpperCase() + "\\", 0.1, { status: "running" }),
  ...Array.from({ length: 30 }, () => s("PC2", notes, 1, errand)),
  s("PC2", "C:\\Windows\\System32", 0.5),
  s("PC9", "C:\\far", 0.2, { status: "running" }),
  s("PC1", "C:\\Users\\kim", 0.1),
  s("PC1", "C:\\half-read", 0.1, { indexing: true }),
  s("PC1", "C:\\put-away", 0.1, { hidden: true }),
  s("PC1", "C:\\deleted", 0.1),
], { made: [{ host: "PC1", folder: "C:\\Projects\\brand-new" }, { host: "PC2", folder: shop }, { host: "PC1", folder: "C:\\Users\\kim\\AppData\\Local\\Temp\\made-there" }], gone: new Set(["PC1|c:/deleted"]) });
{
  const of = (name) => all.find((p) => p.name.toLowerCase() === name);
  assert.deepEqual(names(all.filter((p) => !p.other)).map((x) => x.toLowerCase()), ["garden-shop", "far", "lab", "brand-new", "made-there"], "last worked in first; a folder the owner made is one wherever it is");
  assert.deepEqual([of("garden-shop").sessions, of("garden-shop").working, of("garden-shop").label], [2, true, "Kitchen PC"], "one folder, however it is written");
  assert.deepEqual([of("notes").other, of("notes").at, of("notes").sessions], [true, 0, 0], "a hundred small runs of programs make no project");
  assert.equal(of("system32").other, true);
  assert.equal(of("far").working, false, "what a machine that is off said last isn't going on now");
  for (const gone of ["kim", "half-read", "put-away", "deleted"]) assert.equal(of(gone), undefined, gone);
  console.log("ok - projects and other folders, last worked in first");
}
{
  assert.equal(firstPlace(all, null).name.toLowerCase(), "garden-shop", "where somebody worked last, on whichever machine, not this machine's newest");
  assert.equal(firstPlace(all, { host: "PC1", folder: "c:/users/kim/lab/" }).name, "lab", "the last place used in this browser");
  assert.equal(firstPlace(all, { host: "PC9", folder: "C:\\far" }).name.toLowerCase(), "garden-shop", "not on a machine that is off: its files can't be read");
  assert.equal(firstPlace(all, { host: "PC1", folder: "C:\\long-gone" }).name.toLowerCase(), "garden-shop");
  assert.equal(firstPlace(places([s("PC2", "C:\\Windows\\System32", 1)]), null).name, "System32", "better than nothing");
  assert.equal(firstPlace(places([s("PC9", "C:\\far", 1)]), null).name, "far");
  assert.equal(firstPlace([], null), null);
  const shut = places([s("PC2", shop, 1), s("PC1", lab, 9)], { closed: (x) => x === "PC2" });
  assert.equal(firstPlace(shut, { host: "PC2", folder: shop }).name, "lab", "not on a machine that lets no other one in");
  assert.deepEqual(latelyIn(shut, 5).map((p) => p.say), ["lab"]);
  console.log("ok - where it opens");

  const two = places([s("PC1", shop, 1), s("PC2", shop, 2), s("PC1", lab, 3), s("PC9", "C:\\far", 0)], { made: [{ host: "PC1", folder: "C:\\Projects\\brand-new" }] });
  assert.deepEqual(latelyIn(two, 5).map((p) => p.say), ["garden-shop · Office PC", "garden-shop · Kitchen PC", "lab"], "two of one name say their machine; nobody has worked in a new one yet");
  assert.equal(latelyIn(two, 1)[0].say, "garden-shop");
  const same = places([s("PC1", "D:\\new\\garden-shop", 1), s("PC1", "D:\\old\\garden-shop", 2), s("PC2", shop, 3)]);
  assert.deepEqual(same.map((p) => nameIn(same, p)), ["garden-shop · in new · Office PC", "garden-shop · in old · Office PC", "garden-shop · Kitchen PC"], "two of one name on one machine say the folder they are in");
  console.log("ok - the few worked in lately");
}
{
  const review = s("PC1", shop, 0.5, { title: "Review", firstPrompt: "You are reviewing changes another coding session made in this project folder." });
  const mine = [s("PC1", shop, 5), review, s("PC1", shop, 2, { title: "Newest" }), s("PC1", shop, 0.1, errand), s("PC2", shop, 0), s("PC1", lab, 0)];
  const r = sessionsIn(mine, { host: "PC1", folder: "c:/users/kim/garden-shop" });
  assert.equal(isReview(review), true);
  assert.deepEqual([r.real.length, r.short.length, r.first.title], [3, 1, "Newest"], "not the second opinion, not a program's small run");
  assert.equal(sessionsIn([review], { host: "PC1", folder: shop }).first, review, "the review when there is nothing else");
  assert.equal(sessionsIn([s("PC1", shop, 1, errand)], { host: "PC1", folder: shop }).first, undefined, "a new session is offered instead");
  console.log("ok - which session it opens");
}
{
  const ago = () => "3h";
  assert.deepEqual([undefined, { status: "running", updatedAt: 1 }, { status: "waiting", updatedAt: 1 }, { status: "ended", updatedAt: 1 }].map((x) => sessionStand(x, ago)), [{ say: "start one", tone: "" }, { say: "at work now", tone: "well" }, { say: "waits for you", tone: "wait" }, { say: "3h ago", tone: "" }]);
  const f = (more = {}) => ({ git: true, onBase: true, remote: "origin", upstream: "origin/main", ahead: 0, behind: 0, files: [], ...more });
  assert.deepEqual([null, f({ git: false }), f(), f({ files: [{}] }), f({ files: [{}, {}] })].map((x) => changesStand(x).say), ["…", "no history", "none", "1 file", "2 files"]);
  // a folder that can't be read doesn't look as if it were still being read, and an empty project isn't "all committed"
  assert.deepEqual([changesStand(null, true).say, saveStand(null, [], true).say, saveStand(f({ hasCommits: false, remote: undefined, upstream: undefined }), []).say, saveStand(f({ hasCommits: false, files: [{}] }), []).say], ["not read", "not read", "nothing yet", "1 to commit"]);
  assert.deepEqual([[null, []], [f({ git: false }), []], [f({ files: [{}], ahead: 2 }), ["test"]], [f({ files: [{}], ahead: 2 }), []], [f({ ahead: 2, behind: 1 }), []], [f({ behind: 1 }), []], [f({ upstream: undefined, onBase: false, aheadOfBase: 3 }), []], [f(), []], [f({ remote: undefined, upstream: undefined }), []], [f(), ["test", "build"]]].map(([x, bad]) => saveStand(x, bad).say), ["…", "no history", "a check fails", "1 to commit", "2 to push", "1 to pull", "3 to push", "all pushed", "all committed", "2 checks fail"]);
  assert.deepEqual(saveStand(f({ upstream: undefined, ahead: undefined, behind: undefined }), []), { say: "not pushed yet", tone: "" }, "the main line of a repository that was never pushed isn't called safe");
  console.log("ok - how the session, the changes and the saving stand");
}
