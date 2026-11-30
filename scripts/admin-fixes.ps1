# The machine-level steps that need an administrator, in one approval (Health -> "Fix with administrator
# approval", and the installer's Auto-start step). Each part is skipped when it is already right:
#   - the Windows Firewall rule for the LAN link (TCP 3101, private and work networks only)
#   - the clock: Windows Time running, "Set time automatically" on (unless the PC is in a domain, whose
#     time comes from the domain), and a sync now. A clock a few minutes off made a running machine look
#     off to the others (CommunityForce, 2026-11-30).
# Writes what it did to data\admin-fixes.json for Health to show.
param([switch]$NoFirewall)  # the installer passes it when the firewall rule wasn't chosen
$ErrorActionPreference = 'Continue'
$done = New-Object System.Collections.Generic.List[string]
$failed = New-Object System.Collections.Generic.List[string]
$rule = 'Mission Control LAN link'

try {
  if (-not $NoFirewall -and -not (Get-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName $rule -Direction Inbound -Protocol TCP -LocalPort 3101 -Action Allow -Profile Domain,Private -ErrorAction Stop | Out-Null
    $done.Add('Firewall: allowed the LAN link (TCP 3101) on private and work networks')
  }
} catch { $failed.Add("Firewall: $($_.Exception.Message)") }

try {
  Set-Service w32time -StartupType Automatic -ErrorAction SilentlyContinue
  if ((Get-Service w32time).Status -ne 'Running') { Start-Service w32time -ErrorAction Stop }
  $inDomain = (Get-CimInstance Win32_ComputerSystem).PartOfDomain
  if (-not $inDomain) {
    $type = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\W32Time\Parameters' -ErrorAction SilentlyContinue).Type
    if ($type -ne 'NTP') {
      w32tm /config /manualpeerlist:"time.windows.com,0x9" /syncfromflags:manual /update | Out-Null
      $done.Add('Clock: "Set time automatically" switched on (time.windows.com)')
    }
  }
  $sync = (w32tm /resync /force 2>&1) -join ' '
  if ($LASTEXITCODE -eq 0) { $done.Add('Clock: synced now') }
  else {
    Start-Sleep -Seconds 3
    $sync = (w32tm /resync /rediscover 2>&1) -join ' '
    if ($LASTEXITCODE -eq 0) { $done.Add('Clock: synced now') } else { $failed.Add("Clock sync: $sync") }
  }
} catch { $failed.Add("Clock: $($_.Exception.Message)") }

$dir = Join-Path $PSScriptRoot '..\data'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
[ordered]@{ at = [DateTimeOffset]::Now.ToUnixTimeMilliseconds(); done = @($done); failed = @($failed) } |
  ConvertTo-Json | Set-Content -Path (Join-Path $dir 'admin-fixes.json') -Encoding UTF8
