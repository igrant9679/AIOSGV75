import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Rule 173: self-healing. OneDrive restarts, catch-up updates, verdicts and what the owner is told.
// Run: node scripts/test-self-heal.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "selfHealRules.ts")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  console.log(`ok ${++n} - ${name}`);
};
const MIN = 60_000;
const H = 60 * MIN;
const now = Date.parse("2026-12-15T12:00:00Z");
const empty = () => ({ stalledSince: {}, tries: {}, checks: {}, behind: {}, told: {} });

t("settings: defaults on, switches respected", () => {
  assert.deepEqual(R.cleanHealSettings(null), { on: true, onedrive: true, updates: true });
  const s = R.cleanHealSettings({ on: true, onedrive: false, updates: "yes" });
  assert.deepEqual(s, { on: true, onedrive: false, updates: true });
  assert.equal(R.healAllowed(s, "onedrive"), false);
  assert.equal(R.healAllowed(s, "behind"), true);
  assert.equal(R.healAllowed({ ...s, on: false }, "behind"), false);
});

t("onedrive: due only after 20 minutes stalled, never self or offline", () => {
  const nodes = [
    { host: "A", online: true, syncStalled: true },
    { host: "B", online: false, syncStalled: true },
    { host: "C", online: true, syncStalled: true, self: true },
    { host: "D", online: true, syncStalled: false },
  ];
  let r = R.onedriveDue(nodes, empty(), now);
  assert.deepEqual(r.due, []);
  assert.deepEqual(Object.keys(r.track.stalledSince), ["A"]);
  r = R.onedriveDue(nodes, r.track, now + 19 * MIN);
  assert.deepEqual(r.due, []);
  r = R.onedriveDue(nodes, r.track, now + 20 * MIN);
  assert.deepEqual(r.due, ["A"]);
  // caught up: forgotten
  r = R.onedriveDue([{ host: "A", online: true, syncStalled: false }], r.track, now + 25 * MIN);
  assert.deepEqual(r.track.stalledSince, {});
});

t("onedrive: 2 h between tries, 3 a day at most", () => {
  let tr = empty();
  assert.equal(R.mayTry(tr, "A", now), true);
  tr = R.noteTry(tr, "A", now);
  assert.equal(tr.checks.A, now);
  assert.equal(R.mayTry(tr, "A", now + H), false);
  assert.equal(R.mayTry(tr, "A", now + 2 * H), true);
  tr = R.noteTry(tr, "A", now + 2 * H);
  tr = R.noteTry(tr, "A", now + 4 * H);
  assert.equal(R.mayTry(tr, "A", now + 8 * H), false, "three in a day");
  assert.equal(R.mayTry(tr, "A", now + 25 * H), true, "the first fell out of the day");
});

t("onedrive verdicts: judged 30 min after the restart, once", () => {
  let tr = R.noteTry(R.noteTry(empty(), "A", now), "B", now);
  tr = R.noteTry(tr, "C", now);
  const nodes = [
    { host: "A", online: true, syncStalled: false },
    { host: "B", online: true, syncStalled: true },
    { host: "C", online: false },
  ];
  let v = R.onedriveVerdicts(nodes, tr, now + 29 * MIN);
  assert.deepEqual([v.healed, v.notHealed], [[], []]);
  v = R.onedriveVerdicts(nodes, tr, now + 30 * MIN);
  assert.deepEqual(v.healed, ["A"]);
  assert.deepEqual(v.notHealed, ["B"]);
  assert.deepEqual(v.track.checks, {}, "C is off: dropped without a verdict");
  const again = R.onedriveVerdicts(nodes, v.track, now + 40 * MIN);
  assert.deepEqual([again.healed, again.notHealed], [[], []]);
});

t("tell the owner once a day per machine and problem", () => {
  let tr = empty();
  assert.equal(R.shouldTell(tr, "onedrive", "A", now), true);
  tr = R.noteTold(tr, "onedrive", "A", now);
  assert.equal(R.shouldTell(tr, "onedrive", "A", now + H), false);
  assert.equal(R.shouldTell(tr, "behind", "A", now + H), true);
  assert.equal(R.shouldTell(tr, "onedrive", "A", now + 24 * H), true);
});

const M = "5f6509d1234";
const master = { commit: M, current: true, servingSince: now - 3 * H };
const rows = [
  { host: "A", label: "A", online: true, commit: "369a699aaaa", canUpdate: true },
  { host: "B", label: "B", online: true, commit: M, canUpdate: true },
  { host: "C", label: "C", online: false, commit: "369a699aaaa", canUpdate: true },
  { host: "D", label: "D", online: true, commit: "369a699aaaa", canUpdate: false },
  { host: "E", label: "E", online: true, commit: "369a699aaaa", canUpdate: true, docsOnly: true },
  { host: "F", label: "F", online: true, commit: "369a699aaaa", canUpdate: true, updating: true },
  { host: "M", label: "M", online: true, commit: M, self: true, canUpdate: true },
];

t("behind: only machines that can take it, once per master commit", () => {
  assert.deepEqual(R.behindDue(rows, master, empty(), now).map((r) => r.host), ["A"]);
  const tr = R.noteBehind(empty(), "A", M, now);
  assert.deepEqual(R.behindDue(rows, master, tr, now), []);
  assert.deepEqual(R.behindDue(rows, { ...master, commit: "aaaaaaa1111" }, tr, now).map((r) => r.host).sort(), ["A", "B"]);
});

t("behind: never while the master is behind GitHub, new, or a rollout is held", () => {
  assert.deepEqual(R.behindDue(rows, { ...master, current: false }, empty(), now), []);
  assert.deepEqual(R.behindDue(rows, { ...master, servingSince: now - H }, empty(), now), []);
  assert.deepEqual(R.behindDue(rows, { ...master, servingSince: undefined }, empty(), now), []);
  assert.deepEqual(R.behindDue(rows, { ...master, rolloutHeld: true }, empty(), now), []);
  assert.deepEqual(R.behindDue(rows, { ...master, commit: "not a commit" }, empty(), now), []);
});

t("behind verdicts: healed when on the commit, not healed after 3 h idle", () => {
  let tr = R.noteBehind(empty(), "A", M, now);
  tr = R.noteBehind(tr, "D", M, now);
  tr = R.noteBehind(tr, "F", M, now);
  const later = [
    { host: "A", label: "A", online: true, commit: M },
    { host: "D", label: "D", online: true, commit: "369a699aaaa" },
    { host: "F", label: "F", online: true, commit: "369a699aaaa", updating: true },
  ];
  let v = R.behindVerdicts(later, tr, now + H);
  assert.deepEqual(v.healed, ["A"]);
  assert.deepEqual(v.notHealed, []);
  v = R.behindVerdicts(later, v.track, now + 3 * H);
  assert.deepEqual(v.healed, []);
  assert.deepEqual(v.notHealed, ["D"], "F is still updating");
  assert.equal(v.track.behind.D.done, true);
  const again = R.behindVerdicts(later, v.track, now + 4 * H);
  assert.deepEqual(again.notHealed, []);
});

t("the file is cleaned: bad hosts, commits, old tells and entries go", () => {
  const f = R.cleanHealFile(
    {
      log: [
        { id: "heal-abc-12", at: now, host: "A", label: "A", problem: "onedrive", action: "Restarted OneDrive", outcome: "tried", detail: "x" },
        { id: "nope", at: now, host: "A", problem: "onedrive" },
        { id: "heal-abc-13", at: now, host: "A", label: "A", problem: "reboot", action: "x", outcome: "tried" },
      ],
      track: {
        stalledSince: { A: now, "bad host!": now },
        tries: { A: [now - 2 * H, now - 8 * 24 * H] },
        checks: { A: now - 2 * H, B: now - 30 * H },
        behind: { A: { commit: M, at: now }, B: { commit: "zzz", at: now } },
        told: { "onedrive:A": now - H, "behind:B": now - 8 * 24 * H, "evil:A": now },
      },
    },
    now,
  );
  assert.equal(f.log.length, 1);
  assert.deepEqual(Object.keys(f.track.stalledSince), ["A"]);
  assert.deepEqual(f.track.tries.A, [now - 2 * H]);
  assert.deepEqual(Object.keys(f.track.checks), ["A"]);
  assert.deepEqual(Object.keys(f.track.behind), ["A"]);
  assert.deepEqual(Object.keys(f.track.told), ["onedrive:A"]);
});

t("log entries get ids and are capped", () => {
  let f = { log: [], track: empty() };
  for (let i = 0; i < R.LOG_KEEP + 5; i++) f = R.addEntry(f, { at: now + i, host: "A", label: "A", problem: "behind", action: "Asked for the update", outcome: "tried", detail: "" }, `r${i}`);
  assert.equal(f.log.length, R.LOG_KEEP);
  assert.match(f.log[0].id, /^heal-[\w-]+$/);
  const bad = R.addEntry(f, { at: now, host: "not ok!", label: "x", problem: "behind", action: "x", outcome: "tried", detail: "" }, "z");
  assert.equal(bad.log.length, R.LOG_KEEP, "a bad host is not logged");
});

t("summary says what it couldn't fix, what it fixed, and what is off", () => {
  const on = R.cleanHealSettings({});
  const e = (outcome, label = "Idris-2") => ({ id: "heal-x-1", at: now - H, host: "H", label, problem: "onedrive", action: "x", outcome, detail: "" });
  assert.equal(R.healSummary({ ...on, on: false }, { log: [], track: empty() }, now).level, "info");
  assert.match(R.healSummary(on, { log: [], track: empty() }, now).text, /nothing needed fixing/);
  assert.match(R.healSummary(on, { log: [e("healed")], track: empty() }, now).text, /Fixed 1 problem by itself/);
  const w = R.healSummary({ ...on, updates: false }, { log: [e("not-healed"), e("not-healed")], track: empty() }, now);
  assert.equal(w.level, "warn");
  assert.match(w.text, /2 problems it couldn't fix in the last day: Idris-2 \(catch-up updates switched off\)/);
  assert.match(R.healSummary(on, { log: [e("not-healed")], track: empty() }, now + 25 * H).text, /nothing needed fixing/);
});

console.log(`${n} passed`);
