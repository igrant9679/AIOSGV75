# Windows Security for Claude, Daedalus and the tools they run (rule 76). Three ways to run it:
#   - by hand on a machine that shows "Windows blocked ..." notices (asks for administrator approval itself):
#       powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\Documents\mission-control\scripts\windows-security-allow.ps1"
#   - from Fleet -> Setup, on any machine that allows changes (lib/windowsSecurity.ts): -Quiet, and Windows'
#     approval prompt shows on THAT machine's screen; someone there has to press Yes.
#   - -ReportOnly: no administrator, changes nothing (Daedalus runs it every 6 hours for Fleet -> Setup).
# Every run writes data\windows-security.json (states, what it did, the blocked files) for Daedalus to show.
#
# Allow (the default):
#   1. Controlled folder access (ransomware protection): allows Claude (CLI + desktop app), Node, Git and its
#      Bash tools, Codex, Ollama to write to protected folders such as Documents, where Daedalus lives.
#   2. Microsoft Defender: skips scanning the Daedalus folder only.
#   3. Removes the "downloaded from the internet" mark from Daedalus' files, the Claude CLI and Claude plugins.
#   It never turns Smart App Control, Defender or the firewall off.
# -SacOff: switches Smart App Control off, and nothing else. Smart App Control can't allow one file, so this is
#   the only way an unsigned tool (claude-mem on Idris-2, 2026-12-05) can run. Windows only lets it be switched
#   back on by resetting the PC: the owner asks for it per machine, after a warning that says so.
param([switch]$ReportOnly, [switch]$SacOff, [switch]$Quiet)
$ErrorActionPreference = 'Continue'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin -and -not $ReportOnly) {
  $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
  if ($SacOff) { $a += '-SacOff' }
  if ($Quiet) { $a += '-Quiet' }
  if ($Quiet) { Start-Process powershell -Verb RunAs -WindowStyle Hidden -ArgumentList $a -ErrorAction Stop }
  else { Start-Process powershell -Verb RunAs -ArgumentList $a }
  return
}

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$home_ = $env:USERPROFILE
$done = New-Object System.Collections.Generic.List[string]
$failed = New-Object System.Collections.Generic.List[string]
function Say($t, $c = 'Gray') { if (-not $Quiet) { Write-Host $t -ForegroundColor $c } }
$sacKey = 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy'
function SacState { $v = (Get-ItemProperty $sacKey -ErrorAction SilentlyContinue).VerifiedAndReputablePolicyState; if ($null -eq $v) { return $null }; return [int]$v }

# ---- the apps ----
$apps = New-Object System.Collections.Generic.List[string]
# Windows PowerShell 5.1: Get-ChildItem on a MISSING folder with -Recurse searches its parent instead, so every
# recursive search goes through this, which checks the folder first.
function Find($dir, $filter) { if ($dir -and (Test-Path -LiteralPath $dir -PathType Container)) { Get-ChildItem -LiteralPath $dir -Recurse -Filter $filter -File -ErrorAction SilentlyContinue } }
function AddApp($p) { if ($p -and (Test-Path -LiteralPath $p -PathType Leaf) -and -not $apps.Contains($p)) { $apps.Add($p) } }
$gitRoot = $null
if (-not $ReportOnly -and -not $SacOff) {
  foreach ($n in 'claude', 'node', 'git', 'ollama', 'codex', 'bash', 'pwsh') {
    foreach ($c in (Get-Command $n -All -CommandType Application -ErrorAction SilentlyContinue)) {
      if ($c.Source -like '*.exe') { AddApp $c.Source }
    }
  }
  AddApp "$home_\.local\bin\claude.exe"
  AddApp "$env:ProgramFiles\nodejs\node.exe"
  AddApp "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe"
  # Claude desktop app: Store/MSIX install (versioned folder) and the older per-user install
  foreach ($pkg in (Get-AppxPackage -Name '*Claude*' -ErrorAction SilentlyContinue)) {
    Find $pkg.InstallLocation '*.exe' | Where-Object { $_.Name -match '^(claude|node)' } | ForEach-Object { AddApp $_.FullName }
  }
  Find "$env:LOCALAPPDATA\AnthropicClaude" 'claude.exe' | ForEach-Object { AddApp $_.FullName }
  # Claude Code installed with npm, and Codex's own binary
  Find "$env:APPDATA\npm\node_modules\@anthropic-ai" 'claude*.exe' | ForEach-Object { AddApp $_.FullName }
  Find "$env:APPDATA\npm\node_modules\@openai" 'codex*.exe' | ForEach-Object { AddApp $_.FullName }
  # Git Bash and its tools (Claude's shell commands run through them)
  foreach ($g in $apps) { if ($g -match '^(.*\\Git)\\(cmd|bin|mingw64|ucrt64)\\') { $gitRoot = $Matches[1]; break } }
  if (-not $gitRoot -and (Test-Path "$env:ProgramFiles\Git")) { $gitRoot = "$env:ProgramFiles\Git" }
  if ($gitRoot) {
    foreach ($d in 'bin', 'usr\bin', 'mingw64\bin', 'ucrt64\bin') {
      $gd = Join-Path $gitRoot $d
      if (Test-Path -LiteralPath $gd) { Get-ChildItem -LiteralPath $gd -Filter '*.exe' -File -ErrorAction SilentlyContinue | ForEach-Object { AddApp $_.FullName } }
    }
  }
}

$mp = Get-MpPreference -ErrorAction SilentlyContinue
$cfaVal = if ($mp) { [int]$mp.EnableControlledFolderAccess } else { $null }
$cfa = @{ 0 = 'off'; 1 = 'ON (blocks)'; 2 = 'audit only'; 3 = 'ON for disks'; 4 = 'audit for disks' }[$cfaVal]
$sacVal = SacState
$sac = @{ 0 = 'off'; 1 = 'ON (blocks)'; 2 = 'evaluation (may switch itself on)' }[$sacVal]

Say ''
Say "Windows Security on $([System.Net.Dns]::GetHostName())" 'Cyan'
Say "  Controlled folder access: $cfa"
Say "  Smart App Control:        $sac"
Say "  Daedalus folder:          $repo"
Say ''

if ($SacOff) {
  try {
    if ($sacVal -eq 0) { $done.Add('Smart App Control was already off') }
    else {
      Set-ItemProperty $sacKey -Name VerifiedAndReputablePolicyState -Value 0 -Type DWord -ErrorAction Stop
      $ci = Join-Path $env:SystemRoot 'System32\CiTool.exe'
      if (Test-Path $ci) { & $ci --refresh 2>&1 | Out-Null }
      $sacVal = SacState
      if ($sacVal -eq 0) { $done.Add('Smart App Control switched off (a restart makes sure every program sees it)') }
      else { $failed.Add("Smart App Control: Windows kept it at $sacVal; switch it off in Windows Security > App & browser control") }
    }
    Say ((@($done) + @($failed)) -join "`n") 'Green'
  } catch { $failed.Add("Smart App Control: $($_.Exception.Message)"); Say $failed[-1] 'Red' }
} elseif (-not $ReportOnly) {
  # 1. Controlled folder access
  try {
    $already = @($mp.ControlledFolderAccessAllowedApplications)
    $new = @($apps | Where-Object { $already -notcontains $_ })
    if ($new.Count) { Add-MpPreference -ControlledFolderAccessAllowedApplications $new -ErrorAction Stop }
    $done.Add("Controlled folder access: allowed $($new.Count) app(s), $($apps.Count - $new.Count) already allowed")
    Say "1. $($done[-1])" 'Green'
    $apps | Where-Object { $_ -notmatch '\\Git\\(usr|mingw64|ucrt64)\\' } | ForEach-Object { Say "     $_" }
    if ($gitRoot) { Say "     + Git Bash tools in $gitRoot" }
  } catch { $failed.Add("Controlled folder access: $($_.Exception.Message)"); Say "1. $($failed[-1])" 'Red' }

  # 2. Defender scan exclusion for the Daedalus folder only
  try {
    if (@($mp.ExclusionPath) -notcontains $repo) { Add-MpPreference -ExclusionPath $repo -ErrorAction Stop; $done.Add('Defender: no longer scans the Daedalus folder') }
    else { $done.Add('Defender: the Daedalus folder was already skipped') }
    Say "2. $($done[-1])" 'Green'
  } catch { $failed.Add("Defender: $($_.Exception.Message)"); Say "2. $($failed[-1])" 'Red' }

  # 3. "Downloaded from the internet" marks
  $n = 0
  foreach ($root in @($repo, "$home_\.local\bin", "$home_\.claude\plugins")) {
    if (Test-Path -LiteralPath $root) {
      Get-ChildItem -LiteralPath $root -Recurse -File -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch '\\(\.git|\.next)\\' -and (Get-Item -LiteralPath $_.FullName -Stream Zone.Identifier -ErrorAction SilentlyContinue) } |
        ForEach-Object { Unblock-File -LiteralPath $_.FullName -ErrorAction SilentlyContinue; $n++ }
    }
  }
  $done.Add("Removed the downloaded-from-internet mark from $n file(s)")
  Say "3. $($done[-1])" 'Green'
}

# 4. What was blocked in the last 7 days
Say ''
Say 'Blocks in the last 7 days (newest first):' 'Cyan'
$since = (Get-Date).AddDays(-7)
$found = 0
$texts = New-Object System.Collections.Generic.List[string]
$logs = @(
  @{ L = 'Microsoft-Windows-Windows Defender/Operational'; I = @(1116, 1117, 1121, 1123); W = @{ 1116 = 'Defender found a threat'; 1117 = 'Defender acted on a threat'; 1121 = 'Attack surface rule blocked'; 1123 = 'Controlled folder access blocked' } },
  @{ L = 'Microsoft-Windows-CodeIntegrity/Operational'; I = @(3033, 3077); W = @{ 3033 = 'Smart App Control / code integrity blocked'; 3077 = 'Smart App Control / code integrity blocked' } },
  @{ L = 'Microsoft-Windows-AppLocker/EXE and DLL'; I = @(8004); W = @{ 8004 = 'AppLocker blocked' } }
)
$blocked = @{}
$lastAt = @{}
# each log is read up to 200 events: past that the counts are "at least"
$capped = $false
foreach ($s in $logs) {
  $ev = @(Get-WinEvent -FilterHashtable @{ LogName = $s.L; Id = $s.I; StartTime = $since } -MaxEvents 200 -ErrorAction SilentlyContinue)
  if ($ev.Count -ge 200) { $capped = $true }
  foreach ($e in $ev) {
    $found++
    $texts.Add($e.Message)
    $lines = ($e.Message -split "`r?`n") | Where-Object { $_.Trim() }
    # the blocked file: code integrity names it as "attempted to load X that did not ..."; Defender as "Path:" / "Process Name:"
    $f = $null
    if ($e.Message -match 'attempted to load (.+?) that did not') { $f = $Matches[1] }
    elseif ($e.Message -match '(?m)^\s*(Path|Process Name)\s*:\s*(.+)$') { $f = $Matches[2].Trim() }
    if ($f) {
      $f = $f -replace '^\\Device\\HarddiskVolume\d+', 'C:'
      $blocked[$f] = 1 + [int]$blocked[$f]
      if (-not $lastAt[$f]) { $lastAt[$f] = [DateTimeOffset]::new($e.TimeCreated).ToUnixTimeMilliseconds() }
    }
    if ($found -le 40) {
      $detail = @($lines | Where-Object { $_ -match '^\s*(Process Name|Path|Name|Detection Origin|Rule|ID)\s*:' } | Select-Object -First 4)
      Say ("  {0}  {1}" -f $e.TimeCreated.ToString('yyyy-MM-dd HH:mm'), $s.W[$e.Id]) 'Yellow'
      if ($detail.Count) { $detail | ForEach-Object { Say "      $($_.Trim())" } }
      else { $first = $lines | Select-Object -First 1; Say ("      " + $first.Substring(0, [Math]::Min(300, $first.Length))) }
    }
  }
}
if (-not $found) { Say '  none logged' }

Say ''
if ($blocked.Count) {
  Say 'Blocked files (times):' 'Cyan'
  $blocked.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object { Say ("  {0,4}  {1}" -f $_.Value, $_.Key) }
  Say ''
}
$all = $texts -join "`n"
$hints = New-Object System.Collections.Generic.List[string]
if ($all -match 'claude-mem') {
  $hints.Add('claude-mem')
  Say 'CLAUDE-MEM is blocked: a memory add-on for Claude Code (not Daedalus) whose claude-mem.exe is unsigned.' 'Yellow'
  Say 'Claude still runs; only claude-mem fails, and each try makes a notice. Smart App Control cannot allow one' 'Yellow'
  Say "file: keep claude-mem and switch Smart App Control off, or remove claude-mem ('claude plugin list', then" 'Yellow'
  Say "'claude plugin uninstall <its name>')." 'Yellow'
  Say ''
}
if ($all -match 'Nahimic|A-Volute') {
  $hints.Add('nahimic')
  Say 'Some are NAHIMIC (MSI/Dell audio software, AudioDevProps2.dll) trying to load itself into Claude and other' 'Yellow'
  Say 'apps. Claude still works. To stop them: uninstall Nahimic (Settings > Apps), or stop its service:' 'Yellow'
  Say 'Stop-Service NahimicService; Set-Service NahimicService -StartupType Disabled' 'Yellow'
  Say ''
}
if ($all -match 'Norton') { $hints.Add('norton'); Say 'Some blocks name Norton: that is Norton and Windows disagreeing, not Claude.' 'Yellow'; Say '' }
if ($sacVal -eq 1) {
  Say 'Smart App Control is ON. It blocks unsigned files and no command can make an exception for one file.' 'Yellow'
  Say 'The choices are: live with it, or switch it off (Fleet > Setup in Daedalus, or this script with -SacOff,' 'Yellow'
  Say 'or Windows Security > App & browser control). Windows only lets you switch it back on by resetting the PC.' 'Yellow'
} elseif ($sacVal -eq 2) {
  Say 'Smart App Control is in evaluation: Windows may switch it ON by itself later. Run this again if blocks start.' 'Yellow'
}

# for Daedalus (Fleet -> Setup): states, what this run did, blocked files by count (file paths, no contents)
try {
  $dataDir = Join-Path $repo 'data'
  New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
  $top = @($blocked.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 8 | ForEach-Object { [ordered]@{ file = $_.Key; count = $_.Value; lastAt = $lastAt[$_.Key] } })
  $mode = if ($SacOff) { 'sac-off' } elseif ($ReportOnly) { 'report' } else { 'allow' }
  [ordered]@{
    at = [DateTimeOffset]::Now.ToUnixTimeMilliseconds(); mode = $mode; admin = $isAdmin
    sac = $sacVal; cfa = $cfaVal; done = @($done); failed = @($failed)
    blocks = $found; capped = $capped; blocked = $top; hints = @($hints)
  } | ConvertTo-Json -Depth 4 | Set-Content -Path (Join-Path $dataDir 'windows-security.json') -Encoding UTF8
} catch { Say "Couldn't save the result for Daedalus: $($_.Exception.Message)" 'Red' }

Say 'Done. You can close this window.' 'Cyan'
if (-not $Quiet) { Read-Host 'Press Enter to close' | Out-Null }
