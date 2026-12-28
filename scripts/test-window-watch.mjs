import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/windowWatchRules.ts: the window recorder's report, cleaned and put into plain words (rule 89).
// Run: node --experimental-strip-types scripts/test-window-watch.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { boxLine, cleanLook, cleanReport, cleanSeconds, knownBox, lookSay, placeWords, storedWatch, verdict, watchPhase, WATCH_DEFAULT } = await import(pathToFileURL(path.join(here, "..", "lib", "windowWatchRules.ts")).href);

// how long: a whole number of seconds, half a minute to fifteen minutes
assert.equal(cleanSeconds(180), 180);
assert.equal(cleanSeconds("300"), 300);
assert.equal(cleanSeconds(5), 30);
assert.equal(cleanSeconds(86400), 900);
assert.equal(cleanSeconds(undefined), WATCH_DEFAULT);
assert.equal(cleanSeconds("for ever"), WATCH_DEFAULT);
assert.equal(cleanSeconds(-1), WATCH_DEFAULT);
console.log("ok - the length of a recording");

// what the script writes on a machine where Ollama's helpers open windows (the 6 Dec finding)
const raw = {
  host: "MSI",
  began: "2026-12-06T00:14:30-05:00",
  seconds: 180,
  windows: 9,
  programs: 140,
  terminals: 6,
  boxes: 0,
  noted: [
    { at: "00:14:35", kind: "terminal", title: "Terminal", size: "1186x618", owner: "WindowsTerminal.exe", started: [{ chain: "llama-server.exe <- ollama.exe", cmd: "llama-server.exe --list-devices" }, { chain: "conhost.exe <- llama-server.exe", cmd: "" }] },
    { at: "00:15:35", kind: "terminal", title: "Terminal", size: "1186x618", owner: "WindowsTerminal.exe", started: [{ chain: "llama-server.exe <- ollama.exe", cmd: "llama-server.exe --port 51234" }] },
  ],
  others: [{ name: "Grammarly.Desktop.exe", count: 3 }],
  blamed: [
    { chain: "backgroundTaskHost.exe <- svchost.exe <- services.exe", count: 7 },
    { chain: "llama-server.exe <- ollama.exe", count: 6 },
  ],
  waiting: [],
};
const r = cleanReport(raw);
assert.equal(r.seconds, 180);
assert.equal(r.noted.length, 2);
assert.equal(r.noted[0].started[0].chain, "llama-server.exe <- ollama.exe");
assert.equal(r.host, undefined, "the script's own idea of the machine's name is not kept: the machine that ran it is known");
const v = verdict(r);
assert.equal(v.level, "found");
assert.equal(v.headline, "2 terminal windows in 3 minutes.");
assert.deepEqual(v.causes, ["llama-server.exe, started by ollama.exe (6 windows)"], "programs that start with every console program are never the cause");
assert.equal(v.lead, undefined, "one program named: nothing to explain");
const two = verdict(cleanReport({ ...raw, blamed: [...raw.blamed, { chain: "git.exe <- bash.exe", count: 1 }] }));
assert.equal(two.causes.length, 2);
assert.match(two.lead, /^Programs that started at those moments/, "several programs: say the list is not a list of culprits");
console.log("ok - terminal windows are blamed on what started then, not on the terminal");

// nothing to see
const quiet = cleanReport({ seconds: 240, windows: 2, programs: 199, terminals: 0, boxes: 0, noted: [], others: [{ name: "Grammarly.Desktop.exe", count: 2 }], blamed: [], waiting: [] });
assert.deepEqual(verdict(quiet), { level: "quiet", headline: "No terminal window or message box opened in 4 minutes (2 ordinary app windows did, which is normal).", causes: [] });
assert.equal(verdict(cleanReport({ seconds: 60, windows: 0 })).headline, "No terminal window or message box opened in 60 seconds.");
console.log("ok - a quiet machine is said to be quiet");

// a message box and a launcher stuck behind one
const box = cleanReport({
  seconds: 180,
  windows: 1,
  programs: 20,
  terminals: 0,
  boxes: 1,
  noted: [{ at: "00:38:40", kind: "box", title: "ollama", size: "569x140", owner: "cmd.exe", started: [{ chain: "cmd.exe <- node.exe", cmd: 'cmd.exe /d /s /c "start "" /b "ollama" "serve""' }] }],
  waiting: [{ since: "00:38:39", chain: "cmd.exe <- node.exe <- cmd.exe", cmd: 'cmd.exe /d /s /c "start "" /b "ollama" "serve""' }],
});
const vb = verdict(box);
assert.equal(vb.level, "found");
assert.equal(vb.headline, "1 message box, 1 stuck launcher in 3 minutes.");
assert.equal(vb.causes[0], 'A message box titled "ollama" from cmd.exe, at 00:38:40');
assert.match(vb.causes[1], /^A launcher has been waiting behind a message box since 00:38:39, started by node\.exe: cmd\.exe/);
// a hidden box shows as a stuck launcher only
assert.equal(verdict(cleanReport({ seconds: 180, windows: 0, waiting: [{ since: "01:06:00", chain: "cmd.exe <- node.exe", cmd: "cmd.exe /d /s /c start" }] })).level, "found");
console.log("ok - message boxes and stuck launchers");

// nothing in a report is trusted: it may come from another machine
assert.equal(cleanReport(null), null);
assert.equal(cleanReport("windows"), null);
assert.equal(cleanReport([]), null);
assert.equal(cleanReport({ hello: 1 }), null);
const odd = cleanReport({
  seconds: 99999,
  windows: "12",
  programs: -5,
  terminals: {},
  boxes: null,
  noted: [
    { at: "<script>", kind: "nonsense", title: "x".repeat(500), size: "1x1; rm", owner: 7, started: "no" },
    "not an object",
    ...Array.from({ length: 100 }, () => ({ at: "01:02:03", kind: "terminal", title: "t\u0000\u001b[31m", size: "10x10", owner: "a.exe", started: Array.from({ length: 30 }, () => ({ chain: "a.exe <- b.exe", cmd: "c".repeat(900) })) })),
  ],
  others: [{ name: "", count: 4 }, { name: "ok.exe", count: "3" }, { name: "zero.exe", count: 0 }],
  blamed: [{ chain: "", count: 2 }, { chain: "a.exe", count: 1e12 }],
  waiting: { since: "x" },
});
assert.equal(odd.seconds, 900);
assert.equal(odd.windows, 12);
assert.equal(odd.programs, 0);
assert.equal(odd.terminals, 0);
assert.equal(odd.noted.length, 60, "at most sixty windows are kept");
assert.deepEqual(odd.noted[0], { at: "", kind: "terminal", title: "x".repeat(80), size: "", owner: "", started: [] });
assert.equal(odd.noted[1].title, "t [31m", "control characters are taken out");
assert.equal(odd.noted[1].started.length, 8);
assert.equal(odd.noted[1].started[0].cmd.length, 120);
assert.deepEqual(odd.others, [{ name: "ok.exe", count: 3 }]);
assert.deepEqual(odd.blamed, [{ chain: "a.exe", count: 100000 }]);
assert.deepEqual(odd.waiting, []);
console.log("ok - a report is checked field by field");

// rule 252: a box on screen is named, whoever's it is
const toaster = { at: "14:48:58", owner: "NortonUI.exe", about: "Norton 360, Gen Digital Inc.", class: "GeniumToaster", title: null, size: "448x310", place: "lower right", chain: "NortonUI.exe", times: 1, longest: 25, here: true, still: true, own: false };
const base = { seconds: 240, windows: 6, programs: 197, terminals: 0, boxes: 0, noted: [], others: [{ name: "msedge.exe", count: 6 }], blamed: [], waiting: [] };
assert.deepEqual(cleanReport(base).popups, [], "a machine on an older version says nothing about boxes, and its report still reads");
assert.equal(verdict(cleanReport(base)).boxes, undefined);
// a recording kept since an older version is read as it was written then
const kept = storedWatch({ startedAt: 1, seconds: 240, finishedAt: 2, report: base });
assert.equal(verdict(kept.report).headline, verdict(cleanReport(base)).headline);
assert.deepEqual(storedWatch({ startedAt: 1, report: { ...base, popups: [toaster] } }).report.popups, [toaster], "what is there stays as it is");
assert.deepEqual([storedWatch(null), storedWatch([]), storedWatch({ startedAt: 5 })], [{}, {}, { startedAt: 5 }]);
const there = verdict(cleanReport({ ...base, popups: [toaster] }));
assert.equal(there.level, "found");
assert.equal(there.headline, "Nothing new came up in 4 minutes, but 1 box was on screen already.");
assert.equal(there.boxes[0].text, "NortonUI.exe (Norton 360, Gen Digital Inc.): a box with no title, 448x310, lower right corner: there the whole time.");
assert.match(there.boxes[0].note, /^Norton's own notification window/);
const again = verdict(cleanReport({ ...base, popups: [{ ...toaster, here: false, still: false, times: 3, longest: 12, at: "14:43:50" }, { ...toaster, owner: "other.exe", about: "", class: "X", title: "Tips", here: true, still: false, place: "upper middle other" }] }));
assert.equal(again.headline, "A box came up 3 times in 4 minutes, and 1 was there already.");
assert.equal(again.boxes[0].text, "NortonUI.exe (Norton 360, Gen Digital Inc.): a box with no title, 448x310, lower right corner: 3 times, first at 14:43:50, up to 12 seconds.");
assert.equal(again.boxes[1].text, 'other.exe: a box titled "Tips", 448x310, top of the screen, on another screen: there when the recording began, for 25 seconds.');
assert.equal(again.boxes[1].note, "", "nothing is said about a program nobody has looked into");
assert.equal(verdict(cleanReport({ ...base, popups: [{ ...toaster, here: false, times: 1 }] })).headline, "A box came up once in 4 minutes.");
// the app in front opens menus all the time: normal, but still named, last, because an empty one may be what was asked about
const menu = { ...toaster, owner: "msedge.exe", about: "Microsoft Edge, Microsoft Corporation", class: "Chrome_WidgetWin_1", here: false, still: false, times: 4, longest: 1, own: true, place: "upper left" };
const mine = verdict(cleanReport({ ...base, popups: [menu] }));
assert.equal(mine.level, "quiet");
assert.equal(mine.headline, "No terminal window or message box opened in 4 minutes (6 ordinary app windows did, and the app in front showed 4 boxes of its own, which is normal).");
assert.match(mine.boxes[0].text, /^msedge\.exe .*upper left corner: 4 times, first at 14:48:58, up to 1 second\. It belongs to the app that was in front/);
assert.equal(verdict(cleanReport({ ...base, popups: [menu, toaster] })).boxes[0].text.startsWith("NortonUI.exe"), true, "the app in front comes last");
const named = verdict(cleanReport({ ...base, popups: [{ ...toaster, owner: "notes.exe", title: "Notes", times: 9 }, toaster] }));
assert.equal(named.boxes[0].text.startsWith("NortonUI.exe"), true, "a box with no title comes before one that says what it is");
// Start and search open because someone pressed something
assert.equal(verdict(cleanReport({ ...base, others: [], popups: [{ ...toaster, owner: "StartMenuExperienceHost.exe", here: false }] })).headline, "No terminal window or message box opened in 4 minutes.");
assert.match(verdict(cleanReport({ ...raw, popups: [{ ...toaster, here: false, times: 2 }] })).headline, /^2 terminal windows, a box came up 2 times in 3 minutes\.$/);
console.log("ok - boxes in a recording");

const look = cleanLook({ look: true, at: "14:48:44", boxes: [{ ...menu, kind: "popup" }, { ...toaster, kind: "popup" }, { ...toaster, kind: "box", owner: "cmd.exe", about: "", class: "#32770", title: "ollama", place: "" }], windows: [{ name: "claude.exe", count: 1 }] });
const say = lookSay(look);
assert.equal(say.headline, "3 boxes on screen at 14:48:44, besides 1 ordinary window.");
assert.equal(say.lines[0].text, "NortonUI.exe (Norton 360, Gen Digital Inc.): a box with no title, 448x310, lower right corner.");
assert.equal(say.windows, "Ordinary windows: 1 × claude.exe");
assert.equal(say.lines[1].text, 'cmd.exe: a message box titled "ollama", 448x310.');
assert.match(say.lines[2].text, /It belongs to the app in front, so it may just be its menu or panel\.$/);
assert.equal(lookSay(cleanLook({ at: "10:00:00", boxes: [], windows: [] })).headline, "No box is on screen at 10:00:00. If it comes and goes, record instead.");
assert.equal(lookSay(cleanLook({ boxes: [], windows: [{ name: "a.exe", count: 2 }] })).headline, "No box is on screen, only 2 ordinary windows. If it comes and goes, record instead.");
assert.equal(lookSay(cleanLook({ boxes: [], windows: [] })).windows, "");
assert.equal(cleanLook(null), null);
assert.equal(cleanLook({ windows: 3, seconds: 5 }), null, "a recording is not a look");
const strange = cleanLook({ at: "<b>", boxes: [{ owner: "a.exe", kind: "x", title: "t\u0007" + "y".repeat(300), size: "9x9;", place: "nowhere", about: 4, own: "yes", times: -2 }, { title: "no program" }, 7], windows: "no" });
assert.equal(strange, null, "the list of ordinary windows is missing: not an answer");
const odd2 = cleanLook({ at: "<b>", boxes: [{ owner: "a.exe", kind: "x", title: "t\u0007" + "y".repeat(300), size: "9x9;", place: "nowhere", about: 4, own: "yes", times: -2 }, { title: "no program" }, 7], windows: [] });
assert.equal(odd2.boxes.length, 1);
assert.deepEqual([odd2.at, odd2.boxes[0].kind, odd2.boxes[0].title.length, odd2.boxes[0].size, odd2.boxes[0].place, odd2.boxes[0].about, odd2.boxes[0].own, odd2.boxes[0].times], ["", "popup", 80, "", "", "", false, 1]);
assert.equal(placeWords({ place: "middle middle", other: false }), "middle of the screen");
assert.equal(placeWords({ place: "", other: true }), "");
assert.equal(knownBox({ owner: "NortonUI.exe", cls: "SomethingElse" }), "", "only the window that was seen is explained");
assert.equal(boxLine({ ...odd2.boxes[0], title: "" }), "a.exe: a box with no title");
console.log("ok - what is on screen now");

// the script: what it calls a box, and that it never reads what is in a window
const { readFileSync } = await import("node:fs");
const ps = readFileSync(path.join(here, "window-watch.ps1"), "utf8");
for (const banned of [/PrintWindow/i, /CopyFromScreen/i, /BitBlt/i, /WM_GETTEXT/i, /UIAutomation/i]) assert.doesNotMatch(ps, banned, `the recorder must not read a window's contents: ${banned}`);
assert.match(ps, /\[switch\]\$Look/);
console.log("ok - the script looks at names, sizes and places only");

// is a recording still running?
const T = 1_000_000_000;
assert.equal(watchPhase({}, T), "idle");
assert.equal(watchPhase({ startedAt: T, seconds: 180 }, T + 100_000), "running");
assert.equal(watchPhase({ startedAt: T, seconds: 180 }, T + 239_000), "running", "the script needs a moment after its time to write the result");
assert.equal(watchPhase({ startedAt: T, seconds: 180 }, T + 241_000), "lost", "a restart ended it: never 'running' for ever");
assert.equal(watchPhase({ startedAt: T, seconds: 180, finishedAt: T + 181_000, report: quiet }, T + 500_000), "done");
assert.equal(watchPhase({ startedAt: T, seconds: 180, finishedAt: T + 2_000, error: "blocked" }, T + 3_000), "failed");
console.log("ok - running, done, failed, or lost to a restart");
console.log("all passed");
