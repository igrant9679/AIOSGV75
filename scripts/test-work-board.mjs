import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";

// Rule 333: Work opens with the work (lib/workBoardRules.ts), Flow's quiet machines stand together (quietLanes in
// lib/flowRules.ts) and the Sessions page's short runs stand behind one line (tuck in lib/sessionBands.ts).
// Run: node --experimental-strip-types scripts/test-work-board.mjs
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { LANES, FIRST, aside, board, counts, emptyLine, firstOf, isWho, wideOnes } = await import("../lib/workBoardRules.ts");
const { quietLanes } = await import("../lib/flowRules.ts");
const { tuck, TUCK_FROM } = await import("../lib/sessionBands.ts");
const { isShort } = await import("../lib/workHoursRules.ts");

let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
let id = 0;
const task = (more = {}) => ({ id: `t${++id}`, repo: "sam/garden", title: "Order the labels", status: "todo", priority: 2, updatedAt: 1000 + id, assignee: { kind: "me" }, source: { kind: "doc", path: "docs/weekly.docx" }, ...more });
const mach = { kind: "machine" };

t("what needs a look comes first, and a section with nothing in it isn't drawn", () => {
  const b = board([task(), task({ status: "review", assignee: mach }), task({ status: "done" }), task({ status: "dismissed" })]);
  assert.deepEqual(b.lanes.map((l) => l.status), ["review", "todo"]);
  assert.deepEqual(b.empty, ["in progress", "new"]);
  assert.equal(b.done.length, 1);
  assert.equal(b.dismissed.length, 1);
  assert.deepEqual(LANES.map((l) => l.status), ["review", "doing", "inbox", "todo"]);
});
t("every open task is in exactly one place", () => {
  const all = [];
  for (const status of ["inbox", "todo", "doing", "review", "done", "dismissed"]) for (const extra of [{}, { goneFromSource: true }, { title: "Paint the shed — optional — one day" }, { goneFromSource: true, kept: true }]) all.push(task({ status, ...extra }));
  const b = board(all);
  const seen = [...b.lanes.flatMap((l) => [...l.main, ...l.later, ...l.left]), ...b.done, ...b.dismissed].map((x) => x.id);
  assert.equal(seen.length, all.length);
  assert.equal(new Set(seen).size, all.length);
});
t("optional ones and ones that left their document stand aside; one the owner keeps doesn't", () => {
  const opt = task({ title: "Paint the shed — optional — one day" });
  const gone = task({ goneFromSource: true });
  const kept = task({ goneFromSource: true, kept: true });
  const b = board([task(), opt, gone, kept]).lanes[0];
  assert.deepEqual([b.main.length, b.later.map((x) => x.id), b.left.map((x) => x.id)], [2, [opt.id], [gone.id]]);
  assert.equal(aside({ ...gone, status: "doing" }), false, "what is being worked on never stands aside");
});
t("what waits for a yes is first, then the urgent, then the newest", () => {
  const old = task({ priority: 1, updatedAt: 1 });
  const fresh = task({ priority: 1, updatedAt: 9 });
  const later = task({ priority: 3, updatedAt: 99 });
  const ask = task({ priority: 3, updatedAt: 0, origin: { kind: "levelup" }, approval: "waiting", assignee: mach });
  assert.deepEqual(board([later, old, ask, fresh]).lanes[0].main.map((x) => x.id), [ask.id, fresh.id, old.id, later.id]);
});
t("the empty ones are named in one line", () => {
  assert.equal(emptyLine([]), "");
  assert.equal(emptyLine(["new"]), "Nothing new.");
  assert.equal(emptyLine(["to review", "in progress"]), "Nothing to review or in progress.");
  assert.equal(emptyLine(LANES.map((l) => l.none)), "Nothing to review, in progress, new or left to do.");
});
t("the numbers on the filters add up", () => {
  const list = [task(), task(), task({ assignee: mach }), task({ assignee: { kind: "teammate" }, status: "review" }), task({ assignee: { kind: "none" }, repo: "sam/shed" }), task({ title: "Paint — optional — one day", repo: "sam/barn" }), task({ goneFromSource: true, repo: "sam/attic" }), task({ status: "done" }), task({ assignee: mach, origin: { kind: "levelup" }, approval: "waiting" })];
  const c = counts(list);
  assert.deepEqual(c, { open: 6, optional: 1, projects: 2, me: 2, fleet: 3, none: 1, ready: 1 });
  assert.equal(c.me + c.fleet + c.none, c.open);
  for (const w of ["me", "fleet", "none"]) assert.ok(list.filter((x) => isWho(x, w)).length >= c[w]);
  assert.equal(list.filter((x) => isWho(x, "")).length, list.length);
});
t("the first cards, never a button for one more", () => {
  const list = Array.from({ length: 40 }, (_, i) => i);
  assert.deepEqual([firstOf(list, false).shown.length, firstOf(list, false).more], [FIRST, 40 - FIRST]);
  assert.deepEqual([firstOf(list, true).shown.length, firstOf(list, true).more], [40, 0]);
  assert.deepEqual([firstOf(list.slice(0, FIRST + 1), false).shown.length, firstOf(list.slice(0, FIRST + 1), false).more], [FIRST + 1, 0]);
  assert.equal(firstOf(Array(400).fill(0), true).shown.length, 150);
});
t("two small sections share a line, a lone one has it to itself", () => {
  const l = (main, later = 0) => ({ main: Array(main), later: Array(later), left: [] });
  assert.deepEqual(wideOnes([l(1), l(2), l(30)]), [false, false, true]);
  assert.deepEqual(wideOnes([l(1), l(1), l(1), l(30)]), [false, false, true, true]);
  assert.deepEqual(wideOnes([l(1), l(30)]), [true, true]);
  assert.deepEqual(wideOnes([l(1, 4), l(1)]), [true, true], "one with folded ones isn't small");
  assert.deepEqual(wideOnes([]), []);
});
t("machines with nothing to show stand together", () => {
  const l = (label, o = {}) => ({ label, queue: [], running: [], recent: [], ...o });
  const r = quietLanes([l("a"), l("b", { queue: [1] }), l("c", { recent: [1] }), l("d", { running: [1] }), l("e")]);
  assert.deepEqual([r.busy.map((x) => x.label), r.quiet.map((x) => x.label)], [["b", "c", "d"], ["a", "e"]]);
});
t("short runs of programs stand behind a line, unless there are only a few or one is being looked at", () => {
  const test = (k) => ({ k, userTurns: 1, project: "Unsorted", origin: "sdk-cli" });
  const own = { k: "own", userTurns: 1, project: "Unsorted", origin: "claude-desktop" };
  const brief = { k: "brief", userTurns: 1, project: "chief-of-staff", origin: "sdk-cli" };
  const rows = [own, test(1), test(2), brief, test(3)];
  const r = tuck(rows, isShort, () => false);
  assert.deepEqual([r.shown.map((x) => x.k), r.short.map((x) => x.k)], [["own", "brief"], [1, 2, 3]]);
  assert.equal(tuck(rows.slice(0, 3), isShort, () => false).short.length, 0, `fewer than ${TUCK_FROM} stay`);
  assert.deepEqual(tuck([...rows, test(4)], isShort, (x) => x.k === 2).shown.map((x) => x.k), ["own", 2, "brief"], "the one that runs, waits or is open stays");
  assert.equal(tuck(rows, isShort, () => true).shown, rows);
});
t("on the page: the tasks come before the settings, which open by their address", () => {
  const src = fs.readFileSync(new URL("../components/hub/WorkSection.tsx", import.meta.url), "utf8");
  const at = (s) => {
    const i = src.indexOf(s);
    assert.ok(i > 0, `not found: ${s}`);
    return i;
  };
  assert.ok(at("{lanes.map(") < at('<FoldPanel title="Assigning and starting"'));
  assert.ok(at('<FoldPanel title="Assigning and starting"') < at('title="LevelUp"'));
  assert.ok(at('title="LevelUp"') < at('<FoldPanel title="Project outputs"'));
  const places = fs.readFileSync(new URL("../lib/settingsIndex.ts", import.meta.url), "utf8");
  assert.equal((places.match(/"\/work#assigning-and-starting"/g) ?? []).length, 3);
});
console.log(`work board: all ${n} passed`);
