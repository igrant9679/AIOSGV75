# What is opening windows on this PC?
# ---------------------------------------------------------------------------
# Watches for a while and then says, for every window that appeared, which program owned it and which programs
# started at that moment (with the programs that started THEM). It changes nothing and installs nothing.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\window-watch.ps1              five minutes
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\window-watch.ps1 -Seconds 600
#
# Written after blank windows flashed up on every machine for days (2026-12-06, AGENTS.md rule 89): they were
# Windows Terminal windows for console programs that a background program with no console had started. Reading
# code had not found them; recording windows and program starts side by side did, in five minutes.
# Command lines are cut to 110 characters and anything that looks like a key is blanked.
#
# -Json <file> also writes what it found as JSON: Daedalus runs it that way for Fleet -> "Windows popping up?"
# (lib/windowWatch.ts), on this machine or, asked by another of the owner's machines, on that one.
# ---------------------------------------------------------------------------
param([int]$Seconds = 300, [switch]$All, [string]$Json = "")

Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class DaedalusWinWatch {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public static List<string> Visible() {
    var res = new List<string>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      RECT r; GetWindowRect(h, out r);
      if (r.R - r.L < 200 || r.B - r.T < 120) return true;
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      uint pid; GetWindowThreadProcessId(h, out pid);
      res.Add(h.ToInt64() + "\t" + c + "\t" + pid + "\t" + (r.R - r.L) + "x" + (r.B - r.T) + "\t" + t.ToString().Replace("\t", " "));
      return true;
    }, IntPtr.Zero);
    return res;
  }
}
"@

function Short([string]$s, [int]$n) {
  $s = ($s -replace '\s+', ' ').Trim()
  $s = $s -replace '[A-Za-z0-9_\-]{32,}', '...'
  if ($s.Length -gt $n) { $s = $s.Substring(0, $n - 1) + '~' }
  return $s
}

# every program running now: id -> name, parent id (so a parent that exits meanwhile still has a name)
$names = @{}
Get-CimInstance Win32_Process | ForEach-Object { $names[[int]$_.ProcessId] = @([string]$_.Name, [int]$_.ParentProcessId) }
function Chain([int]$id) {
  $out = @()
  for ($i = 0; $i -lt 5 -and $names.ContainsKey($id); $i++) {
    $out += $names[$id][0]
    $next = $names[$id][1]
    if ($next -eq $id) { break }
    $id = $next
  }
  if ($out.Count -eq 0) { return '(gone)' }
  return ($out -join ' <- ')
}

$watcher = New-Object System.Management.ManagementEventWatcher("SELECT * FROM __InstanceCreationEvent WITHIN 0.1 WHERE TargetInstance ISA 'Win32_Process'")
Register-ObjectEvent -InputObject $watcher -EventName EventArrived -SourceIdentifier DaedalusProcStart | Out-Null
$watcher.Start()
$began = Get-Date

$seen = @{}
foreach ($w in [DaedalusWinWatch]::Visible()) { $seen[($w -split "`t")[0]] = 1 }
$windows = New-Object System.Collections.ArrayList
$starts = New-Object System.Collections.ArrayList
$end = (Get-Date).AddSeconds($Seconds)
Write-Output ("Watching for {0} seconds on {1}..." -f $Seconds, $env:COMPUTERNAME)
while ((Get-Date) -lt $end) {
  foreach ($e in @(Get-Event -SourceIdentifier DaedalusProcStart -ErrorAction SilentlyContinue)) {
    try {
      $p = $e.SourceEventArgs.NewEvent.TargetInstance
      $id = [int]$p.ProcessId
      $names[$id] = @([string]$p.Name, [int]$p.ParentProcessId)
      [void]$starts.Add(@{ t = $e.TimeGenerated; id = $id; name = [string]$p.Name; ppid = [int]$p.ParentProcessId; cmd = (Short ([string]$p.CommandLine) 110) })
    } catch { }
    Remove-Event -EventIdentifier $e.EventIdentifier -ErrorAction SilentlyContinue
  }
  foreach ($w in [DaedalusWinWatch]::Visible()) {
    $f = $w -split "`t"
    if ($seen.ContainsKey($f[0])) { continue }
    $seen[$f[0]] = 1
    [void]$windows.Add(@{ t = (Get-Date); class = $f[1]; id = [int]$f[2]; size = $f[3]; title = (Short $f[4] 70) })
  }
  Start-Sleep -Milliseconds 50
}
$watcher.Stop()
Unregister-Event -SourceIdentifier DaedalusProcStart -ErrorAction SilentlyContinue

# a console program's own window belongs to the terminal or console host, so name the programs that started then
$hosts = @('conhost.exe', 'OpenConsole.exe', 'WindowsTerminal.exe')
$terminal = @('CASCADIA_HOSTING_WINDOW_CLASS', 'ConsoleWindowClass', 'PseudoConsoleWindow')
# a message box ("Windows cannot find 'ollama'") is named too: it is what a failed launch leaves on screen
$boxes = @('#32770')
Write-Output ""
Write-Output ("{0} windows appeared, {1} programs started." -f $windows.Count, $starts.Count)
$consoleWindows = @($windows | Where-Object { $terminal -contains $_.class })
$boxWindows = @($windows | Where-Object { $boxes -contains $_.class })
Write-Output ("{0} of the windows were terminal / console windows, {1} were message boxes." -f $consoleWindows.Count, $boxWindows.Count)
Write-Output ""
$shown = if ($All) { $windows } else { @($windows | Where-Object { $terminal -contains $_.class -or $boxes -contains $_.class }) }
if (-not $All -and $windows.Count -gt $shown.Count) {
  Write-Output "Other windows (ordinary apps; run with -All for detail):"
  $windows | Where-Object { $terminal -notcontains $_.class -and $boxes -notcontains $_.class } | Group-Object { if ($names.ContainsKey($_.id)) { $names[$_.id][0] } else { '(gone)' } } | Sort-Object Count -Descending | ForEach-Object { Write-Output ("  {0} x {1}" -f $_.Count, $_.Name) }
  Write-Output ""
}
foreach ($w in $shown) {
  $owner = if ($names.ContainsKey($w.id)) { $names[$w.id][0] } else { '(gone)' }
  Write-Output ("{0}  window {1}  '{2}'  {3}  owned by {4}" -f $w.t.ToString('HH:mm:ss.f'), $w.class, $w.title, $w.size, $owner)
  $near = @($starts | Where-Object { $hosts -notcontains $_.name -and $_.t -ge $w.t.AddSeconds(-2.5) -and $_.t -le $w.t.AddSeconds(0.7) })
  foreach ($s in $near) { Write-Output ("      started then: {0} | {1}" -f (Chain $s.id), $s.cmd) }
  if ($near.Count -eq 0) { Write-Output "      (no program start was seen at that moment)" }
}
if ($consoleWindows.Count -gt 0) {
  Write-Output ""
  Write-Output "Programs started within 2.5 seconds before a terminal window, by what started them:"
  $blame = @{}
  foreach ($w in $consoleWindows) {
    foreach ($s in @($starts | Where-Object { $hosts -notcontains $_.name -and $_.t -ge $w.t.AddSeconds(-2.5) -and $_.t -le $w.t.AddSeconds(0.7) })) {
      $k = Chain $s.id
      $blame[$k] = 1 + [int]$blame[$k]
    }
  }
  $blame.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 12 | ForEach-Object { Write-Output ("  {0} x {1}" -f $_.Value, $_.Key) }
} else {
  Write-Output "No terminal or console window opened while watching."
}
# A launcher (`cmd /c start "" ...`) is gone in a moment. One still here is waiting behind a message box, and when
# it was started with no window its box is HIDDEN too: nothing on screen, and it waits for good (measured).
$stuck = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'cmd.exe' -and $_.CommandLine -match '/c\s+"?start\s+""' -and $_.CreationDate -lt (Get-Date).AddSeconds(-5) })
if ($stuck.Count -gt 0) {
  Write-Output ""
  Write-Output "Launchers waiting behind a message box (the box may be hidden):"
  foreach ($s in $stuck) { Write-Output ("  since {0}: {1} | {2}" -f $s.CreationDate.ToString('HH:mm:ss'), (Chain ([int]$s.ProcessId)), (Short ([string]$s.CommandLine) 110)) }
}

if ($Json) {
  $nearOf = { param($w) @($starts | Where-Object { $hosts -notcontains $_.name -and $_.t -ge $w.t.AddSeconds(-2.5) -and $_.t -le $w.t.AddSeconds(0.7) } | Select-Object -First 8 | ForEach-Object { @{ chain = (Chain $_.id); cmd = $_.cmd } }) }
  $noted = @($windows | Where-Object { $terminal -contains $_.class -or $boxes -contains $_.class } | Select-Object -First 60 | ForEach-Object {
      @{ at = $_.t.ToString('HH:mm:ss'); kind = $(if ($boxes -contains $_.class) { 'box' } else { 'terminal' }); title = $_.title; size = $_.size
        owner = $(if ($names.ContainsKey($_.id)) { $names[$_.id][0] } else { '(gone)' }); started = @(& $nearOf $_) }
    })
  $others = @($windows | Where-Object { $terminal -notcontains $_.class -and $boxes -notcontains $_.class } | Group-Object { if ($names.ContainsKey($_.id)) { $names[$_.id][0] } else { '(gone)' } } | Sort-Object Count -Descending | Select-Object -First 20 | ForEach-Object { @{ name = $_.Name; count = $_.Count } })
  $tally = @{}
  foreach ($w in $consoleWindows) { foreach ($s in @(& $nearOf $w)) { $tally[$s.chain] = 1 + [int]$tally[$s.chain] } }
  $blamed = @($tally.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 12 | ForEach-Object { @{ chain = $_.Key; count = $_.Value } })
  $waiting = @($stuck | Select-Object -First 10 | ForEach-Object { @{ since = $_.CreationDate.ToString('HH:mm:ss'); chain = (Chain ([int]$_.ProcessId)); cmd = (Short ([string]$_.CommandLine) 110) } })
  $result = @{ host = $env:COMPUTERNAME; began = $began.ToString('o'); seconds = $Seconds; windows = $windows.Count; programs = $starts.Count
    terminals = $consoleWindows.Count; boxes = $boxWindows.Count; noted = $noted; others = $others; blamed = $blamed; waiting = $waiting }
  [IO.File]::WriteAllText($Json, (ConvertTo-Json -InputObject $result -Depth 6), (New-Object Text.UTF8Encoding $false))
}
