// Tests for lib/bridgeRules.ts: what the status note and the ops digest (read by the morning brief) say about
// machines and schedules. Run: node scripts/test-bridge-rules.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { healthLines, STALE_REPORT_MS, backupRanText, scheduleStatusText } = await import(pathToFileURL(path.join(here, "..", "lib", "bridgeRules.ts")).href);

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};

const now = Date.parse("2026-12-17T13:00:00Z");
const rep = (host, label, ago, checks) => ({ host, label, worst: "warn", checkedAt: now - ago, checks });
const cluster = { id: "cluster", level: "warn", label: "Machine group", detail: "3 of 5 other machine(s) offline" };
const dash = { id: "daemon-hermes-dashboard", level: "warn", label: "Hermes Dashboard", detail: "Installed but not answering on port 9119." };
const fine = { id: "disk", level: "ok", label: "Free disk space", detail: "plenty" };

t("retired machines are left out, old reports say so without their issues (2026-12-17)", () => {
  const lines = healthLines(
    [
      rep("DESKTOP-P2HRJLJ", "Sabine-1", 8 * 86_400_000, [cluster, dash]),
      rep("DESKTOP-M484Q7B", "Idris-2-16gb", STALE_REPORT_MS + 60_000, [dash]),
      rep("DESKTOP-DELL7740", "SabineDELL7740", 30 * 60_000, [dash, fine]),
    ],
    { self: "IdrisLegion7", isRetired: (h) => h === "DESKTOP-P2HRJLJ", now },
  );
  assert.deepEqual(lines.map((l) => l.label), ["Idris-2-16gb", "SabineDELL7740"]);
  assert.equal(lines[0].stale, true);
  assert.deepEqual(lines[0].issues, []);
  assert.deepEqual(lines[1].issues, ["Hermes Dashboard: Installed but not answering on port 9119."]);
  assert.equal(lines[1].stale, undefined);
});

t("who is offline is the writer's call: another machine's Machine group check is left out", () => {
  const lines = healthLines(
    [rep("IdrisArea51", "IdrisArea51", 60_000, [cluster]), rep("IdrisLegion7", "IdrisLegion7", 60_000, [cluster])],
    { self: "idrislegion7", isRetired: () => false, now },
  );
  assert.deepEqual(lines[0].issues, []); // Area51's own view at boot time
  assert.deepEqual(lines[1].issues, ["Machine group: 3 of 5 other machine(s) offline"]); // the master's
});

t("a schedule a backup ran is said to be as designed, old wording included", () => {
  assert.equal(backupRanText("WINAI5"), "the backup WINAI5 ran it while the master was off (as designed; nothing to fix)");
  assert.equal(scheduleStatusText("ran on WINAI5 while this one was off"), backupRanText("WINAI5"));
  assert.equal(scheduleStatusText("ran on another machine while this one was off"), backupRanText(undefined));
  assert.equal(scheduleStatusText("delivered to Telegram"), "delivered to Telegram");
  assert.equal(scheduleStatusText(undefined), undefined);
  assert.doesNotMatch(backupRanText("X"), /error|fail|timed out/i); // never read as a failing schedule
});

console.log(`\n${n} tests passed`);
