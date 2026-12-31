import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/daemonRules.ts: how a companion daemon is started on Windows so its helper programs open no
// windows, which running one is restarted, and when (rule 89).
// Run: node --experimental-strip-types scripts/test-daemons.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { endIfStuck, launchLine, looksOldLaunch, quietEnough, STARTER } = await import(pathToFileURL(path.join(here, "..", "lib", "daemonRules.ts")).href);

// the command line: start's empty title, every word quoted, one outer pair for /s
const OLLAMA = "C:\\Users\\x\\AppData\\Local\\Programs\\Ollama\\ollama.exe";
assert.equal(launchLine(OLLAMA, ["serve"]), '"start "" /b "C:\\Users\\x\\AppData\\Local\\Programs\\Ollama\\ollama.exe" "serve""');
// never a bare name: `start` would search for it and put "Windows cannot find 'ollama'" on screen when it isn't there
assert.equal(launchLine("ollama", ["serve"]), null);
assert.equal(launchLine("ollama.exe", ["serve"]), null);
assert.equal(launchLine("powershell.exe", ["-File", "C:\\x\\y.ps1"]), null);
assert.equal(launchLine("bin\\ollama.exe", ["serve"]), null, "a relative path is a search too");
assert.equal(launchLine("C:\\Users\\Some One\\AppData\\Local\\hermes\\bin\\hermes.exe", ["dashboard", "--skip-build", "--no-open"]), '"start "" /b "C:\\Users\\Some One\\AppData\\Local\\hermes\\bin\\hermes.exe" "dashboard" "--skip-build" "--no-open""');
// anything cmd.exe would read as its own is not escaped: that launch goes the old way
for (const bad of ['C:\\a"b\\x.exe', "C:\\100%\\x.exe", "C:\\a&b\\x.exe", "C:\\a^b\\x.exe", "x.exe|y", "x.exe>y", "x<y.exe", "x!y.exe", "x\ny.exe"]) assert.equal(launchLine(bad, ["serve"]), null, bad);
assert.equal(launchLine(OLLAMA, ["serve", "a&b"]), null, "an odd argument too");
assert.equal(launchLine(OLLAMA, ["serve", ""]), null, "an empty word");
assert.equal(launchLine("", ["serve"]), null);
// a batch file would leave a second cmd.exe behind it
assert.equal(launchLine("C:\\tools\\hermes.cmd", ["dashboard"]), null);
assert.equal(launchLine("C:\\tools\\hermes.BAT", ["dashboard"]), null);
// the update script goes the same way (lib/selfUpdate.ts): a name with a space stays one word
assert.equal(
  launchLine("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", ["-NoProfile", "-File", "C:\\Users\\x\\Documents\\mission-control\\scripts\\self-update.ps1", "-JobId", "j-1a2b", "-By", "Mission Control"]),
  '"start "" /b "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" "-NoProfile" "-File" "C:\\Users\\x\\Documents\\mission-control\\scripts\\self-update.ps1" "-JobId" "j-1a2b" "-By" "Mission Control""',
);
assert.equal(launchLine("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", ["-File", "C:\\R&D\\mission-control\\scripts\\self-update.ps1"]), null, "a folder cmd.exe would misread: the old launch is used");
console.log("ok - the launch line, and what it refuses to write");

// which running daemon is one an older version started
const L = (x) => ({ pid: 100, name: "ollama.exe", created: "2026-12-03T08:58:59", parent: "", ...x });
assert.equal(looksOldLaunch(L(), "ollama"), true, "parent gone");
assert.equal(looksOldLaunch(L({ parent: "node.exe" }), "ollama"), true, "the old server is still its parent");
assert.equal(looksOldLaunch(L({ parent: "Node.EXE" }), "C:\\Users\\x\\AppData\\Local\\Programs\\Ollama\\ollama.exe"), true, "a full path and any case");
assert.equal(looksOldLaunch(L({ parent: "ollama app.exe" }), "ollama"), false, "Ollama's own app started it");
assert.equal(looksOldLaunch(L({ parent: "powershell.exe" }), "ollama"), false, "started from a terminal");
assert.equal(looksOldLaunch(L({ parent: "cmd.exe" }), "ollama"), false);
assert.equal(looksOldLaunch(L({ name: "python.exe" }), "ollama"), false, "something else holds the port");
assert.equal(looksOldLaunch(L({ name: "hermes.exe" }), "C:/x/hermes.exe"), true, "forward slashes");
console.log("ok - only a daemon this app started the old way is restarted");

// when: nothing but embedding models, or the same models untouched for ten minutes
const M = (name, expires = "2026-12-06T00:23:34-05:00") => ({ name, expires });
const T = 1_000_000;
assert.deepEqual(quietEnough([], null, T), { ok: true, seen: null });
assert.equal(quietEnough([M("nomic-embed-text:latest")], null, T).ok, true, "an embedding model reloads in a moment");
assert.equal(quietEnough(null, null, T).ok, false, "no answer is never a yes");
assert.equal(quietEnough(null, { sig: "x", at: 1 }, T).seen, null, "and what was seen is forgotten");
const first = quietEnough([M("gpt-oss:20b"), M("nomic-embed-text:latest")], null, T);
assert.equal(first.ok, false, "a chat model is loaded: someone may be using it");
assert.equal(first.seen.at, T);
assert.equal(quietEnough([M("gpt-oss:20b")], first.seen, T + 9 * 60_000).ok, false, "nine minutes untouched is not ten");
assert.equal(quietEnough([M("gpt-oss:20b")], first.seen, T + 10 * 60_000).ok, true, "ten minutes untouched");
const used = quietEnough([M("gpt-oss:20b", "2026-12-06T00:31:00-05:00")], first.seen, T + 9 * 60_000);
assert.equal(used.ok, false);
assert.equal(used.seen.at, T + 9 * 60_000, "used meanwhile: the ten minutes start again");
assert.equal(quietEnough([M("gpt-oss:20b"), M("qwen3:8b")], first.seen, T + 20 * 60_000).ok, false, "another model was loaded meanwhile");
assert.equal(quietEnough([M("qwen3:8b"), M("gpt-oss:20b")], quietEnough([M("gpt-oss:20b"), M("qwen3:8b")], null, T).seen, T + 10 * 60_000).ok, true, "order doesn't matter");
// a model kept loaded for good has an unload time that never moves: it still counts after ten minutes
assert.equal(quietEnough([M("gpt-oss:20b", "0001-01-01T00:00:00Z")], { sig: "gpt-oss:20b@0001-01-01T00:00:00Z", at: T }, T + 11 * 60_000).ok, true);
console.log("ok - restarted only when nobody is using it");
// a launcher still there after its time is ended; one that finished, or a program that started, is left alone
{
  const stuck = { exitCode: null, killed: 0, kill() { this.killed++; return true; } };
  const done = { exitCode: 0, killed: 0, kill() { this.killed++; return true; } };
  const late = { exitCode: null, killed: 0, kill() { this.killed++; return true; } };
  endIfStuck(stuck, 30);
  endIfStuck(done, 30);
  endIfStuck(late, 30);
  setTimeout(() => (late.exitCode = 0), 10);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(stuck.killed, 1, "waiting behind a box: ended");
  assert.equal(done.killed, 0, "finished at once: nothing to end");
  assert.equal(late.killed, 0, "finished within its time");
}
console.log("ok - a launcher stuck behind a message box is ended");

// rule 315: a daemon sits in a console of its own, not in the server's. Measured, on Windows: a "server" in a console without a
// window starts a "daemon" the way lib/daemons.ts does, and the daemon sends a Break to everyone in its console (Ollama's update does).
if (process.platform === "win32") {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const { spawn, spawnSync } = await import("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc daemon & console-"));
  const at = (n) => path.join(dir, n);
  fs.writeFileSync(at("daemon.ps1"), `Add-Type -Namespace K -Name C -MemberDefinition '[DllImport("kernel32.dll")] public static extern bool GenerateConsoleCtrlEvent(uint e, uint g); [DllImport("kernel32.dll")] public static extern uint GetConsoleProcessList(uint[] l, uint n);'
$l = New-Object 'uint32[]' 50
$n = [K.C]::GetConsoleProcessList($l, 50)
"in its console: $(($l[0..($n - 1)]) -join ' ') end"
[Console]::Out.Flush()
[void][K.C]::GenerateConsoleCtrlEvent(1, 0)
Start-Sleep -Seconds 1
`);
  fs.writeFileSync(at("server.mjs"), `import { spawn } from "node:child_process";
import fs from "node:fs";
const [starter, log, line, out] = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const said = (t) => fs.appendFileSync(out, t + "\\n");
said("server " + process.pid);
spawn(process.execPath, ["-e", starter, log, line], { stdio: "ignore", windowsHide: true }).on("exit", (c) => said("starter left " + c));
const t = setInterval(() => {
  const text = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
  if (!/ end/.test(text)) return;
  clearInterval(t);
  setTimeout(() => { said("still up"); process.exit(0); }, 1500);
}, 200);
setTimeout(() => process.exit(3), 40000);
`);
  const ps = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  // the folder's "&" is for the log only: launchLine leaves a line with one to the old way
  const script = path.join(os.tmpdir(), `mc-daemon-${process.pid}.ps1`);
  fs.copyFileSync(at("daemon.ps1"), script);
  const line = launchLine(ps, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script]);
  fs.writeFileSync(at("args.json"), JSON.stringify([STARTER, at("a daemon.log"), line, at("out.txt")]));
  try {
    const c = spawn(process.execPath, [at("server.mjs"), at("args.json")], { stdio: "ignore", windowsHide: true });
    await new Promise((r) => c.on("exit", r).on("error", r));
    const out = fs.readFileSync(at("out.txt"), "utf8");
    const log = fs.readFileSync(at("a daemon.log"), "utf8");
    const server = /server (\d+)/.exec(out)[1];
    assert.match(out, /starter left 0/);
    assert.match(log, /in its console: [\d ]+ end/, log);
    assert.ok(!new RegExp(`\\b${server}\\b`).test(/in its console: ([\d ]+) end/.exec(log)[1]), `the server sits in the daemon's console: ${log}`);
    assert.match(out, /still up/, `the daemon's Break reached the server: ${out}`);
  } finally {
    fs.rmSync(script, { force: true });
    for (let i = 0; i < 20; i++) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }
  // a starter whose program can't be started says so and is gone
  assert.equal(spawnSync(process.execPath, ["-e", STARTER, os.devNull, '"exit 7"'], { windowsHide: true }).status, 7, "the exit code of its cmd.exe");
  console.log("ok - a daemon has a console of its own: what it does to that one doesn't reach the server");
}
console.log("all passed");
