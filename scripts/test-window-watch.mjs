import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/windowWatchRules.ts: the window recorder's report, cleaned and put into plain words (rule 89).
// Run: node --experimental-strip-types scripts/test-window-watch.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { cleanReport, cleanSeconds, verdict, watchPhase, WATCH_DEFAULT } = await import(pathToFileURL(path.join(here, "..", "lib", "windowWatchRules.ts")).href);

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
