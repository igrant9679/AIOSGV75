import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/stopRules.ts and the words in lib/restartRules.ts (rule 298). Run: node --experimental-strip-types scripts/test-stops.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const load = (f) => import(pathToFileURL(path.join(here, "..", "lib", f)).href);
const { livesFrom, marksFrom, meantFrom, kindOf, stopsFrom } = await load("stopRules.ts");
const { cleanPower, stopText, serverSummary, explainGap, serverTaskSay } = await load("restartRules.ts");

const T = (s) => new Date(s).getTime();
const now = T("2026-12-30T20:30:00");
const none = { events: "", log: "", updateLog: "", watchdogLog: "", downs: [], dumps: [], reports: [] };
const run = (pid, start, alive, extra = "") =>
  `${start} [pid ${pid}] started - node v24.22.3, rss 103MB, heap 22MB/36MB\n${start} [pid ${pid}] priority raised to normal\n${alive.map((a) => `${a} [pid ${pid}] alive 10m - rss 495MB, heap 1MB/2MB, computer: memory 91%`).join("\n")}\n${extra ? `${extra}\n` : ""}`;

// a stop like WINAI5's: 13 minutes after an update, back four minutes later
const events = run(100, "2026-12-30 18:29:57", ["2026-12-30 19:29:57"]) + run(200, "2026-12-30 19:33:21", ["2026-12-30 19:43:21"]) + run(300, "2026-12-30 19:50:57", ["2026-12-30 20:00:57"]);
const log = (code) =>
  [
    "===== Wed 12/30/2026 18:29:56.90 server.cmd: starting =====",
    "✓ Ready in 134ms",
    "===== Wed 12/30/2026 19:33:17.32 server.cmd: server ended, exit code -1 =====",
    "===== Wed 12/30/2026 19:33:20.69 server.cmd: starting =====",
    ...(code === undefined ? [] : [`===== Wed 12/30/2026 19:46:40.10 server.cmd: server ended, exit code ${code} =====`]),
    "===== Wed 12/30/2026 19:50:56.71 server.cmd: starting =====",
  ].join("\r\n");
const updateLog = "=== 2026-12-30 19:33:15 Restarting\n";
const f = (code, more = {}) => ({ ...none, events, log: log(code), updateLog, ...more });

{
  const s = stopsFrom(f(1), now);
  assert.equal(s.length, 1, "the update's restart is not a stop");
  assert.deepEqual(s[0], { kind: "ended", last: T("2026-12-30T19:43:21"), back: T("2026-12-30T19:50:57"), at: T("2026-12-30T19:46:40"), code: "1", memPct: 91, rssMb: 495 });
  assert.equal(stopText(s[0], now), "stopped at 7:46 PM and was back at 7:50 PM: something outside ended it (another program, Task Manager or stop.cmd). The computer's memory was 91% full shortly before");
  const later = (h) => stopText(s[0], now + h * 3_600_000).split(":").slice(0, 3).join(":");
  assert.equal(later(24), "stopped yesterday at 7:46 PM and was back at 7:50 PM", "not “at yesterday 7:46 PM”");
  assert.equal(later(72), "stopped on 30 Dec at 7:46 PM and was back at 7:50 PM");
  assert.match(stopText({ ...s[0], back: s[0].back + 86_400_000 }, now + 72 * 3_600_000), /^stopped on 30 Dec at 7:46 PM and was back on 31 Dec at 7:50 PM:/, "another day is said");
  console.log("ok - a server ended from outside: when, how long, by what, and how full the memory was; the update isn't listed");
}
{
  const crash = stopsFrom(f(-1073740791), now)[0];
  assert.equal(crash.kind, "crash");
  assert.equal(crash.code, "0xc0000409");
  assert.match(stopText(crash, now), /it crashed \(code 0xc0000409\)/);
  assert.equal(stopsFrom(f(134), now)[0].kind, "memory");
  assert.equal(stopsFrom(f(-1073741510), now)[0].kind, "closed", "Ctrl+C or a closed window");
  assert.equal(stopsFrom(f(-1), now)[0].kind, "ended", "ended the way stop.cmd does, and gone for minutes");
  assert.equal(stopsFrom(f(undefined), now)[0].kind, "unknown");
  assert.equal(stopsFrom(f(undefined), now)[0].at, undefined);
  assert.match(stopText(stopsFrom(f(undefined), now)[0], now), /^stopped some time after 7:43 PM and was back at 7:50 PM: why wasn't recorded/);
  assert.equal(stopsFrom(f(134, { reports: [{ at: T("2026-12-30T19:46:38"), why: "Allocation failed - JavaScript heap out of memory" }] }), now)[0].kind, "memory");
  assert.equal(stopsFrom(f(1, { dumps: [T("2026-12-30T19:46:39")] }), now)[0].kind, "crash", "a crash file written at that moment wins over the number");
  assert.equal(stopsFrom(f(1, { dumps: [T("2026-12-30T12:00:00")] }), now)[0].kind, "ended", "an old crash file says nothing about this stop");
  assert.equal(kindOf({ code: 3, exit: 3 }), "left");
  // Git Bash's own numbers (rule 309): a time limit in a coding session, by a program number that had been given out again
  const bash = stopsFrom(f(143), now)[0];
  assert.equal(bash.kind, "ended");
  assert.equal(stopText(bash, now), "stopped at 7:46 PM and was back at 7:50 PM: a time limit or a “kill” in a coding session's Git Bash took it along (code 143). The computer's memory was 91% full shortly before");
  assert.match(serverSummary({ readAt: now, downs: [], stops: [bash] }, now).fix, /install-watchdog\.cmd/);
  assert.equal(kindOf({ code: 143, exit: 143 }), "left", "it said goodbye itself: nobody ended it");
  // rule 315: started without a window, nobody pressed that Ctrl+C
  const passed = stopsFrom(f(130), now)[0];
  assert.equal(passed.kind, "closed");
  assert.equal(passed.hidden, "key");
  assert.match(stopText(passed, now), /another program's Ctrl\+C reached it/);
  assert.match(serverSummary({ readAt: now, downs: [], stops: [passed] }, now).fix, /Ollama stops its own server this way/);
  assert.match(stopText(stopsFrom(f(-1073741510), now)[0], now), /another program's Ctrl\+C/);
  const signalled = (sig, code) => stopsFrom({ ...f(code), events: events.replace(/(\n)(2026-12-30 19:50:57 \[pid 300\] started)/, `$12026-12-30 19:46:40 [pid 200] received ${sig} after 13m\n2026-12-30 19:46:40 [pid 200] exit - code ${code} after 13m, rss 495MB\n$2`) }, now)[0];
  const out = signalled("SIGHUP", 128);
  assert.deepEqual([out.kind, out.hidden, out.code], ["closed", "window", "128"]);
  assert.match(stopText(out, now), /Windows closed the hidden window it runs in/);
  assert.match(serverSummary({ readAt: now, downs: [], stops: [out] }, now).fix, /signed out of Windows/);
  // a Ctrl+Break ends it with 128 too, and is no sign-out
  const brk = signalled("SIGBREAK", 128);
  assert.deepEqual([brk.kind, brk.hidden], ["closed", "key"]);
  assert.match(stopText(brk, now), /another program's Ctrl\+C reached it/);
  const seen = stopsFrom({ ...f(130), log: log(130).replace(/19:33:20\.69/, "18:02:20.69") }, now)[0];
  assert.equal(seen.hidden, undefined, "no line of server.cmd for that start: somebody had it in a window");
  assert.match(stopText(seen, now), /its window was closed, or Ctrl\+C was pressed in it/);
  assert.deepEqual(cleanPower({ readAt: now, downs: [], stops: [passed, out, { ...passed, hidden: "yes" }] }).stops.map((s) => s.hidden), ["key", "window", undefined], "it travels, and only as one of the two");
  assert.equal(stopsFrom(f(128), now)[0].kind, "left");
  assert.equal(kindOf({ code: 128, exit: 128, signal: "SIGHUP" }), "closed", "its window was closed: the app writes that down itself");
  console.log("ok - the exit code, a crash file and a crash report each say what it was");
}
{
  assert.equal(stopsFrom(f(1, { downs: [{ kind: "restart", back: T("2026-12-30T19:50:30") }] }), now).length, 0, "Windows restarted: rule 131 tells it");
  assert.equal(stopsFrom(f(1, { bootAt: T("2026-12-30T19:49:00") }), now).length, 0);
  assert.equal(stopsFrom(f(1, { downs: [{ kind: "sleep", back: T("2026-12-30T19:50:30") }] }), now).length, 1, "sleep doesn't end a server");
  assert.equal(stopsFrom(f(-1, { watchdogLog: "2026-12-30 19:46:39 [PC] restart requested by the app - stopped the server (pid 200)\n" }), now).length, 0);
  assert.equal(stopsFrom({ ...f(1), updateLog: "" }, now).length, 1, "stopped and started by hand within a minute (update.cmd) isn't listed either");
  assert.equal(meantFrom(updateLog, "").length, 1);
  assert.equal(stopsFrom(f(1), T("2027-01-20T12:00:00")).length, 0, "two weeks back, no further");
  assert.deepEqual(stopsFrom(none, now), []);
  console.log("ok - Windows' own restarts, updates and stops that were meant are left out");
}
{
  // a second server started by mistake gives up at once: the first one never stopped
  const two = run(100, "2026-12-30 10:00:00", ["2026-12-30 10:10:00", "2026-12-30 10:20:00", "2026-12-30 10:30:00"]) + "2026-12-30 10:15:00 [pid 101] started - node v24\n2026-12-30 10:15:01 [pid 101] exit - code 1 after 1s, rss 90MB, heap 1MB/2MB\n";
  assert.equal(stopsFrom({ ...none, events: two }, now).length, 0);
  assert.equal(livesFrom(two).length, 2);
  // other languages write the date and the hundredths their own way
  assert.deepEqual(marksFrom("===== 30.12.2026  9:46:40,10 server.cmd: server ended, exit code -1 ====="), [{ start: false, sec: 9 * 3600 + 46 * 60 + 40, code: -1 }]);
  // over midnight
  const night = run(1, "2026-12-29 23:00:00", ["2026-12-29 23:50:00"]) + run(2, "2026-12-30 00:03:00", []);
  const nl = "===== Tue 12/29/2026 23:59:00.00 server.cmd: server ended, exit code 1 =====\n===== Wed 12/30/2026  0:02:59.00 server.cmd: starting =====";
  assert.equal(stopsFrom({ ...none, events: night, log: nl }, now)[0].at, T("2026-12-29T23:59:00"));
  console.log("ok - a second server, another language's clock, and midnight");
}
{
  const info = { readAt: now, bootAt: T("2026-12-23T08:00:00"), downs: [], stops: stopsFrom(f(1), now) };
  assert.deepEqual(cleanPower(info).stops, info.stops, "it travels in the heartbeat");
  assert.deepEqual(cleanPower({ ...info, stops: [{ kind: "evil", last: 1, back: 2 }, { kind: "crash", last: now, back: now, code: "<b>", memPct: 900 }] }).stops, [{ kind: "crash", last: now, back: now }], "nothing in it is trusted");
  assert.equal(cleanPower({ readAt: now, downs: [] }).stops, undefined, "an older version says nothing, not \"never\"");
  const gap = explainGap(info, T("2026-12-30T19:46:30"), T("2026-12-30T19:51:30"), now);
  assert.equal(gap.kind, "stopped");
  assert.equal(gap.text, "Daedalus itself stopped at 7:46 PM and was back at 7:50 PM: something outside ended it (another program, Task Manager or stop.cmd). The computer's memory was 91% full shortly before. Windows kept running.");
  assert.equal(explainGap({ ...info, stops: [] }, T("2026-12-30T19:46:30"), T("2026-12-30T19:51:30"), now).kind, "running");
  console.log("ok - a machine that was quiet says that Daedalus stopped, not only that Windows ran on");
}
{
  assert.equal(serverSummary(undefined, now), undefined);
  assert.equal(serverSummary({ readAt: now, downs: [] }, now), undefined);
  assert.equal(serverSummary({ readAt: now, downs: [], stops: [] }, now).level, "ok");
  const one = stopsFrom(f(1), now)[0];
  const s = serverSummary({ readAt: now, downs: [], stops: [one] }, now);
  assert.equal(s.level, "warn");
  assert.match(s.text, /^It stopped at 7:46 PM/);
  assert.match(s.fix, /antivirus/);
  assert.equal(serverSummary({ readAt: now, downs: [], stops: [one] }, now + 2 * 86_400_000).level, "ok", "two days later it is only told");
  const more = [3, 2, 1].map((h) => ({ kind: "crash", last: now - h * 3_600_000, at: now - h * 3_600_000, back: now - h * 3_600_000 + 9_000 }));
  const m = serverSummary({ readAt: now, downs: [], stops: more }, now);
  assert.equal(m.level, "fail", "three times in a day is worth a message");
  assert.match(m.text, /was back 9 seconds later/);
  assert.match(m.text, /3 times in the last 24 hours/);
  console.log("ok - Health: nothing, once, and again and again");
  assert.equal(serverTaskSay("Running", "Daedalus"), " Daedalus runs in a task of its own.");
  assert.match(serverTaskSay("Ready", "Daedalus"), /without its own task this time; the next start/);
  assert.match(serverTaskSay("Disabled", "Daedalus"), /switched off in Task Scheduler/);
  assert.match(serverTaskSay("", "Daedalus"), /gets a task of its own at its next start/);
  assert.equal(serverTaskSay(undefined, "Daedalus"), serverTaskSay("", "Daedalus"));
  console.log("ok - Health says whether the server runs in its own task");
}
