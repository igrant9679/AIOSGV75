// Tests for lib/keepAwakeRules.ts (rule 184): which machines are kept awake while plugged in, and what is said about it.
// Run: node scripts/test-keep-awake.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "keepAwakeRules.ts")).href);
const RR = await import(pathToFileURL(path.join(here, "..", "lib", "restartRules.ts")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};

t("auto: the Work home, the primary and the backup stay awake; workstations sleep", () => {
  assert.equal(R.wantKeepAwake("auto", { groupOn: true, role: "primary", workHome: false }).want, true);
  assert.equal(R.wantKeepAwake("auto", { groupOn: true, role: "backup", workHome: false }).want, true);
  assert.equal(R.wantKeepAwake("auto", { groupOn: true, role: "workstation", workHome: false }).want, false);
  assert.equal(R.wantKeepAwake("auto", { groupOn: true, role: "workstation", workHome: true }).want, true);
  // a lone machine (group off) reads as "backup" by default: it is not kept awake for that
  assert.equal(R.wantKeepAwake("auto", { groupOn: false, role: "backup", workHome: false }).want, false);
});

t("the machine's own switch wins", () => {
  assert.equal(R.wantKeepAwake("off", { groupOn: true, role: "primary", workHome: true }).want, false);
  assert.equal(R.wantKeepAwake("on", { groupOn: true, role: "workstation", workHome: false }).want, true);
  assert.equal(R.cleanMode("nonsense"), "auto");
});

t("a heartbeat's copy is cleaned", () => {
  assert.equal(R.cleanKeepAwake(null), null);
  const s = R.cleanKeepAwake({ mode: "x", want: "yes", why: "a\u0000b".repeat(50), holding: true, ac: 1 });
  assert.equal(s.mode, "auto");
  assert.equal(s.want, false);
  assert.equal(s.ac, null);
  assert.ok(s.why.length <= 80 && !s.why.includes("\u0000"));
});

t("what is said", () => {
  assert.equal(R.keepAwakeText(null).level, "info");
  assert.equal(R.keepAwakeText({ mode: "auto", want: true, why: "it is the Work home", holding: true, ac: true }).level, "ok");
  assert.equal(R.keepAwakeText({ mode: "auto", want: true, why: "it is the Work home", holding: false, ac: null }).level, "warn");
  assert.match(R.keepAwakeText({ mode: "auto", want: true, why: "w", holding: true, ac: false }).text, /on battery/);
  assert.match(R.keepAwakeText({ mode: "auto", want: false, why: "a workstation sleeps as Windows says", holding: false, ac: null }).text, /allowed/);
  assert.match(R.keepAwakeText({ mode: "on", want: true, why: "w", holding: true, ac: true }, "linux").text, /only Windows/);
});

t("a power cut: kept awake on battery down to the floor, then Windows decides", () => {
  assert.deepEqual(R.parseHelperLine("AC"), { ac: true, battery: null });
  assert.deepEqual(R.parseHelperLine("BATTERY 92"), { ac: false, battery: 92 });
  assert.deepEqual(R.parseHelperLine("BATTERY"), { ac: false, battery: null });
  assert.deepEqual(R.parseHelperLine("BATTERY 255"), { ac: false, battery: null });
  assert.equal(R.parseHelperLine("hello"), null);
  const on = { mode: "auto", want: true, why: "it is the Work home", holding: true, ac: false };
  assert.match(R.keepAwakeText({ ...on, battery: 92 }).text, /at 92%.*still kept awake until the battery is down to 30%/);
  assert.match(R.keepAwakeText({ ...on, battery: 22 }).text, /at 22%.*below 30%, so Windows may put it to sleep/);
  assert.match(R.keepAwakeText({ ...on, ac: true }).text, /through a power cut on battery down to 30%/);
  assert.equal(R.cleanKeepAwake({ ...on, battery: 140 }).battery, null);
  assert.equal(R.cleanKeepAwake({ ...on, battery: 57.4 }).battery, 57);
  // the two files say the same floor (restartRules can't import this one: a pure file runs alone in Node)
  assert.equal(RR.BATTERY_FLOOR, R.KEEP_BATTERY_FLOOR);
});

console.log(`\n${n} tests passed`);
