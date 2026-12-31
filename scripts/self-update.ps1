# Mission Control self-update (Fleet -> Versions -> Update)
# ---------------------------------------------------------------------------
# Started DETACHED by the running server (lib/selfUpdate.ts) once nothing it
# started is running, because this script is what restarts that server.
#
#   1. pull this install's own branch from its own git remote (the same
#      self-healing pull update.cmd uses: install.ps1 -RepairOnly)
#   2. npm install, only when package.json / package-lock.json changed
#   3. npm run build  (the build stamps the commit, scripts/stamp-build.mjs)
#      - it first tries to take the finished build from a machine on the LAN that already
#        runs it (rules 124 and 240), and builds only when none can give it; a machine with
#        little memory also waits for one that is still updating
#      - on such a small machine a build of its own is stopped after MC_BUILD_CAP_MIN minutes
#        (45; 0 = no limit) and the build is asked for again: a 16 GB machine short of
#        memory once built for 100+ minutes and held up the whole rollout
#      - a failed build goes back to the commit it came from and rebuilds that,
#        so the machine keeps working on the version it had
#   4. restart: stop the server on port 3000 and let the watchdog task start it
#
# Reports to data\update-status.json (read by the server, before and after the
# restart); full output in data\update.log. Plain ASCII on purpose: Windows
# PowerShell 5.1 misreads UTF-8 without a BOM.
# ---------------------------------------------------------------------------
param(
  [string]$JobId = "",
  [string]$By = ""
)

$ErrorActionPreference = 'Continue'
# Rule 126: the server runs with NODE_ENV=production and this script inherits it, and npm install under it leaves out
# devDependencies. The build needs some of them (@tailwindcss/postcss, typescript), so the first update that changed
# package.json removed them and both the build and the rollback failed on Area51, WINAI5 and Legion7 (2026-12-09).
# The build packages are ordinary dependencies now, and installs here also ask for dev packages explicitly.
Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue
# npm and git print UTF-8; read it as such, or the log shows mojibake for every check mark
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
$Repo = Split-Path -Parent $PSScriptRoot
Set-Location $Repo
$Data = Join-Path $Repo 'data'
if (-not (Test-Path $Data)) { New-Item -ItemType Directory -Path $Data | Out-Null }
$StatusFile = Join-Path $Data 'update-status.json'
$LogFile = Join-Path $Data 'update.log'
$PauseFile = Join-Path $Data 'watchdog.pause'
$Port = 3000
$TaskName = 'Mission Control Watchdog'
$ServerTask = 'Mission Control Server'   # rule 309: the server's own task; the watchdog makes it

function NowMs { return [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }

$status = [ordered]@{
  jobId = $JobId; by = $By; state = 'running'; step = 'starting'; steps = @()
  oldHead = ''; newHead = ''; note = ''; upToDate = $false; rolledBack = $false
  startedAt = (NowMs); at = (NowMs)
  # rule 127: the server asks whether this process still runs; a 6 GB build is silent for 45+ minutes
  pid = $PID
}

function Save {
  $status.at = NowMs
  $json = $status | ConvertTo-Json -Depth 4
  $tmp = "$StatusFile.$PID.tmp"
  # .NET writes UTF-8 without a BOM (Set-Content -Encoding UTF8 would add one)
  [IO.File]::WriteAllText($tmp, $json)
  # Windows refuses the replace for a moment while the server is reading the file; a lost "done"
  # once made a good update read as stalled (Sabine-1, 2026-12-03). Retry, then write in place.
  for ($i = 1; $i -le 8; $i++) {
    try { Move-Item -Force -ErrorAction Stop $tmp $StatusFile; return } catch { Start-Sleep -Milliseconds (100 * $i) }
  }
  try { [IO.File]::WriteAllText($StatusFile, $json) } catch { Log "couldn't save the status: $_" }
  Remove-Item $tmp -Force -ErrorAction SilentlyContinue
}

function Log([string]$t) { Add-Content -Path $LogFile -Value $t -Encoding UTF8 }

function Step([string]$name, [string]$text) {
  $status.step = $name
  $status.steps = @($status.steps) + ("{0} {1}" -f (Get-Date -Format 'HH:mm:ss'), $text)
  Save
  Log ("=== {0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text)
}

# The reason, in a few lines: error lines from the end of the log, without colour codes, stack
# frames or the code excerpts a build prints.
function Tail([int]$n = 3) {
  try {
    $esc = [char]27
    $lines = @(Get-Content $LogFile -Tail 300 -Encoding UTF8 | ForEach-Object { ($_ -replace "$esc\[[0-9;]*m", '').Trim() } | Where-Object { $_ -and $_ -notmatch '^(===|> |at |\||>?\s*\d+ \||-)' })
    $err = @($lines | Where-Object { $_ -match 'error|failed|fatal|not found|denied|cannot|can.t' } | Select-Object -Last $n)
    if (-not $err.Count) { $err = @($lines | Select-Object -Last $n) }
    $t = $err -join ' | '
    if ($t.Length -gt 400) { $t = $t.Substring(0, 400) + '...' }
    return $t
  } catch { return '' }
}

function Finish([string]$state, [string]$note) {
  $status.state = $state
  $status.note = $note
  Step 'finished' $note
  Remove-Item $PauseFile -Force -ErrorAction SilentlyContinue
  exit 0
}

# Run a native command, its output to the log; returns the exit code.
function Run([string]$exe, [string[]]$argv) {
  Log ("> {0} {1}" -f $exe, ($argv -join ' '))
  # through the pipeline, not *>>: in PowerShell 5.1 that redirect writes UTF-16 into a UTF-8 log
  # a sign of life at most once a minute while a long step prints (rule 127)
  # A stream that lets others read the log meanwhile: Add-Content held it locked for the whole step, so Fleet's
  # "read its update log" answered EBUSY all through Idris-2's two-hour build (2026-12-10).
  $w = $null
  try {
    $fs = New-Object IO.FileStream($LogFile, [IO.FileMode]::Append, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite)
    $w = New-Object IO.StreamWriter($fs, (New-Object Text.UTF8Encoding($false)))
    $w.AutoFlush = $true
  } catch { $w = $null }
  if ($w) {
    try { & $exe @argv 2>&1 | ForEach-Object { if ((NowMs) - $status.at -gt 60000) { Save }; $w.WriteLine([string]$_) } }
    finally { $w.Dispose() }
  } else {
    & $exe @argv 2>&1 | ForEach-Object { if ((NowMs) - $status.at -gt 60000) { Save }; [string]$_ } | Add-Content -Path $LogFile -Encoding UTF8
  }
  return $LASTEXITCODE
}

# The build with a time limit, for a machine that takes builds (rule 124). Idris-2 (16 GB) built 48af85c for
# 100+ minutes at 86% commit and 100% CPU (2026-12-10), the rollout waited on it, and the build was ready on
# Legion7 all along. Its output goes to the log through cmd's >> (bytes as npm prints them). Returns the exit
# code, or $Overrun when it was stopped at the limit: the whole tree (npm, next, its workers), nothing else.
$Overrun = -999
function RunCapped([int]$capMin) {
  Log ("> npm.cmd run build (stopped after {0} minutes)" -f $capMin)
  # npm.cmd by its FULL path: started as a quoted bare "npm.cmd" that cmd finds on PATH, %~dp0 inside it is the
  # CURRENT folder, so npm looked for itself in the repository (Idris-2, 2026-12-14: "Cannot find module
  # ...\mission-control\node_modules\npm\bin\npm-prefix.js", and the build never started)
  $npmCmd = (Get-Command 'npm.cmd' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  if (-not $npmCmd) { $npmCmd = 'npm.cmd' }
  $line = '/d /s /c ""{1}" run build >> "{0}" 2>&1"' -f $LogFile, $npmCmd
  $p = Start-Process -FilePath 'cmd.exe' -ArgumentList $line -WorkingDirectory $Repo -NoNewWindow -PassThru
  $null = $p.Handle   # without it, ExitCode stays empty after the process ends
  $until = (Get-Date).AddMinutes($capMin)
  while (-not $p.WaitForExit(15000)) {
    if ((NowMs) - $status.at -gt 60000) { Save }   # sign of life (rule 127)
    if ((Get-Date) -gt $until) {
      & taskkill.exe /T /F /PID $p.Id 2>&1 | Out-Null
      $null = $p.WaitForExit(30000)
      Log ("build stopped at the {0}-minute limit" -f $capMin)
      return $Overrun
    }
  }
  return $p.ExitCode
}

function BuildCapMin {
  $v = 45
  if ($env:MC_BUILD_CAP_MIN -match '^\d+$') { $v = [int]$env:MC_BUILD_CAP_MIN }
  return $v
}

# Named GitOut, and git.exe spelled out everywhere: PowerShell looks up functions before
# programs and ignores case, so inside a function called "Git", "git" was the function itself.
function GitOut([string[]]$argv) {
  $out = & git.exe @argv 2>$null
  if ($LASTEXITCODE -ne 0) { return '' }
  return ([string]($out | Select-Object -First 1)).Trim()
}

function BuiltCommit {
  try { return ((Get-Content (Join-Path $Repo '.next\mc-build.json') -Raw | ConvertFrom-Json).commit) } catch { return '' }
}

# One retry before rolling back: a fluke is no reason to go back a version. (Builds used to fetch
# Google fonts and failed about one time in three; the fonts are in app/fonts now.)
function Build([int]$capMin = 0) {
  if ($capMin -gt 0) { $c = RunCapped $capMin } else { $c = Run 'npm.cmd' @('run', 'build') }
  if ($c -eq $Overrun) { Remove-Item @((Join-Path $Repo ".next/cache/turbopack"), (Join-Path $Repo ".next/cache/webpack")) -Recurse -Force -ErrorAction SilentlyContinue; return $c }
  # rule 110: the build cache is experimental, so a failed build never retries on top of it
  if ($c -ne 0) { Remove-Item @((Join-Path $Repo ".next/cache/turbopack"), (Join-Path $Repo ".next/cache/webpack")) -Recurse -Force -ErrorAction SilentlyContinue }
  if ($c -ne 0) { Log "first build attempt ended with exit code $c; trying once more without the build cache"; Start-Sleep -Seconds 30; $c = Run 'npm.cmd' @('run', 'build') }
  return $c
}

function DepsChanged([string]$a, [string]$b) {
  if (-not (Test-Path (Join-Path $Repo 'node_modules'))) { return $true }
  if ($a -eq $b) { return $false }
  $files = & git.exe diff --name-only $a $b -- package.json package-lock.json 2>$null
  return [bool]$files
}

function Test-Up {
  try { return ((Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/system" -UseBasicParsing -TimeoutSec 10).StatusCode -eq 200) } catch { return $false }
}

# Rule 120: the install and the build run below normal priority, so the machine's own work comes first. A 16 GB
# machine (Idris-2) sat at 100% CPU for the 20+ minutes of every build: its heartbeat stopped, it read as off, and
# requests to it timed out. Windows gives a child the BelowNormal class of the process that starts it, so npm, node
# and the build's workers inherit it. Normal again before anything is restarted: the server never runs slowed down.
# MC_BUILD_NORMAL=1 in the server's environment keeps builds at normal priority.
function Set-Quiet([bool]$on) {
  if ($env:MC_BUILD_NORMAL -eq '1') { return }
  try {
    $me = Get-Process -Id $PID
    $me.PriorityClass = $(if ($on) { 'BelowNormal' } else { 'Normal' })
    Log ("priority {0}" -f $me.PriorityClass)
  } catch { Log ("couldn't change priority: {0}" -f $_.Exception.Message) }
}

# Rules 124 and 240: take the finished build from a machine on the LAN that already serves the new commit (the running
# server fetches, checks and puts it in place: POST /api/build-take) and build only when none can give it. Anything but
# ok with a matching stamp afterwards means: build here as before. MC_PEER_BUILD=0 in the server's environment turns it off; MC_PEER_BUILD=1 makes a big machine wait for one, as a small one does.
# A line in the update's steps (shown in Fleet -> Versions) without changing the step: why it does what it does.
function Note([string]$text) {
  $status.steps = @($status.steps) + ("{0} {1}" -f (Get-Date -Format 'HH:mm:ss'), $text)
  Save
  Log $text
}

function Take-Build([string]$commit) {
  if ($env:MC_PEER_BUILD -eq '0') { return $false }
  $uri = "http://127.0.0.1:$Port/api/build-take"
  # Ask the server itself, three times, a minute each. It used to be probed first through /api/system with a
  # 10-second limit, which took 12 s on Idris-2 at 99% CPU, so it built for itself for 25 minutes with a build
  # ready on the LAN, and why was written only to this log (2026-12-09).
  $c = $null; $err = ''
  for ($i = 1; $i -le 3 -and -not $c; $i++) {
    try {
      $c = Invoke-RestMethod -Method Post -Uri $uri -ContentType 'application/json' -TimeoutSec 60 -Body (@{ commit = $commit; jobId = $JobId; check = $true } | ConvertTo-Json -Compress)
    } catch {
      $err = $_.Exception.Message
      if ($i -lt 3) { Start-Sleep -Seconds 10 }
    }
  }
  if (-not $c) { Note ("Building here: the server didn't answer the build hand-over check ({0})" -f $err); return $false }
  # only a small machine's own build is time-limited; a server from before rule 240 doesn't say, and takes only when small
  if ($null -ne $c.limit) { $script:TakesBuilds = [bool]$c.limit } else { $script:TakesBuilds = [bool]$c.take }
  if (-not $c.take) { Log ("take: {0}" -f $c.said); return $false }
  if ($c.step) { Step 'take' ([string]$c.step) } else { Step 'take' ("Looking for a machine that has built {0} ({1})" -f $commit.Substring(0, 7), $c.said) }
  try {
    $r = Invoke-RestMethod -Method Post -Uri $uri -ContentType 'application/json' -TimeoutSec 1800 -Body (@{ commit = $commit; jobId = $JobId } | ConvertTo-Json -Compress)
  } catch { Note ("Building here: taking the build failed ({0})" -f $_.Exception.Message); return $false }
  Log ("take: {0}" -f $r.said)
  if ($r.ok -and (BuiltCommit) -eq $commit) { Step 'took' $r.said; return $true }
  if ($r.ok) { Note ("Building here: what was put in place isn't {0}" -f $commit.Substring(0, 7)) } else { Note $r.said }
  return $false
}

function Test-Listening { return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) }

# Rule 309: the server belongs in a task of its own, so whatever starts it here goes through that task as long as it can.
#   1. The watchdog: it makes the task too. Asked once, a request could get lost without a word: the task takes no second
#      one while its 5-minute round is at work, and that round may just have looked. So it is asked again when it is done.
#   2. The server's own task: the watchdog starts nothing while a `next build` runs in some other folder.
#   3. server.cmd by itself (no task may be made or used here). It refuses to start twice.
function Start-Again {
  $asks = 0
  $deadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $deadline -and -not (Test-Listening)) {
    $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $t -or -not $t.Settings.Enabled) { break }
    if ("$($t.State)" -eq 'Ready') {
      if ($asks -ge 3) { break }
      Start-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
      $asks++
      Log $(if ($asks -eq 1) { "asked '$TaskName' to start it" } else { "asked '$TaskName' again: its last round started nothing" })
    }
    Start-Sleep -Seconds 3
  }
  if (Test-Listening) { return }
  $t = Get-ScheduledTask -TaskName $ServerTask -ErrorAction SilentlyContinue
  if ($t -and $t.Settings.Enabled) {
    Start-ScheduledTask -TaskName $ServerTask -ErrorAction SilentlyContinue
    Log "started '$ServerTask' itself"
    $deadline = (Get-Date).AddSeconds(45)
    while ((Get-Date) -lt $deadline -and -not (Test-Listening)) { Start-Sleep -Seconds 2 }
    if (Test-Listening) { return }
  }
  # rule 107: 16 file-reading threads, not Node's 4, so reads stuck behind OneDrive on a busy machine don't hold up every other read
  $env:UV_THREADPOOL_SIZE = '16'
  Start-Process -FilePath (Join-Path $Repo 'server.cmd') -ArgumentList '--log' -WorkingDirectory $Repo -WindowStyle Hidden
  Log "started server.cmd directly"
}

function Restart-Server {
  Set-Quiet $false
  $pids =@(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
  foreach ($p in $pids) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
  Log "stopped the server (pid $($pids -join ', '))"
  $wait = (Get-Date).AddSeconds(20)
  while ((Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) -and (Get-Date) -lt $wait) { Start-Sleep -Milliseconds 500 }
  Remove-Item $PauseFile -Force -ErrorAction SilentlyContinue
  Start-Again
  $deadline = (Get-Date).AddSeconds(150)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 3
    if (Test-Up) { return $true }
  }
  return $false
}

Log ''
Log ("===== {0} update asked by {1} (job {2}) =====" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $By, $JobId)

# ---- 1. the code ----
$old = GitOut @('rev-parse', 'HEAD')
# what the server was built from (the folder can be ahead of it: pulled or committed, not rebuilt)
$built = BuiltCommit
$status.fromBuild = $built
$status.oldHead = $old
Step 'pull' 'Getting the new code'
$code = Run 'powershell.exe' @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Repo 'install.ps1'), '-RepairOnly', '-Yes', '-RepoDir', $Repo)
$new = GitOut @('rev-parse', 'HEAD')
$status.newHead = $new
if ($code -ne 0) {
  if ($new -and $new -ne $old) { Log "pull reported a problem but HEAD moved to $new - carrying on" }
  else { Finish 'failed' ("Couldn't get the new code, so nothing was changed. {0}" -f (Tail 3)) }
}

if ($new -eq $old -and $built -eq $new) {
  $status.upToDate = $true
  Finish 'done' ("Already up to date ({0})." -f $new.Substring(0, 7))
}

# ---- 2. packages, 3. build ----
New-Item -ItemType File -Path $PauseFile -Force | Out-Null   # the watchdog leaves the port alone meanwhile
Set-Quiet $true   # rule 120
$buildFailed = $false
if (DepsChanged $old $new) {
  Step 'install' 'Installing packages'
  if ((Run 'npm.cmd' @('install', '--include=dev', '--no-audit', '--no-fund')) -ne 0) { Log "npm install failed" ; $buildFailed = $true }
}
if (-not $buildFailed -and -not (Take-Build $new)) {
  Step 'build' ("Building {0}" -f $new.Substring(0, 7))
  $cap = 0
  if ($script:TakesBuilds) { $cap = BuildCapMin }
  $r = Build $cap
  if ($r -eq $Overrun) {
    Note ("Building here took over {0} minutes (too little memory), so it was stopped; asking a bigger machine for the build again" -f $cap)
    if (Take-Build $new) { $r = 0 }
    else { Step 'build' ("Building {0} here after all, with no time limit" -f $new.Substring(0, 7)); $r = Build }
  }
  $buildFailed = ($r -ne 0)
}

if ($buildFailed) {
  $why = Tail 3
  if ($new -ne $old -and $old) {
    Step 'rollback' ("Build failed - going back to {0}" -f $old.Substring(0, 7))
    $r = Run 'git.exe' @('reset', '--keep', $old)
    if ($r -eq 0) {
      if (DepsChanged $new $old) { Run 'npm.cmd' @('install', '--include=dev', '--no-audit', '--no-fund') | Out-Null }
      if ((Build) -eq 0) {
        $status.rolledBack = $true
        $status.newHead = $old
        Step 'restart' 'Restarting on the previous version'
        $null = Restart-Server
        Finish 'failed' ("The new version ({0}) didn't build, so this machine went back to {1} and is running that. {2}" -f $new.Substring(0, 7), $old.Substring(0, 7), $why)
      }
    }
    Finish 'failed' ("The new version didn't build, and rebuilding the previous one failed too. Mission Control was NOT restarted; run update.cmd on this machine. {0}" -f $why)
  }
  Finish 'failed' ("The build failed, so Mission Control was not restarted. {0}" -f $why)
}

# ---- 4. restart ----
# "done" is written BEFORE the restart: the new server settles the job when it sees it is
# serving newHead. If the restart never comes, the old server reports that after 12 minutes.
$status.state = 'done'
$status.note = ("Updated {0} -> {1}" -f $old.Substring(0, 7), $new.Substring(0, 7))
Step 'restart' 'Restarting'
if (Restart-Server) { $status.steps = @($status.steps) + ("{0} Back up on {1}" -f (Get-Date -Format 'HH:mm:ss'), $new.Substring(0, 7)) }
else { $status.steps = @($status.steps) + ("{0} Not answering yet - the watchdog will start it within 5 minutes" -f (Get-Date -Format 'HH:mm:ss')) }
Save
Remove-Item $PauseFile -Force -ErrorAction SilentlyContinue
Log "===== finished ====="
exit 0
