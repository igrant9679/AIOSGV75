import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// How the watchdog starts the server (rule 309): the REAL watchdog.ps1 with a stand-in server, another port and task names
// of its own. Every machine starts this way, so it is run here, not read. It makes two scheduled tasks and removes them.
// Run: node scripts/test-server-task.mjs (Windows; elsewhere there is nothing to test)
if (process.platform !== "win32") {
  console.log("ok - the watchdog is Windows' (skipped here)");
  process.exit(0);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 39873;
const id = `${process.pid}`;
const WATCH = `MC Test Watchdog ${id}`;
const SERVE = `MC Test Server ${id}`;
const real = fs.readFileSync(path.join(here, "..", "watchdog.ps1"), "utf8");
const text = real
  .replace("$Port     = 3000", `$Port     = ${PORT}`)
  .replace("$TaskName = 'Mission Control Watchdog'", `$TaskName = '${WATCH}'`)
  .replace("$ServerTask = 'Mission Control Server'", `$ServerTask = '${SERVE}'`)
  // the owner's own Startup folder is not this test's business
  .replace("'Mission Control Server.vbs'", "'MC Test Server.vbs'");
assert.ok(!/= 3000\b/.test(text) && !text.includes("'Mission Control Watchdog'") && !text.includes("'Mission Control Server'"), "the test must not touch the real port or the real tasks");

// a folder with a space and an ampersand in its name: the task's command line has to hold them
const root = fs.mkdtempSync(path.join(os.tmpdir(), "mc-server-task-"));
const dir = path.join(root, "LSI & Co (test)");
fs.mkdirSync(path.join(dir, "data"), { recursive: true });
fs.mkdirSync(path.join(dir, "scripts"));
// a stand-in for "its round is at work and has just looked": while data/round is there, a run takes 9 seconds and starts nothing
const withRound = text.replace("if     ($Install)", `if (Test-Path (Join-Path $DataDir 'round')) { Remove-Item (Join-Path $DataDir 'round'); Add-Content (Join-Path $DataDir 'rounds.txt') 'x'; Start-Sleep 9; exit 0 }
if     ($Install)`);
assert.notEqual(withRound, text);
fs.writeFileSync(path.join(dir, "watchdog.ps1"), "\ufeff" + withRound.replace(/^\ufeff/, ""));
// the part of an update that starts the server again: the real lines, with this test's port and tasks
const update = fs.readFileSync(path.join(here, "self-update.ps1"), "utf8").replaceAll("\r\n", "\n");
const again = /^function Test-Listening [^\n]*\n[\s\S]*?^function Start-Again \{\n[\s\S]*?^\}\n/m.exec(update)?.[0];
assert.ok(again && /^  Start-Again$/m.test(update), "the update starts the server through Start-Again");
fs.writeFileSync(
  path.join(dir, "scripts/again.ps1"),
  `\ufeff$Port = ${PORT}; $TaskName = '${WATCH}'; $ServerTask = '${SERVE}'; $Repo = Split-Path -Parent $PSScriptRoot
function Log([string]$t) { Add-Content -Path (Join-Path $Repo 'data\\update.log') -Value $t -Encoding UTF8 }
${again}
Start-Again
`,
);
fs.writeFileSync(
  path.join(dir, "server.js"),
  `const fs = require("fs");
fs.appendFileSync("data/starts.txt", JSON.stringify({ pid: process.pid, parent: process.ppid, threads: process.env.UV_THREADPOOL_SIZE ?? "", args: process.argv.slice(2) }) + "\\n");
require("http").createServer((q, r) => r.end("{}")).listen(${PORT}, "127.0.0.1");
setTimeout(() => process.exit(0), 120000);`,
);
// like server.cmd: it goes on for a while after its server has ended
fs.writeFileSync(path.join(dir, "server.cmd"), `@echo off\r\ncd /d "%~dp0"\r\nnode server.js %1\r\n"%SystemRoot%\\System32\\ping.exe" -n 12 127.0.0.1 >nul\r\n`);

const ps = (command, ms = 120_000) => {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", command], { encoding: "utf8", windowsHide: true, timeout: ms });
  return `${r.stdout}${r.stderr}`.trim();
};
const q = (s) => s.replaceAll("'", "''");
const watchdog = (arg = "") => ps(`& '${q(path.join(dir, "watchdog.ps1"))}' ${arg}`);
const startAgain = () => ps(`& '${q(path.join(dir, "scripts/again.ps1"))}'`, 240_000);
const updateLog = () => fs.readFileSync(path.join(dir, "data/update.log"), "utf8").replace(/^\ufeff/, "").trim().split(/\r?\n/);
const starts = () => (fs.existsSync(path.join(dir, "data/starts.txt")) ? fs.readFileSync(path.join(dir, "data/starts.txt"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
const log = () => (fs.existsSync(path.join(dir, "data/watchdog.log")) ? fs.readFileSync(path.join(dir, "data/watchdog.log"), "utf8") : "");
/** The programs above one, each with whether it is still there: "node < cmd < conhost < svchost". */
const above = (pid) =>
  JSON.parse(
    ps(`$all = @{}; Get-CimInstance Win32_Process | ForEach-Object { $all[[int]$_.ProcessId] = $_ }
$n = ${pid}; $out = @()
while ($out.Count -lt 8) {
  $p = $all[[int]$n]
  if (-not $p) { $out += 'gone'; break }
  $out += $p.Name.ToLower()
  if ($p.Name -eq 'svchost.exe') { break }
  $up = $all[[int]$p.ParentProcessId]
  if ($up -and $up.CreationDate -gt $p.CreationDate) { $out += 'gone'; break }
  $n = $p.ParentProcessId
}
ConvertTo-Json -Compress @($out)`),
  );
const endServer = () => ps(`Get-NetTCPConnection -LocalPort ${PORT} -State Listen -EA SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`);
const listening = () => ps(`[bool](Get-NetTCPConnection -LocalPort ${PORT} -State Listen -EA SilentlyContinue)`) === "True";

try {
  let said = watchdog();
  if (/couldn't use the task/.test(log())) {
    // a machine that doesn't let this user make tasks: the old way has to work there
    assert.ok(listening(), `started directly instead: ${said}`);
    console.log("ok - no tasks may be made here, so the server was started directly");
  } else {
    assert.equal(starts().length, 1, `one server: ${said}\n${log()}`);
    assert.equal(starts()[0].threads, "16");
    assert.deepEqual(starts()[0].args, ["--log"]);
    assert.match(log(), /recovered: port \d+ listening, \/api\/system OK/);
    const chain = above(starts()[0].pid);
    assert.deepEqual(chain, ["node.exe", "cmd.exe", "conhost.exe", "svchost.exe"], "every program above the server is there for as long as it is");
    const prio = ps(`(Get-Process -Id ${starts()[0].pid}).PriorityClass; $t = Get-ScheduledTask -TaskName '${SERVE}'; "$($t.Settings.ExecutionTimeLimit) $(@($t.Triggers | Where-Object { $_ }).Count) $($t.Principal.RunLevel)"`).split(/\r?\n/);
    assert.deepEqual(prio, ["Normal", "PT0S 0 Limited"], "ordinary priority, no time limit, no schedule, no administrator");
    console.log("ok - the server runs in a task of its own; what started it stays as long as it does");

    watchdog();
    assert.equal(starts().length, 1, "it is up: nothing is started");
    assert.equal(log().match(/registered the task/g).length, 1);

    // an update: the old server.cmd is still there for a while when the new server has to start
    endServer();
    said = watchdog();
    assert.equal(starts().length, 2, `the next server starts at once: ${said}\n${log()}`);
    assert.equal(log().match(/registered the task/g).length, 1, "the task is made once");
    assert.ok(!/directly/.test(log()));
    console.log("ok - a restart doesn't wait for the old server.cmd to finish, and the task isn't made again");

    // the folder's task was changed by an older or newer version: put right at the next start
    endServer();
    ps(`$s = New-ScheduledTaskSettingsSet; Set-ScheduledTask -TaskName '${SERVE}' -Settings $s | Out-Null`);
    watchdog();
    assert.equal(ps(`(Get-ScheduledTask -TaskName '${SERVE}').Settings.ExecutionTimeLimit`), "PT0S");
    assert.equal(starts().length, 3);

    // the task can't be started: the old way
    endServer();
    ps(`Disable-ScheduledTask -TaskName '${SERVE}' | Out-Null`);
    watchdog();
    assert.equal(starts().length, 4, log());
    assert.match(log(), /couldn't use the task[^\n]*starting server\.cmd directly/);
    assert.equal(starts()[3].threads, "16");
    console.log("ok - a task that can't be used: the server is started directly, as before");
    ps(`Enable-ScheduledTask -TaskName '${SERVE}' | Out-Null`);

    // after an update: the watchdog's round is just at work, so the first request is lost; asked again it starts the task
    ps(`$a = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument '--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\\watchdog.ps1' -WorkingDirectory '${q(dir)}'
$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -Hidden
Register-ScheduledTask -TaskName '${WATCH}' -Action $a -Settings $s -Force | Out-Null`);
    endServer();
    fs.writeFileSync(path.join(dir, "data/round"), "");
    ps(`Start-ScheduledTask -TaskName '${WATCH}'`);
    startAgain();
    assert.equal(starts().length, 5, log());
    assert.ok(fs.existsSync(path.join(dir, "data/rounds.txt")), "the round was at work");
    assert.ok(updateLog().every((l) => l.startsWith("asked ")), updateLog().join("\n"));
    assert.deepEqual(above(starts()[4].pid), ["node.exe", "cmd.exe", "conhost.exe", "svchost.exe"]);
    console.log("ok - an update that asks while the watchdog is busy asks again; the server is in its task");

    // the watchdog can't: the server's own task, without it
    endServer();
    fs.rmSync(path.join(dir, "data/update.log"));
    ps(`Disable-ScheduledTask -TaskName '${WATCH}' | Out-Null`);
    startAgain();
    assert.equal(starts().length, 6, log());
    assert.deepEqual(updateLog(), [`started '${SERVE}' itself`]);
    assert.deepEqual(above(starts()[5].pid), ["node.exe", "cmd.exe", "conhost.exe", "svchost.exe"]);
    // neither: server.cmd by itself, as before
    endServer();
    fs.rmSync(path.join(dir, "data/update.log"));
    ps(`Disable-ScheduledTask -TaskName '${SERVE}' | Out-Null`);
    startAgain();
    for (let i = 0; i < 20 && !listening(); i++) await new Promise((r) => setTimeout(r, 500));
    assert.equal(starts().length, 7, log());
    assert.deepEqual(updateLog(), ["started server.cmd directly"]);
    assert.equal(starts()[6].threads, "16");
    ps(`Enable-ScheduledTask -TaskName '${SERVE}' | Out-Null`);
    console.log("ok - without the watchdog the update starts the server's task itself, and server.cmd only when there is none");

    // removing it doesn't stop the server that runs in it
    endServer();
    watchdog();
    assert.equal(starts().length, 8);
    assert.match(watchdog("-Status"), new RegExp(`runs in the task '${SERVE}'`));
    watchdog("-Uninstall");
    assert.equal(ps(`[bool](Get-ScheduledTask -TaskName '${SERVE}' -EA SilentlyContinue)`), "False");
    assert.ok(listening(), "only the registration goes");
    console.log("ok - uninstalling removes the task and leaves a running server alone");
  }
} finally {
  endServer();
  ps(`'${SERVE}', '${WATCH}' | ForEach-Object { if (Get-ScheduledTask -TaskName $_ -EA SilentlyContinue) { Unregister-ScheduledTask -TaskName $_ -Confirm:$false } }`);
  for (let i = 0; i < 40; i++) {
    try {
      fs.rmSync(root, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}
assert.equal(fs.existsSync(root), false, "the test cleans up after itself");
