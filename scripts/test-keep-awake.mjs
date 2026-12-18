// Tests for lib/keepAwakeRules.ts (rule 184): which machines are kept awake while plugged in, and what is said about it.
// Run: node scripts/test-keep-awake.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "keepAwakeRules.ts")).href);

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

console.log(`\n${n} tests passed`);
