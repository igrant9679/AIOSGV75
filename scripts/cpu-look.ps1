# What is using this PC's processor, exactly?
# ---------------------------------------------------------------------------
# Reads Windows' own list of programs four times a second for a while and says how much processor time each one used,
# also the protected ones (Windows' services, drivers, the antivirus) and the ones that started and ended in between,
# such as the many short programs of a test run. It changes nothing and installs nothing.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\cpu-look.ps1                a readable list
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\cpu-look.ps1 -Seconds 60
#
# Written after a machine was at 57% and 7% of it had a name (2026-12-30, AGENTS.md rule 272). Daedalus runs it with
# -Rows by itself, for 20 seconds and at most every 15 minutes, when much of the processor stays unexplained
# (lib/cpuLook.ts). Command lines are only used there to name the tool; they are not kept.
# ---------------------------------------------------------------------------
param([int]$Seconds = 20, [int]$Every = 250, [switch]$Rows)

Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class DaedalusCpuLook {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int c, IntPtr b, int n, out int need);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int c, IntPtr b, int n, out int need);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr h, out long c, out long e, out long k, out long u);
  public class Prog { public int Pid, Parent; public string Name = "", Cmd = ""; public long Born, From, To; public bool Fresh; public IntPtr Handle; public long Used { get { return Math.Max(0, To - From); } } }
  static Dictionary<string, Prog> all = new Dictionary<string, Prog>();
  static int size = 1 << 21;
  static IntPtr buf = Marshal.AllocHGlobal(1 << 21);

  static string CommandLine(IntPtr h) {
    int need; IntPtr b = Marshal.AllocHGlobal(66000);
    try {
      if (NtQueryInformationProcess(h, 60, b, 66000, out need) != 0) return "";
      int len = (ushort)Marshal.ReadInt16(b); IntPtr s = Marshal.ReadIntPtr(b, 8);
      string t = s == IntPtr.Zero ? "" : Marshal.PtrToStringUni(s, len / 2);
      return t.Length > 600 ? t.Substring(0, 600) : t;
    } finally { Marshal.FreeHGlobal(b); }
  }

  static void Read(bool first) {
    int need;
    while (NtQuerySystemInformation(5, buf, size, out need) != 0) { size = need + 65536; Marshal.FreeHGlobal(buf); buf = Marshal.AllocHGlobal(size); }
    long at = buf.ToInt64();
    while (true) {
      IntPtr e = new IntPtr(at);
      int next = Marshal.ReadInt32(e), pid = (int)Marshal.ReadInt64(e, 80);
      long born = Marshal.ReadInt64(e, 32), time = Marshal.ReadInt64(e, 40) + Marshal.ReadInt64(e, 48);
      string key = pid + "|" + born; Prog p;
      if (!all.TryGetValue(key, out p)) {
        int len = (ushort)Marshal.ReadInt16(e, 56); IntPtr s = Marshal.ReadIntPtr(e, 64);
        p = new Prog { Pid = pid, Parent = (int)Marshal.ReadInt64(e, 88), Born = born, Fresh = !first, From = first ? time : 0 };
        p.Name = pid == 0 ? "Idle" : s == IntPtr.Zero ? "System" : Marshal.PtrToStringUni(s, len / 2);
        if (pid > 4) {
          IntPtr h = OpenProcess(0x1000, false, pid);
          // kept open for a program that started just now: its total can still be read after it has ended
          if (h != IntPtr.Zero) { p.Cmd = CommandLine(h); if (first) CloseHandle(h); else p.Handle = h; }
        }
        all[key] = p;
      }
      p.To = time;
      if (next == 0) break;
      at += next;
    }
  }

  public static List<Prog> Look(int ms, int every, out long took) {
    var w = System.Diagnostics.Stopwatch.StartNew();
    Read(true);
    while (w.ElapsedMilliseconds < ms) { System.Threading.Thread.Sleep(every); Read(false); }
    took = w.ElapsedMilliseconds;
    foreach (Prog p in all.Values) if (p.Handle != IntPtr.Zero) {
      long c, x, k, u;
      if (GetProcessTimes(p.Handle, out c, out x, out k, out u)) p.To = Math.Max(p.To, k + u);
      CloseHandle(p.Handle);
    }
    return new List<Prog>(all.Values);
  }
}
"@

$took = [long]0
$list = [DaedalusCpuLook]::Look([Math]::Max(1, [Math]::Min(300, $Seconds)) * 1000, [Math]::Max(100, $Every), [ref]$took)
$cores = [Environment]::ProcessorCount
if ($Rows) {
  $s = [string][char]1
  $out = New-Object System.Text.StringBuilder
  [void]$out.AppendLine(("look", $took, $cores, $PID) -join $s)
  foreach ($p in $list) {
    $born = if ($p.Born -gt 0) { [DateTimeOffset]::FromFileTime($p.Born).ToUnixTimeMilliseconds() } else { 0 }
    [void]$out.AppendLine(($p.Pid, $p.Parent, $born, [Math]::Round($p.Used / 1e4), [int]$p.Fresh, $p.Name, ($p.Cmd -replace '\s+', ' ')) -join $s)
  }
  [Console]::Out.Write($out.ToString())
} else {
  $span = $took * 1e4 * $cores
  $work = $list | Where-Object { $_.Pid -ne 0 }
  "In use: {0:n0}% of {1} cores in {2:n0} s; {3} programs started meanwhile." -f (100 * ($work | Measure-Object Used -Sum).Sum / $span), $cores, ($took / 1000), @($work | Where-Object { $_.Fresh }).Count
  $work | Group-Object Name | ForEach-Object { [pscustomobject]@{ Percent = [Math]::Round(100 * ($_.Group | Measure-Object Used -Sum).Sum / $span, 1); Programs = $_.Count; Started = @($_.Group | Where-Object { $_.Fresh }).Count; Name = $_.Name } } | Sort-Object Percent -Descending | Select-Object -First 20 | Format-Table -AutoSize
}
