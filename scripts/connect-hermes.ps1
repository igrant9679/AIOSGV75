# Daedalus: put Hermes on this machine and connect it to Daedalus's local door (rule 163).
#
# Run it ON the machine, in PowerShell, as the person who uses that machine (no administrator needed):
#   powershell -ExecutionPolicy Bypass -File connect-hermes.ps1
#   powershell -ExecutionPolicy Bypass -File connect-hermes.ps1 -Remove      (disconnect Hermes from Daedalus again)
#
# What it does, in order, stopping with a plain message when something is missing:
#   1. finds Daedalus on this machine and checks it is new enough to have the local door
#   2. installs Hermes with Hermes's own installer if it is not there (it asks first)
#   3. adds the door to every Hermes agent (profile) with Hermes's own CLI - never by editing Hermes's files (rule 33)
#   4. tests the connection and says how many Daedalus tools Hermes can see
# It never signs in for you, never reads or prints keys, tokens or account names, and changes no Daedalus setting.
param(
  [string]$Folder = "",
  [switch]$Remove,
  [switch]$Yes
)

$ErrorActionPreference = "Stop"
$Name = "daedalus"
$Port = 3000

function Say($t) { Write-Host $t }
function Good($t) { Write-Host "  OK   $t" -ForegroundColor Green }
function Note($t) { Write-Host "  ..   $t" -ForegroundColor DarkGray }
function Stop-With($t) { Write-Host ""; Write-Host "  STOP $t" -ForegroundColor Yellow; Write-Host ""; exit 1 }
function Ask($q) {
  if ($Yes) { return $true }
  $a = Read-Host "$q [Y/n]"
  return ($a -eq "" -or $a -match '^[Yy]')
}

# Hermes on PATH, or where its installer puts it
function Find-Hermes {
  $c = Get-Command hermes -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  foreach ($p in @("$env:LOCALAPPDATA\hermes\bin\hermes.exe", "$env:LOCALAPPDATA\hermes\bin\hermes.cmd", "$env:LOCALAPPDATA\hermes\bin\hermes.bat", "$env:LOCALAPPDATA\hermes\hermes-agent\venv\Scripts\hermes.exe")) {
    if (Test-Path $p) { return $p }
  }
  return $null
}

# Run Hermes and return its output as text; never throws on a non-zero exit.
# $answer is one answer to a prompt Hermes asks ("Enable all tools? [Y/n]"). It goes in through cmd's own
# "echo Y|": PowerShell's pipe to a program made Hermes read the answer as "no" (measured, Hermes 0.23 and 1.0).
function Run-Hermes([string[]]$a, $answer = $null) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    if ($null -ne $answer) {
      $line = ($a | ForEach-Object { if ($_ -match '[\s"]') { '"' + $_ + '"' } else { $_ } }) -join " "
      if ("$script:Hermes $line" -match '[&|<>^%!]') { return "This machine's folder names contain a character the command line can't carry." }
      $o = & cmd.exe /d /s /c "echo $answer| `"$script:Hermes`" $line" 2>&1
    } else { $o = & $script:Hermes @a 2>&1 }
  } finally { $ErrorActionPreference = $old }
  $text = ($o | ForEach-Object { "$_" }) -join "`n"
  return ($text -replace "$([char]27)\[[0-9;]*[A-Za-z]", "")
}

Say ""
Say "Daedalus: connect Hermes on this machine"
Say ""

# 1. Daedalus on this machine --------------------------------------------------------------------------------------
if (-not $Folder) {
  foreach ($p in @("$env:USERPROFILE\Documents\mission-control", (Join-Path $PSScriptRoot ".."))) {
    if ($p -and (Test-Path (Join-Path $p "scripts\daedalus-mcp.mjs"))) { $Folder = (Resolve-Path $p).Path; break }
  }
}
if (-not $Folder -or -not (Test-Path (Join-Path $Folder "scripts\daedalus-mcp.mjs"))) {
  Stop-With "Daedalus's door for Hermes isn't on this machine yet. Update Daedalus here first (Fleet -> Versions -> Update), then run this again. If Daedalus is in an unusual folder, add:  -Folder ""C:\path\to\mission-control"""
}
$Door = Join-Path $Folder "scripts\daedalus-mcp.mjs"
Good "Daedalus is in $Folder"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Stop-With "The 'node' command isn't on this machine's PATH. Daedalus needs it too: open a new PowerShell window and try again." }

if (-not $Remove) {
  try {
    $d = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/talos?what=door" -TimeoutSec 20
    if ($null -eq $d.door) { throw "old" }
    if ($d.door.routine) { Good "Daedalus is running and takes routine work from Hermes without a confirm" }
    else { Note "Daedalus is running. Routine work without a confirm is switched OFF on this machine (Fleet -> Talos), so everything Hermes asks for will wait for your yes." }
  } catch {
    Stop-With "Daedalus on this machine didn't answer, or is older than the version with the door for Hermes. Start it, or update it (Fleet -> Versions -> Update), then run this again."
  }
}

# 2. Hermes --------------------------------------------------------------------------------------------------------
$script:Hermes = Find-Hermes
if (-not $script:Hermes) {
  if ($Remove) { Stop-With "Hermes isn't installed on this machine, so there is nothing to disconnect." }
  Say "  Hermes isn't installed on this machine."
  if (-not (Ask "  Install it now with Hermes's own installer (hermes-agent.nousresearch.com)?")) { Stop-With "Nothing was changed. Install Hermes, then run this again." }
  Invoke-Expression (Invoke-RestMethod -Uri "https://hermes-agent.nousresearch.com/install.ps1")
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "User") + ";" + [Environment]::GetEnvironmentVariable("Path", "Machine")
  $script:Hermes = Find-Hermes
  if (-not $script:Hermes) { Stop-With "Hermes's installer finished, but the 'hermes' command isn't found yet. Close this window, open a new PowerShell, and run this again." }
  Good "Hermes is installed"
  Say ""
  Say "  Hermes needs YOUR sign-in before it can answer. In another PowerShell window run:   hermes model"
  Say "  Pick the provider this machine's network pays for and sign in there. This script never signs in for you."
  Say ""
  [void](Read-Host "  Press Enter here when that is done (or to carry on and sign in later)")
}
$ver = (Run-Hermes @("--version")).Split("`n")[0].Trim()
Good "Hermes: $ver"
Note "The next steps can take a few minutes with nothing on screen. Leave this window open until it says Done or STOP."

# its agents (profiles): the first word of each row of `hermes profile list`
$profiles = @()
foreach ($line in (Run-Hermes @("profile", "list")).Split("`n")) {
  $w = ($line -replace '^[^A-Za-z0-9_-]+', '').Trim().Split(" ")[0]
  if ($w -and $w -match '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' -and $w -ne "Profile") { $profiles += $w }
}
$profiles = @($profiles | Select-Object -Unique)
if ($profiles.Count -eq 0) { $profiles = @("default") }
Note ("Hermes agents here: " + ($profiles -join ", "))

# 3. connect (or disconnect) every agent -----------------------------------------------------------------------
$failed = @()
foreach ($p in $profiles) {
  $has = (Run-Hermes @("-p", $p, "mcp", "list")) -match "(?m)\b$Name\b"
  if ($Remove) {
    if (-not $has) { Note "$p was not connected"; continue }
    [void](Run-Hermes @("-p", $p, "mcp", "remove", $Name) "y")
    if ((Run-Hermes @("-p", $p, "mcp", "list")) -match "(?m)\b$Name\b") { $failed += $p; Note "$p could not be disconnected" } else { Good "$p disconnected from Daedalus" }
    continue
  }
  if ($has) {
    # point an older entry at this folder's door: remove, then add again
    [void](Run-Hermes @("-p", $p, "mcp", "remove", $Name) "y")
  }
  Note "Connecting $p ..."
  # Hermes asks "Enable all tools? [Y/n]" and saves nothing without an answer
  [void](Run-Hermes @("-p", $p, "mcp", "add", $Name, "--command", "node", "--args", $Door) "Y")
  if ((Run-Hermes @("-p", $p, "mcp", "list")) -match "(?m)\b$Name\b") { Good "$p is connected to Daedalus" }
  else { $failed += $p; Note "$p could not be connected" }
}
if ($Remove) {
  Say ""
  if ($failed.Count) { Stop-With ("Could not disconnect: " + ($failed -join ", ") + ". Run:  hermes -p <agent> mcp remove $Name") }
  Say "  Done. Hermes on this machine no longer has the Daedalus tools."
  Say ""
  exit 0
}
if ($failed.Count -eq $profiles.Count) {
  Stop-With "Hermes would not take the connection. Try it by hand to see its own message:   hermes mcp add $Name --command node --args ""$Door"""
}

# 4. test ------------------------------------------------------------------------------------------------------
$first = @($profiles | Where-Object { $failed -notcontains $_ })[0]
Note "Testing the connection ..."
$t = Run-Hermes @("-p", $first, "mcp", "test", $Name)
$n = 0
$m = [regex]::Match($t, '(?i)tools[^0-9\r\n]{0,20}(\d+)')
if (-not $m.Success) { $m = [regex]::Match($t, '(?i)(\d+)\s+tools?') }
if ($m.Success) { $n = [int]$m.Groups[1].Value }
if ($n -gt 0) { Good "Hermes sees $n Daedalus tools" }
else { Note "The connection is saved, but the test did not list any tools. Hermes said:"; Say $t }

Say ""
Say "  Done. Open Hermes and ask, for example:   list my machines and say which are online"
if ($failed.Count) { Say ("  Not connected (try again later): " + ($failed -join ", ")) }
Say "  If Hermes says it is not signed in, run   hermes model   and sign in, then ask again."
Say ""
