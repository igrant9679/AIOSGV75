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
#
# -Look says at once which boxes are on screen now and whose they are, and records nothing (rule 252). A box is a
# window without a title bar that stays above the others, has no title or is a tool window: a notification, a
# floating panel, an empty box. What is IN a window is never read, only its program, title, size and place.
# ---------------------------------------------------------------------------
param([int]$Seconds = 300, [switch]$All, [switch]$Look, [string]$Json = "")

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
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr h, out uint key, out byte alpha, out uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int Size; public RECT Mon; public RECT Work; public uint Flags; }

  // Windows calls a window visible that nobody can see: cloaked (a suspended app, another desktop) or fully see-through.
  static bool Unseen(IntPtr h, int ex) {
    int cloak;
    if (DwmGetWindowAttribute(h, 14, out cloak, 4) == 0 && cloak != 0) return true;
    uint key; byte alpha; uint flags;
    return (ex & 0x80000) != 0 && GetLayeredWindowAttributes(h, out key, out alpha, out flags) && (flags & 2) != 0 && alpha == 0;
  }

  // "" for an ordinary window; for a box, where it is: "lower right" (and "other" when that isn't the main screen)
  static string Box(IntPtr h, string cls, string title, RECT r, int style, int ex) {
    if ((style & 0xC00000) == 0xC00000) return "";                                     // has a title bar
    if ((ex & 0x20) != 0) return "";                                                    // clicks go through it: a drawing layer
    if ((ex & 0x8) == 0 && (ex & 0x80) == 0 && title.Length > 0) return "";             // an app that draws its own title bar
    if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd" || cls == "#32768" || cls == "tooltips_class32") return "";
    var m = new MONITORINFO(); m.Size = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(MonitorFromWindow(h, 2), ref m)) return "";
    double mw = m.Mon.R - m.Mon.L, mh = m.Mon.B - m.Mon.T, w = r.R - r.L, t = r.B - r.T;
    if (w * t > 0.7 * mw * mh) return "";                                              // fills the screen
    double x = (r.L + w / 2 - m.Mon.L) / mw, y = (r.T + t / 2 - m.Mon.T) / mh;
    if (x < 0 || x > 1 || y < 0 || y > 1) return "";                                   // parked off the screen
    return (y < 0.34 ? "upper" : y > 0.66 ? "lower" : "middle") + " " + (x < 0.34 ? "left" : x > 0.66 ? "right" : "middle") + ((m.Flags & 1) != 0 ? "" : " other");
  }

  public static List<string> Visible() {
    var res = new List<string>();
    IntPtr front = GetForegroundWindow();
    uint frontPid; GetWindowThreadProcessId(front, out frontPid);
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      RECT r; GetWindowRect(h, out r);
      if (r.R - r.L < 200 || r.B - r.T < 120) return true;
      int ex = GetWindowLong(h, -20);
      if (Unseen(h, ex)) return true;
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      uint pid; GetWindowThreadProcessId(h, out pid);
      string box = Box(h, c.ToString(), t.ToString().Trim(), r, GetWindowLong(h, -16), ex);
      // a menu or panel of the app the person is using is that app's own; a box that took the front itself is not
      string own = pid == frontPid && h != front ? "1" : "0";
      res.Add(h.ToInt64() + "\t" + c + "\t" + pid + "\t" + (r.R - r.L) + "x" + (r.B - r.T) + "\t" + t.ToString().Replace("\t", " ") + "\t" + box + "\t" + own);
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

# a console program's own window belongs to the terminal or console host, so name the programs that started then
$hosts = @('conhost.exe', 'OpenConsole.exe', 'WindowsTerminal.exe')
$terminal = @('CASCADIA_HOSTING_WINDOW_CLASS', 'ConsoleWindowClass', 'PseudoConsoleWindow')
# a message box ("Windows cannot find 'ollama'") is named too: it is what a failed launch leaves on screen
$boxes = @('#32770')

# what a program says it is, from its own file: "Norton 360, Gen Digital Inc."
$abouts = @{}
function About([int]$id) {
  if ($abouts.ContainsKey($id)) { return $abouts[$id] }
  $s = ''
  try {
    $path = (Get-Process -Id $id -ErrorAction Stop).Path
    if (-not $path) { $path = (Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction Stop).ExecutablePath }
    if ($path) {
      $v = [Diagnostics.FileVersionInfo]::GetVersionInfo($path)
      $s = (@($v.FileDescription, $v.CompanyName) | Where-Object { $_ -and $_.Trim() } | ForEach-Object { $_.Trim() } | Select-Object -Unique) -join ', '
    }
  } catch { }
  $abouts[$id] = Short $s 100
  return $abouts[$id]
}

if ($Look) {
  $found = @(); $rest = @{}
  foreach ($w in [DaedalusWinWatch]::Visible()) {
    $f = $w -split "`t"
    $id = [int]$f[2]
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
    $name = if ($p) { [string]$p.Name } else { '(gone)' }
    $kind = if ($boxes -contains $f[1]) { 'box' } elseif ($terminal -contains $f[1]) { 'terminal' } elseif ($f[5]) { 'popup' } else { '' }
    if (-not $kind) {
      if ($f[1] -ne 'Progman' -and $f[1] -ne 'WorkerW') { $rest[$name] = 1 + [int]$rest[$name] }
      continue
    }
    $parent = if ($p) { Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)" -ErrorAction SilentlyContinue } else { $null }
    # a program number is used again: a "parent" younger than its child is someone else
    $chain = if ($parent -and $parent.CreationDate -le $p.CreationDate) { $name + ' <- ' + [string]$parent.Name } else { $name }
    $found += @{ kind = $kind; owner = $name; about = (About $id); class = $f[1]; title = (Short $f[4] 70); size = $f[3]; place = $f[5]; own = ($f[6] -eq '1'); chain = $chain }
  }
  $result = @{ look = $true; at = (Get-Date).ToString('HH:mm:ss'); boxes = @($found | Select-Object -First 40)
    windows = @($rest.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 20 | ForEach-Object { @{ name = $_.Key; count = $_.Value } }) }
  if ($Json) { [IO.File]::WriteAllText($Json, (ConvertTo-Json -InputObject $result -Depth 6), (New-Object Text.UTF8Encoding $false)) }
  Write-Output ("{0} boxes on screen:" -f $found.Count)
  foreach ($b in $found) { Write-Output ("  {0}  {1}  '{2}'  {3}  {4}  ({5}; window {6})" -f $b.kind, $b.owner, $b.title, $b.size, $b.place, $b.about, $b.class) }
  return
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
# boxes on screen: each time one shows is an appearance, also when a program hides and shows the same window again
$popups = New-Object System.Collections.ArrayList
$open = @{}
function BoxSeen($f, [bool]$here) {
  $now = Get-Date
  $px = 1; foreach ($n in ($f[3] -split 'x')) { $px = $px * [int]$n }
  $a = $open[$f[0]]
  # gone for a moment (a redraw, a slide) is the same appearance
  if (-not $a -or ($now - $a.last).TotalSeconds -gt 0.7) {
    $a = @{ t = $now; last = $now; class = $f[1]; id = [int]$f[2]; size = $f[3]; px = $px; title = (Short $f[4] 70); place = $f[5]; own = ($f[6] -eq '1'); here = $here }
    $open[$f[0]] = $a
    [void]$popups.Add($a)
  }
  $a.last = $now
  if ($px -gt $a.px) { $a.px = $px; $a.size = $f[3] }
  # it may slide in from the edge: where it came to rest is where it is
  $a.place = $f[5]
  if ($f[4] -and -not $a.title) { $a.title = (Short $f[4] 70) }
}
$isBox = { param($f) $f[5] -and $terminal -notcontains $f[1] -and $boxes -notcontains $f[1] }
foreach ($w in [DaedalusWinWatch]::Visible()) {
  $f = $w -split "`t"
  $seen[$f[0]] = 1
  if (& $isBox $f) { BoxSeen $f $true }
}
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
    $popup = [bool](& $isBox $f)
    if ($popup) { BoxSeen $f $false }
    if ($seen.ContainsKey($f[0])) { continue }
    $seen[$f[0]] = 1
    [void]$windows.Add(@{ t = (Get-Date); class = $f[1]; id = [int]$f[2]; size = $f[3]; title = (Short $f[4] 70); popup = $popup })
  }
  Start-Sleep -Milliseconds 50
}
$ended = Get-Date
$watcher.Stop()
Unregister-Event -SourceIdentifier DaedalusProcStart -ErrorAction SilentlyContinue

# the same program's same kind of box is one line: how often it showed, the longest it stayed, and whether it is there now
# (some programs put a new number in the name of every window's class: that is still the same kind)
$boxLines = @($popups | Group-Object { "$($_.id)|" + ($_.class -replace '[\[;_].*$', '') } | ForEach-Object {
    $g = @($_.Group); $big = $g | Sort-Object { $_.px } -Descending | Select-Object -First 1; $last = $g[-1]
    @{ at = $g[0].t.ToString('HH:mm:ss'); id = $g[0].id; owner = $(if ($names.ContainsKey($g[0].id)) { $names[$g[0].id][0] } else { '(gone)' }); about = (About $g[0].id); class = $g[0].class
      title = [string]($g | ForEach-Object { $_.title } | Where-Object { $_ } | Select-Object -Last 1); size = $big.size; place = $last.place; chain = (Chain $g[0].id)
      times = $g.Count; longest = [int][Math]::Ceiling(($g | ForEach-Object { ($_.last - $_.t).TotalSeconds } | Measure-Object -Maximum).Maximum)
      here = [bool]$g[0].here; still = (($ended - $last.last).TotalSeconds -lt 1.5); own = (@($g | Where-Object { -not $_.own }).Count -eq 0) }
  } | Sort-Object { $_.own }, { - $_.times } | Select-Object -First 24)
Write-Output ""
Write-Output ("{0} windows appeared, {1} programs started." -f $windows.Count, $starts.Count)
$consoleWindows = @($windows | Where-Object { $terminal -contains $_.class })
$boxWindows = @($windows | Where-Object { $boxes -contains $_.class })
Write-Output ("{0} of the windows were terminal / console windows, {1} were message boxes." -f $consoleWindows.Count, $boxWindows.Count)
Write-Output ""
if ($boxLines.Count -gt 0) {
  Write-Output "Boxes (windows without a title bar, above the others or with no title):"
  foreach ($b in $boxLines) { Write-Output ("  {0}  {1}  '{2}'  {3}  {4}  {5} x, up to {6} s{7}{8}{9}  ({10}; window {11})" -f $b.at, $b.owner, $b.title, $b.size, $b.place, $b.times, $b.longest, $(if ($b.here) { ', there from the start' } else { '' }), $(if ($b.still) { ', still there' } else { '' }), $(if ($b.own) { ', of the app in use' } else { '' }), $b.about, $b.class) }
  Write-Output ""
}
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
  $others = @($windows | Where-Object { -not $_.popup -and $terminal -notcontains $_.class -and $boxes -notcontains $_.class } | Group-Object { if ($names.ContainsKey($_.id)) { $names[$_.id][0] } else { '(gone)' } } | Sort-Object Count -Descending | Select-Object -First 20 | ForEach-Object { @{ name = $_.Name; count = $_.Count } })
  $tally = @{}
  foreach ($w in $consoleWindows) { foreach ($s in @(& $nearOf $w)) { $tally[$s.chain] = 1 + [int]$tally[$s.chain] } }
  $blamed = @($tally.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 12 | ForEach-Object { @{ chain = $_.Key; count = $_.Value } })
  $waiting = @($stuck | Select-Object -First 10 | ForEach-Object { @{ since = $_.CreationDate.ToString('HH:mm:ss'); chain = (Chain ([int]$_.ProcessId)); cmd = (Short ([string]$_.CommandLine) 110) } })
  $result = @{ host = $env:COMPUTERNAME; began = $began.ToString('o'); seconds = $Seconds; windows = $windows.Count; programs = $starts.Count
    terminals = $consoleWindows.Count; boxes = $boxWindows.Count; noted = $noted; others = $others; blamed = $blamed; waiting = $waiting; popups = $boxLines }
  [IO.File]::WriteAllText($Json, (ConvertTo-Json -InputObject $result -Depth 6), (New-Object Text.UTF8Encoding $false))
}
