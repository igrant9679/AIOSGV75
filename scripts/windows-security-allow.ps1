# Lets Windows Security stop blocking Claude, Daedalus and the tools they run - only what is needed, and it
# says what it changed. The owner runs it by hand on a machine that shows "Windows blocked ..." popups:
#   powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\Documents\mission-control\scripts\windows-security-allow.ps1"
# It asks for administrator approval itself. Safe to run again (after a Claude app update, run it again: the
# app's folder name changes with each version).
#
# What it does:
#   1. Controlled folder access (ransomware protection): allows Claude (CLI + desktop app), Node, Git and its
#      Bash tools, Codex, Ollama to write to protected folders such as Documents, where Daedalus lives.
#      Windows' popup for this reads "Unauthorized changes blocked".
#   2. Microsoft Defender: skips scanning the Daedalus folder only (its build output and node_modules change
#      constantly; scanning them slows builds and sometimes flags a generated file).
#   3. Removes the "downloaded from the internet" mark from Daedalus' files, the Claude CLI and Claude plugins,
#      which Smart App Control and SmartScreen judge.
#   4. Reports Smart App Control's state and the last 7 days of blocks, with the blocked file, so the cause is
#      named. It never turns Smart App Control, Defender or the firewall off.
param([switch]$ReportOnly)
$ErrorActionPreference = 'Continue'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
  if ($ReportOnly) { $a += '-ReportOnly' }
  Start-Process powershell -Verb RunAs -ArgumentList $a
  return
}

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$home_ = $env:USERPROFILE
function Say($t, $c = 'Gray') { Write-Host $t -ForegroundColor $c }

# ---- the apps ----
$apps = New-Object System.Collections.Generic.List[string]
# Windows PowerShell 5.1: Get-ChildItem on a MISSING folder with -Recurse searches its parent instead, so every
# recursive search goes through this, which checks the folder first.
function Find($dir, $filter) { if ($dir -and (Test-Path -LiteralPath $dir -PathType Container)) { Get-ChildItem -LiteralPath $dir -Recurse -Filter $filter -File -ErrorAction SilentlyContinue } }
function AddApp($p) { if ($p -and (Test-Path -LiteralPath $p -PathType Leaf) -and -not $apps.Contains($p)) { $apps.Add($p) } }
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
  Find $pkg.InstallLocation '*.exe' |
    Where-Object { $_.Name -match '^(claude|node)' } | ForEach-Object { AddApp $_.FullName }
}
Find "$env:LOCALAPPDATA\AnthropicClaude" 'claude.exe' | ForEach-Object { AddApp $_.FullName }
# Codex's own binary from npm, if installed
Find "$env:APPDATA\npm\node_modules\@openai" 'codex*.exe' | ForEach-Object { AddApp $_.FullName }
# Git Bash and its tools (Claude's shell commands run through them)
$gitRoot = $null
foreach ($g in $apps) { if ($g -match '^(.*\\Git)\\(cmd|bin|mingw64|ucrt64)\\') { $gitRoot = $Matches[1]; break } }
if (-not $gitRoot -and (Test-Path "$env:ProgramFiles\Git")) { $gitRoot = "$env:ProgramFiles\Git" }
if ($gitRoot) {
  foreach ($d in 'bin', 'usr\bin', 'mingw64\bin', 'ucrt64\bin') {
    $gd = Join-Path $gitRoot $d
    if (Test-Path -LiteralPath $gd) { Get-ChildItem -LiteralPath $gd -Filter '*.exe' -File -ErrorAction SilentlyContinue | ForEach-Object { AddApp $_.FullName } }
  }
}

$mp = Get-MpPreference -ErrorAction SilentlyContinue
$cfa = @{ 0 = 'off'; 1 = 'ON (blocks)'; 2 = 'audit only'; 3 = 'ON for disks'; 4 = 'audit for disks' }[[int]$mp.EnableControlledFolderAccess]
$sacVal = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -ErrorAction SilentlyContinue).VerifiedAndReputablePolicyState
$sac = @{ 0 = 'off'; 1 = 'ON (blocks)'; 2 = 'evaluation (may switch itself on)' }[[int]$sacVal]

Say ''
Say "Windows Security on $([System.Net.Dns]::GetHostName())" 'Cyan'
Say "  Controlled folder access: $cfa"
Say "  Smart App Control:        $sac"
Say "  Daedalus folder:          $repo"
Say ''

if (-not $ReportOnly) {
  # 1. Controlled folder access
  try {
    $already = @($mp.ControlledFolderAccessAllowedApplications)
    $new = @($apps | Where-Object { $already -notcontains $_ })
    if ($new.Count) { Add-MpPreference -ControlledFolderAccessAllowedApplications $new -ErrorAction Stop }
    Say "1. Controlled folder access: allowed $($new.Count) app(s) ($($apps.Count - $new.Count) were already allowed)" 'Green'
    $apps | Where-Object { $_ -notmatch '\\Git\\(usr|mingw64|ucrt64)\\' } | ForEach-Object { Say "     $_" }
    if ($gitRoot) { Say "     + Git Bash tools in $gitRoot" }
  } catch { Say "1. Controlled folder access: failed - $($_.Exception.Message)" 'Red' }

  # 2. Defender scan exclusion for the Daedalus folder only
  try {
    if (@($mp.ExclusionPath) -notcontains $repo) { Add-MpPreference -ExclusionPath $repo -ErrorAction Stop; Say "2. Defender: no longer scans $repo" 'Green' }
    else { Say "2. Defender: $repo was already skipped" 'Green' }
  } catch { Say "2. Defender: failed - $($_.Exception.Message)" 'Red' }

  # 3. "Downloaded from the internet" marks
  $n = 0
  foreach ($root in @($repo, "$home_\.local\bin", "$home_\.claude\plugins")) {
    if (Test-Path $root) {
      Get-ChildItem -LiteralPath $root -Recurse -File -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch '\\(\.git|\.next)\\' -and (Get-Item -LiteralPath $_.FullName -Stream Zone.Identifier -ErrorAction SilentlyContinue) } |
        ForEach-Object { Unblock-File -LiteralPath $_.FullName -ErrorAction SilentlyContinue; $n++ }
    }
  }
  Say "3. Removed the downloaded-from-internet mark from $n file(s)" 'Green'
}

# 4. What was blocked in the last 7 days
Say ''
Say 'Blocks in the last 7 days (newest first):' 'Cyan'
$since = (Get-Date).AddDays(-7)
$found = 0
$texts = New-Object System.Collections.Generic.List[string]
$logs = @(
  @{ L = 'Microsoft-Windows-Windows Defender/Operational'; I = @(1116, 1117, 1121, 1123); W = @{ 1116 = 'Defender found a threat'; 1117 = 'Defender acted on a threat'; 1121 = 'Attack surface rule blocked'; 1123 = 'Controlled folder access blocked' } },
  @{ L = 'Microsoft-Windows-CodeIntegrity/Operational'; I = @(3033, 3077, 3089); W = @{ 3033 = 'Smart App Control / code integrity blocked'; 3077 = 'Smart App Control / code integrity blocked'; 3089 = 'Code integrity signature detail' } },
  @{ L = 'Microsoft-Windows-AppLocker/EXE and DLL'; I = @(8004); W = @{ 8004 = 'AppLocker blocked' } }
)
foreach ($s in $logs) {
  $ev = Get-WinEvent -FilterHashtable @{ LogName = $s.L; Id = $s.I; StartTime = $since } -MaxEvents 40 -ErrorAction SilentlyContinue
  foreach ($e in $ev) {
    if ($e.Id -eq 3089) { continue }
    $found++
    $texts.Add($e.Message)
    $lines = ($e.Message -split "`r?`n") | Where-Object { $_.Trim() }
    $detail = @($lines | Where-Object { $_ -match '^\s*(Process Name|Path|Name|Detection Origin|Rule|ID)\s*:' } | Select-Object -First 4)
    Say ("  {0}  {1}" -f $e.TimeCreated.ToString('yyyy-MM-dd HH:mm'), $s.W[$e.Id]) 'Yellow'
    if ($detail.Count) { $detail | ForEach-Object { Say "      $($_.Trim())" } }
    else { $first = $lines | Select-Object -First 1; Say ("      " + $first.Substring(0, [Math]::Min(300, $first.Length))) }
  }
}
if (-not $found) { Say '  none logged' }

Say ''
$all = $texts -join "`n"
# The same file is usually blocked many times: name each blocked file once, with a count.
$blocked = @{}
foreach ($t in $texts) {
  if ($t -match 'attempted to load (.+?) that did not') { $f = $Matches[1] -replace '^\\Device\\HarddiskVolume\d+', 'C:'; $blocked[$f] = 1 + [int]$blocked[$f] }
}
if ($blocked.Count) {
  Say 'Blocked files (times):' 'Cyan'
  $blocked.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object { Say ("  {0,4}  {1}" -f $_.Value, $_.Key) }
  Say ''
}
if ($all -match 'claude-mem') {
  Say 'CLAUDE-MEM is blocked: a memory add-on for Claude Code (not Daedalus) whose claude-mem.exe is unsigned.' 'Yellow'
  Say 'Claude still runs; only claude-mem fails, and each try makes a notice. To stop them, remove it if you' 'Yellow'
  Say "don't use it: run 'claude plugin list', then 'claude plugin uninstall <its name>'." 'Yellow'
  Say ''
}
if ($all -match 'Nahimic|A-Volute') {
  Say 'Most of these are NAHIMIC (MSI/Dell audio software, AudioDevProps2.dll) trying to load itself into Claude' 'Yellow'
  Say 'and other apps. Windows refuses because that file is not signed well enough. Claude still works; this is' 'Yellow'
  Say 'what causes the "blocked" notices. To stop them: uninstall Nahimic (Settings > Apps), or stop its' 'Yellow'
  Say 'service: Stop-Service NahimicService; Set-Service NahimicService -StartupType Disabled' 'Yellow'
  Say ''
}
if ($all -match 'Norton') { Say 'Some blocks name Norton: that is Norton and Windows disagreeing, not Claude.' 'Yellow'; Say '' }
if ([int]$sacVal -eq 1) {
  Say 'Smart App Control is ON. It blocks unsigned files and no command can make an exception for one file.' 'Yellow'
  Say 'If a block above is a Smart App Control one, the choices are: live with it, or switch it off in' 'Yellow'
  Say 'Windows Security > App & browser control > Smart App Control. Windows only lets you switch it back on' 'Yellow'
  Say 'by resetting the PC, so this script never does it.' 'Yellow'
} elseif ([int]$sacVal -eq 2) {
  Say 'Smart App Control is in evaluation: Windows may switch it ON by itself later. Run this again if blocks start.' 'Yellow'
}
Say 'Done. You can close this window.' 'Cyan'
Read-Host 'Press Enter to close' | Out-Null
