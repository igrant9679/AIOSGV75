import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/restartRules.ts (rule 131). Run: node --experimental-strip-types scripts/test-restarts.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { downsFrom, cleanPower, causeOf, downText, explainGap, powerSummary, coversSince, powerCutSleep, BATTERY_FLOOR } = await import(pathToFileURL(path.join(here, "..", "lib", "restartRules.ts")).href);

const T = (s) => new Date(s).getTime();
const now = T("2026-12-09T12:00:00");

// Raider18's real log, 6 Dec: a restart from the Start menu
const startMenu = "C:\\Windows\\SystemApps\\Microsoft.Windows.StartMenuExperienceHost_cw5n1h2txyewy\\StartMenuExperienceHost.exe (MSI)";
const raider = [
  { t: T("2026-12-06T14:57:53"), id: 1074, p: "User32", a: [startMenu, "MSI", "Other (Unplanned)", "0x0", "restart", "", "MSI\\idris"] },
  { t: T("2026-12-06T14:58:05"), id: 6006, p: "EventLog" },
  { t: T("2026-12-06T14:58:28"), id: 13, p: "Kernel-General" },
  { t: T("2026-12-06T14:58:59"), id: 12, p: "Kernel-General" },
  { t: T("2026-12-06T14:59:18"), id: 6005, p: "EventLog" },
];
let d = downsFrom(raider, now);
assert.equal(d.length, 1);
assert.deepEqual(d[0], { kind: "restart", at: T("2026-12-06T14:57:53"), back: T("2026-12-06T14:58:59"), by: "StartMenuExperienceHost.exe", user: "idris" });
assert.equal(causeOf(d[0]), "idris from the Start menu");
assert.equal(downText(d[0], now), "restarted at 6 Dec 2:57 PM (idris from the Start menu)");
console.log("ok - a restart from the Start menu (Raider18's real log)");

// Windows Update restarts at night, with its reason
const wu = [
  { t: T("2026-12-09T03:01:00"), id: 1074, p: "User32", a: ["C:\\Windows\\servicing\\TrustedInstaller.exe (IDRIS-2)", "IDRIS-2", "Operating System: Upgrade (Planned)", "0x80020003", "restart", "", "NT AUTHORITY\\SYSTEM"] },
  { t: T("2026-12-09T03:02:00"), id: 13, p: "Kernel-General" },
  { t: T("2026-12-09T03:09:00"), id: 12, p: "Kernel-General" },
];
d = downsFrom(wu, now);
assert.equal(d[0].kind, "restart");
assert.equal(d[0].user, undefined, "SYSTEM is not a person");
assert.equal(causeOf(d[0]), "Windows Update");
assert.equal(downText(d[0], now), "restarted at 3:01 AM (Windows Update) and started again at 3:09 AM");
console.log("ok - Windows Update: named, its reason left out, the long wait said");

// a power cut: no clean stop before the start; Kernel-Power 41 with no stop code
const cut = [
  { t: T("2026-12-09T08:00:00"), id: 1, p: "Power-Troubleshooter" },
  { t: T("2026-12-09T10:10:00"), id: 12, p: "Kernel-General" },
  { t: T("2026-12-09T10:10:30"), id: 41, p: "Kernel-Power", a: ["0", "0", "0", "0", "0", "false", "0"] },
];
d = downsFrom(cut, now);
assert.equal(d.length, 2);
assert.equal(d[1].kind, "unexpected");
assert.equal(d[1].at, undefined);
assert.equal(d[1].button, undefined);
assert.match(downText(d[1], now), /stopped without shutting down \(a power cut/);
// the power button held
cut[2].a[6] = "133781234567890";
assert.equal(downsFrom(cut, now)[1].button, true);
assert.match(downText(downsFrom(cut, now)[1], now), /power button held/);
// a blue screen: WER's stop code wins
const bsod = [...cut.slice(0, 2), { t: T("2026-12-09T10:11:00"), id: 41, p: "Kernel-Power", a: ["159", "0", "0", "0", "0", "false", "0"] }, { t: T("2026-12-09T10:11:30"), id: 1001, p: "WER", a: ["0x0000009f (0x0000000000000003, 0xffff)"] }];
d = downsFrom(bsod, now);
assert.equal(d[1].kind, "crash");
assert.equal(d[1].code, "0x0000009f");
assert.equal(downText(d[1], now), "crashed (a blue screen, stop code 0x0000009f) and started again at 10:10 AM");
console.log("ok - a power cut, the power button held, a blue screen");

// sleep and wake; a start at the very beginning of the window says nothing
const sleep = [
  { t: T("2026-12-09T09:00:00"), id: 12, p: "Kernel-General" },
  { t: T("2026-12-09T09:58:00"), id: 42, p: "Kernel-Power" },
  { t: T("2026-12-09T10:13:00"), id: 1, p: "Power-Troubleshooter" },
];
d = downsFrom(sleep, now);
assert.deepEqual(d, [{ kind: "sleep", at: T("2026-12-09T09:58:00"), back: T("2026-12-09T10:13:00") }]);
assert.equal(downText(d[0], now), "was asleep from 9:58 AM to 10:13 AM");
console.log("ok - sleep and wake; the window's first start is not a down");

// a gap explained, or Windows kept running, or not known yet
const info = { readAt: T("2026-12-09T10:14:00"), bootAt: T("2026-12-09T09:00:00"), downs: d };
assert.equal(explainGap(info, T("2026-12-09T09:58:30"), T("2026-12-09T10:14:00"), now).text, "It was asleep from 9:58 AM to 10:13 AM.");
const running = { readAt: T("2026-12-09T11:00:00"), bootAt: T("2026-12-08T09:00:00"), downs: [] };
assert.equal(explainGap(running, T("2026-12-09T10:00:00"), T("2026-12-09T10:40:00"), now).kind, "running");
const stale = { readAt: T("2026-12-09T09:50:00"), bootAt: T("2026-12-08T09:00:00"), downs: [] };
assert.equal(explainGap(stale, T("2026-12-09T10:00:00"), T("2026-12-09T10:40:00"), now), undefined, "a read from before the silence proves nothing");
assert.equal(coversSince(stale, T("2026-12-09T10:00:00")), false);
const bootOnly = { readAt: T("2026-12-09T10:30:00"), bootAt: T("2026-12-09T10:20:00"), downs: [] };
assert.equal(explainGap(bootOnly, T("2026-12-09T10:00:00"), T("2026-12-09T10:31:00"), now).kind, "restart");
assert.equal(explainGap(undefined, 0, 1), undefined);
console.log("ok - a gap: explained, Windows kept running, or not known yet");

// cleaning another machine's heartbeat
const dirty = { readAt: now, bootAt: "x", downs: [{ kind: "restart", back: now, by: "a<script>.exe", user: "x\\y", code: "nope", at: now + 5 }, { kind: "explode", back: now }, { kind: "sleep" }, { kind: "crash", back: now, code: "0x9f", button: "yes" }] };
assert.deepEqual(cleanPower(dirty), { readAt: now, downs: [{ kind: "restart", back: now }, { kind: "crash", back: now, code: "0x9f" }] });
assert.equal(cleanPower(null), undefined);
assert.equal(cleanPower({ downs: [] }), undefined);
console.log("ok - another machine's record is cleaned field by field");

// Health's line
const week = { readAt: now, bootAt: T("2026-12-09T10:10:00"), downs: [...downsFrom(raider, now), ...downsFrom(cut, now)] };
const s = powerSummary(week, now);
assert.equal(s.level, "warn");
assert.match(s.text, /^Last: was switched off with the power button held/);
assert.match(s.text, /This week: 1 restart, 1 stop without shutting down, 1 sleep\./);
assert.match(s.text, /Running since 10:10 AM\./);
assert.equal(powerSummary({ readAt: now, downs: [] }, now).level, "ok");
console.log("ok - Health: the last one, the week's counts, warn on a stop without shutting down");

// 2026-12-17: SabineDell lost mains power at 19:14:24, slept at 19:14:52 ("System Idle", reason 7), the power came back
// that same second, and it slept on until 19:50:05. Legion7 the same evening: unplugged 19:14:25, asleep 19:14:45,
// plugged in 19:52:22, awake 19:52:32. An ordinary sleep (Application API) on 15 Dec is not a power cut.
{
  const n18 = T("2026-12-18T10:00:00");
  const kp = (s, id, a) => ({ t: T(s), id, p: "Kernel-Power", a });
  const pt = (s) => ({ t: T(s), id: 1, p: "Power-Troubleshooter", a: [] });
  const sabine = [
    kp("2026-12-15T17:31:23", 42, ["4", "4", "4", "0", "1"]), pt("2026-12-15T17:31:30"),
    kp("2026-12-17T07:32:07", 105, ["False", "92158", "92158"]), kp("2026-12-17T07:32:15", 42, ["4", "4", "7", "0", "2"]),
    kp("2026-12-17T09:10:12", 105, ["True", "88521", "92158"]), pt("2026-12-17T09:10:13"),
    kp("2026-12-17T19:14:24", 105, ["False", "92158", "92158"]), kp("2026-12-17T19:14:52", 42, ["4", "4", "7", "0", "3"]),
    kp("2026-12-17T19:14:52", 105, ["True", "92158", "92158"]), pt("2026-12-17T19:50:05"),
  ];
  const s = downsFrom(sabine, n18);
  assert.equal(s.length, 3);
  assert.equal(s[0].unpluggedS, undefined);
  assert.equal(s[0].why, "app");
  assert.equal(s[1].unpluggedS, 8);
  assert.equal(s[1].why, "idle");
  assert.equal(s[1].powerBack, undefined, "woke the moment the power came back: not 'slept on'");
  assert.equal(s[2].unpluggedS, 28);
  assert.equal(s[2].powerBack, T("2026-12-17T19:14:52"));
  assert.match(downText(s[2], n18), /^went to sleep 28 s after losing mains power at yesterday 7:14 PM \(a power cut or an unplug: its battery sleep timer had already run out\), and slept on 35 min after power came back, until yesterday 7:50 PM$/);
  assert.deepEqual(cleanPower({ readAt: n18, downs: s }).downs[2], s[2]);
  assert.equal(cleanPower({ readAt: n18, downs: [{ ...s[2], unpluggedS: 9999, why: "evil", powerBack: "x" }] }).downs[0].unpluggedS, undefined);

  const legion = [
    kp("2026-12-17T07:32:08", 105, ["False"]), kp("2026-12-17T07:32:26", 105, ["True"]),
    kp("2026-12-17T19:14:25", 105, ["False"]), kp("2026-12-17T19:14:45", 42, ["4", "4", "7", "0", "1"]),
    kp("2026-12-17T19:52:22", 105, ["True"]), pt("2026-12-17T19:52:32"),
  ];
  const l = downsFrom(legion, n18);
  assert.equal(l.length, 1);
  assert.equal(l[0].unpluggedS, 20);
  assert.equal(l[0].powerBack, undefined, "woke 10 s after power came back");

  // unplugged long before the sleep: not the power cut's doing
  const late = downsFrom([kp("2026-12-17T10:00:00", 105, ["False"]), kp("2026-12-17T10:20:00", 42, ["4", "4", "7"]), pt("2026-12-17T11:00:00")], n18);
  assert.equal(late[0].unpluggedS, undefined);

  const info = { readAt: n18, downs: s };
  const warn = powerCutSleep(info, { keptOnBattery: false }, n18);
  assert.equal(warn.level, "warn");
  assert.match(warn.text, /choose Always awake/);
  const kept = powerCutSleep(info, { keptOnBattery: true }, n18);
  assert.equal(kept.level, "info");
  assert.match(kept.text, new RegExp(`down to ${BATTERY_FLOOR}%`));
  assert.equal(powerCutSleep(info, { keptOnBattery: false }, T("2026-12-20T10:00:00")).level, "info", "older than two days: said, not warned");
  assert.equal(powerCutSleep(info, { keptOnBattery: false }, T("2026-12-26T10:00:00")), undefined, "older than a week: gone");
  console.log("ok - a sleep a power cut caused: seconds after losing mains power, and slept on after it came back");
}
