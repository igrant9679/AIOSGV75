<#
  Mission Control - Windows installer, updater, modifier and uninstaller.
  MC-INSTALLER-VERSION: 2026.12.15.1   (bump on every change; setup.exe runs the newer of its bundled copy and GitHub's)

  Run it any time. On a machine without Mission Control it installs everything;
  on a machine that has it, it asks what you want:

    1  Update / repair   - latest code, fix git links, rebuild, re-check everything
    2  Modify            - change name/role, vault, add or remove Codex / Hermes /
                           OpenClaw / local models, sign-ins, auto-start on/off
    3  Reinstall         - fresh copy of the app; keeps data\ and .env.local
    4  Uninstall         - stop it, remove auto-start + watchdog, leave the machine
                           group, remove the app (optional backup of your settings)

  What a full install covers:
    Git, Node.js 22.15+, Ollama + local models, the app (clone + build),
    Claude Code + Codex CLIs, the Obsidian vault (found and pinned offline),
    .env.local, the machine group (name + role), Hermes and OpenClaw (optional,
    official installers, with links), Claude / Codex sign-in (browser),
    start-at-login + watchdog for Mission Control and Ollama, then it starts
    everything, runs the health check, offers phone access (optional, with a
    PIN you choose) and opens the dashboard.

  Fresh machine (the repo is public), in PowerShell:
    irm https://raw.githubusercontent.com/igrant9679/AIOSGV75/main/install.ps1 -OutFile "$env:TEMP\mc-install.ps1"; powershell -ExecutionPolicy Bypass -File "$env:TEMP\mc-install.ps1"
  Or run MissionControlSetup.exe (built by installer\build-installer.cmd), or
  double-click install.cmd inside an existing install.

  Flags (all optional):
    -Mode install|modify|reinstall|uninstall   skip the menu
    -DryRun          report what would happen, change nothing
    -Yes             accept defaults, ask nothing (sign-ins are skipped)
    -RepoDir <path>  install folder (default Documents\mission-control)
    -Vault <path>    vault folder (the one containing "Agentic OS")
    -NewNetwork      start a NEW network: create a new OneDrive vault, make this machine
                     its primary, and ask for the network's names and Telegram bot
    -VaultParent <path> / -VaultName <name>   where to create the new vault / its folder name
    -ProductName <name>   the product's name in this installer and, for a new network, in the
                     app (e.g. "Agentic Operations Control"); default install folder becomes
                     Documents\<name-in-lowercase-with-dashes>
    -Label <name>    display name in the machine group (default: computer name)
    -Role <primary|backup|workstation>   default: workstation
    -Components <list>  optional items to install, skipping the checklist, e.g.
                     -Components ollama,models,chatmodel,inkling,codex,hermes,openclaw,firewall
                     (-Components none = only the required parts)
    -SkipModels / -SkipOllama            no local models / no Ollama
    -InstallChatModel / -SkipChatModel   the local chat model (gpt-oss:20b, a 14 GB
                                         download) without asking / never. By default it
                                         is offered, and pre-ticked only on a PC whose
                                         GPU has 16 GB of memory or more.
    -InstallInkling / -SkipInkling       inkling-2-mini (an 18 GB download): the model for this
                                         machine's routine work, which it also lends to your other
                                         machines' project runs. Offered on every PC, pre-ticked
                                         only with a GPU of 24 GB+ and 96 GB+ of RAM.
    -InstallOllama                       Ollama without asking
    -InstallCodex / -NoCodex             Codex CLI without asking / never
    -InstallHermes / -InstallOpenClaw    run those official installers without asking
    -NoHermes / -NoOpenClaw              never offer that one
    -NoCompanions    don't offer Hermes / OpenClaw
    -NoFirewall      don't add the LAN link firewall rule (port 3101)
    -NoLogin         don't offer the Claude / Codex browser sign-ins
    -NoPhone         don't offer phone access (the app on your phone over the LAN, PIN)
    -NoStart         don't start the server or open the browser at the end
    -RepairOnly      only fix/update the code (git link, hand-copied files) and stop

  Never handles passwords: sign-ins happen in the official CLIs' own browser
  flow. Install / update / modify / reinstall never delete data\ or .env.local
  (your settings and API keys); uninstall offers a backup first.
  This file is plain ASCII on purpose - Windows PowerShell 5.1 misreads UTF-8
  without a BOM.
#>
param(
  [ValidateSet("", "install", "update", "modify", "reinstall", "uninstall")][string]$Mode = "",
  [string]$RepoDir = "$env:USERPROFILE\Documents\mission-control",
  [string]$RepoUrl = "https://github.com/igrant9679/AIOSGV75.git",
  [string]$Branch = "main",
  [string]$Vault = "",
  [switch]$NewNetwork,
  [string]$VaultParent = "",
  [string]$VaultName = "",
  [string]$ProductName = "Mission Control",
  [string]$Label = "",
  [ValidateSet("", "primary", "backup", "workstation")][string]$Role = "",
  [switch]$DryRun,
  [switch]$Yes,
  [switch]$SkipModels,
  [switch]$SkipChatModel,
  [switch]$InstallChatModel,
  [switch]$SkipInkling,
  [switch]$InstallInkling,
  [switch]$SkipOllama,
  [switch]$InstallOllama,
  [string]$Components = "",
  [switch]$InstallCodex,
  [switch]$NoCodex,
  [switch]$InstallHermes,
  [switch]$InstallOpenClaw,
  [switch]$NoCompanions,
  [switch]$NoHermes,
  [switch]$NoOpenClaw,
  [switch]$NoFirewall,
  [switch]$NoLogin,
  [switch]$NoPhone,
  [switch]$NoStart,
  [switch]$RepairOnly
)

$ErrorActionPreference = "Continue"   # native tools write progress to stderr; we check exit codes instead
$script:step = 0
$script:todo = New-Object System.Collections.Generic.List[string]
$script:done = New-Object System.Collections.Generic.List[string]
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$logFile = Join-Path $env:TEMP "mission-control-install-$stamp.log"
try { Start-Transcript -Path $logFile -Force | Out-Null } catch { }

function Section($t) { $script:step++; Write-Host "`n[$script:step] $t" -ForegroundColor Cyan }
function Ok($t)    { Write-Host "    OK   $t" -ForegroundColor Green }
function Info($t)  { Write-Host "    ..   $t" -ForegroundColor Gray }
function Warn($t)  { Write-Host "    !!   $t" -ForegroundColor Yellow }
function Todo($t)  { Warn $t; $script:todo.Add($t) }
function Done($t)  { Ok $t; $script:done.Add($t) }
function Have($cmd) { return [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
# Another product's official installer runs in a PowerShell of its own, never inside this one:
# Hermes's sets $ErrorActionPreference = "Stop", and run here through Invoke-Expression that stayed
# in force, so the next tool that wrote a line to stderr (codex login status: "Logged in using
# ChatGPT") ended this installer before auto-start, the start and the health check (2026-12-15).
# An "exit" in one would end this installer too. The script is fetched as bytes and saved as UTF-8
# with a BOM: openclaw.ai serves its installer as application/octet-stream, which Windows
# PowerShell 5.1 hands back as a byte array that Invoke-Expression refuses, and 5.1 reads a file
# without a BOM in the ANSI code page. Returns the installer's exit code, or -1 if it couldn't run.
function Invoke-OfficialInstaller([string]$url, [string]$name) {
  $raw = Join-Path $env:TEMP "mc-$name-install.download"
  $ps1 = Join-Path $env:TEMP "mc-$name-install.ps1"
  try {
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $raw -ErrorAction Stop
    $text = [IO.File]::ReadAllText($raw, (New-Object System.Text.UTF8Encoding $false))
    [IO.File]::WriteAllText($ps1, $text, (New-Object System.Text.UTF8Encoding $true))
  } catch { Warn "$name installer: couldn't download $url ($($_.Exception.Message))"; return -1 }
  finally { Remove-Item $raw -Force -ErrorAction SilentlyContinue }
  # Start-Process on this console, not "& powershell": nothing is captured, so the installer's own
  # prompts and wizard work as if run by hand, and none of its output becomes this function's result.
  try { $p = Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$ps1`"") -NoNewWindow -Wait -PassThru; $code = $p.ExitCode }
  catch { Warn "$name installer error: $($_.Exception.Message)"; $code = -1 }
  Remove-Item $ps1 -Force -ErrorAction SilentlyContinue
  $script:ErrorActionPreference = "Continue"
  return $code
}
# A native tool's output as plain text, stderr included, whatever $ErrorActionPreference says:
# npm's PowerShell shims (codex.ps1) turn each stderr line into an error record, which is fatal
# under "Stop". Never throws.
function Get-NativeText([scriptblock]$sb) {
  $ErrorActionPreference = "Continue"
  try { return ((& $sb 2>&1 | ForEach-Object { "$_" }) -join "`n") } catch { return "$($_.Exception.Message)" }
}
function Update-SessionPath {
  $m = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $u = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = (@($m, $u, "$env:LOCALAPPDATA\Microsoft\WindowsApps", "$env:USERPROFILE\.local\bin", "$env:APPDATA\npm") | Where-Object { $_ }) -join ';'
}
# winget ships in Microsoft's "App Installer". It can be installed yet not found: its
# folder dropped from PATH, the app-execution alias turned off, or the package not
# registered for this user. Try each fix before giving up.
function Find-Winget {
  if (Have winget) { return $true }
  $alias = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps"
  if (Test-Path (Join-Path $alias "winget.exe")) { $env:Path = "$alias;$env:Path"; if (Have winget) { return $true } }
  try {
    Info "winget not found - re-registering App Installer for this user..."
    Add-AppxPackage -RegisterByFamilyName -MainPackage Microsoft.DesktopAppInstaller_8wekyb3d8bbwe -ErrorAction Stop
    Start-Sleep -Seconds 2
    if (Test-Path (Join-Path $alias "winget.exe")) { $env:Path = "$alias;$env:Path" }
    if (Have winget) { return $true }
  } catch { Info "re-register didn't help: $($_.Exception.Message)" }
  try {
    $pkg = Get-AppxPackage Microsoft.DesktopAppInstaller -ErrorAction Stop | Sort-Object Version -Descending | Select-Object -First 1
    if ($pkg -and $pkg.InstallLocation -and (Test-Path (Join-Path $pkg.InstallLocation "winget.exe"))) {
      $env:Path = "$($pkg.InstallLocation);$env:Path"
      if (Have winget) { try { & winget --version | Out-Null; if ($LASTEXITCODE -eq 0) { return $true } } catch { } }
    }
    if ($pkg) { Info "App Installer $($pkg.Version) is installed, but winget isn't usable from it" }
  } catch { }
  return $false
}
function Ask($question, $default) {
  if ($Yes -or $DryRun) { return $default }
  $hint = if ($default) { " [$default]" } else { "" }
  $a = Read-Host "    $question$hint"
  if ([string]::IsNullOrWhiteSpace($a)) { return $default }
  return $a.Trim()
}
function YesNo($question, [bool]$default) {
  if ($Yes -or $DryRun) { return $default }
  $hint = if ($default) { "(Y/n)" } else { "(y/N)" }
  $a = Read-Host "    $question $hint"
  if ([string]::IsNullOrWhiteSpace($a)) { return $default }
  return ($a -match '^(y|yes)$')
}
function Invoke-Git([string[]]$a) {
  # git writes normal progress to stderr; unwrap PowerShell's error records into plain text
  $out = & git @a 2>&1 | ForEach-Object { if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.Exception.Message } else { "$_" } } | Out-String
  return @{ code = $LASTEXITCODE; out = $out.Trim() }
}
function Get-Fetched {
  # GitHub's newest commits into this clone. Another fetch in the same second (the app's own look at GitHub) can hold the
  # same ref for a moment: tried three times.
  for ($i = 1; ; $i++) {
    $r = Invoke-Git @("fetch", "origin")
    if ($r.code -eq 0 -or $i -ge 3) { return $r }
    Start-Sleep -Seconds 3
  }
}
function Use-Fetched([string]$to) {
  # The branch moves on to what was fetched, only when nothing has to be merged. NOT "git pull": it reads what it fetched
  # back from .git\FETCH_HEAD, a file every other fetch in this folder writes too. Both at once ended Raider18's update
  # with "Cannot fast-forward to multiple branches" (2026-12-31; 34 of 40 tries in a race, this way 0 of 40).
  for ($i = 1; ; $i++) {
    $r = Invoke-Git @("merge", "--ff-only", "refs/remotes/origin/$to")
    if ($r.code -eq 0 -or $i -ge 3 -or $r.out -notmatch "index\.lock") { return $r }
    Start-Sleep -Seconds 3
  }
}
function Move-Blockers($gitOutput) {
  # Hand-copied files from an older install block checkout/pull ("untracked working tree files would be
  # overwritten"). Move exactly those into a backup folder; the official versions replace them.
  if ($gitOutput -notmatch "untracked working tree files would be overwritten") { return 0 }
  $backup = Join-Path (Split-Path $RepoDir -Parent) "mc-untracked-backup-$stamp"
  $files = @(($gitOutput -split "`r?`n") | Where-Object { $_ -match '^\s+\S' } | ForEach-Object { $_.Trim() } | Where-Object { $_ -notmatch '^(Please|Aborting|error:)' })
  $moved = 0
  foreach ($file in $files) {
    $src = Join-Path $RepoDir $file
    if (Test-Path $src) {
      $dest = Join-Path $backup $file
      New-Item -ItemType Directory -Force (Split-Path $dest) | Out-Null
      Move-Item -Force $src $dest
      $moved++
    }
  }
  if ($moved) { Warn "moved $moved hand-copied file(s) to $backup (the official versions replace them)" }
  return $moved
}
# Adds the local chat model to this machine's app as an agent, so it does not also need a trip
# to Settings. One Node script does it for both installers (scripts\register-local-model.mjs):
# data\registry.json is the file that holds API keys, so it is only ever parsed and re-written
# whole, never patched as text. Safe to run again: it does nothing when the model is already there.
function Register-ChatModel {
  $manual = "to use $ChatModel in $ProductName, add it in Settings -> LLM Connections (base URL http://localhost:11434/v1, model $ChatModel, no key)"
  $script = Join-Path $RepoDir "scripts\register-local-model.mjs"
  if (-not (Test-Path $script)) {
    if ($DryRun) { Warn "would add $ChatModel to $ProductName as a local agent" } else { Todo $manual }
    return
  }
  if (-not (Have node)) { Todo $manual; return }
  $a = @($script, $ChatModel); if ($DryRun) { $a += "--dry-run" }
  $out = (& node @a | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) { Todo "$ChatModel is pulled but was not added to $ProductName ($out) - $manual"; return }
  if ($out -match '^already') { Ok "$ChatModel - $out" }
  elseif ($DryRun) { Warn "$ChatModel - $out" }
  else { Done "$ChatModel - $out" }
}
# inkling-2-mini: its own entry (never replaces the chat model: --add), and the model this machine
# uses for routine work and lends to the others ("local" in data\worker-models.json: --prefer).
function Register-Inkling {
  $manual = "to use $InklingModel in $ProductName, add it in Settings -> LLM Connections (base URL http://localhost:11434/v1, model $InklingModel, no key) and put { `"local`": `"$InklingModel`" } in data\worker-models.json"
  $script = Join-Path $RepoDir "scripts\register-local-model.mjs"
  if (-not (Test-Path $script) -or -not (Have node)) {
    if ($DryRun) { Warn "would add $InklingModel to $ProductName as the routine-work model" } else { Todo $manual }
    return
  }
  $a = @($script, $InklingModel, "--add", "--prefer"); if ($DryRun) { $a += "--dry-run" }
  $out = (& node @a | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) { Todo "$InklingModel is pulled but was not added to $ProductName ($out) - $manual"; return }
  if ($out -match '^already.*already') { Ok "$InklingModel - $out" }
  elseif ($DryRun) { Warn "$InklingModel - $out" }
  else { Done "$InklingModel - $out" }
}
function Winget-Install($id, $name) {
  if ($DryRun) { Warn "would install $name ($id) via winget"; return }
  Info "installing $name ($id)..."
  winget install --id $id -e --source winget --accept-package-agreements --accept-source-agreements --silent | Out-Host
  Update-SessionPath
}

# A renamed product installs to its own folder (Documents\agentic-operations-control), unless
# this machine already has the app in the classic folder - then that copy is updated in place.
$branded = $ProductName -and $ProductName -ne "Mission Control"
if ($branded -and -not $PSBoundParameters.ContainsKey('RepoDir')) {
  $slug = ($ProductName.ToLower() -replace '[^a-z0-9]+', '-').Trim('-')
  $brandDir = Join-Path "$env:USERPROFILE\Documents" $slug
  $classic = Join-Path "$env:USERPROFILE\Documents" "mission-control"
  if ((Test-Path (Join-Path $classic "package.json")) -and -not (Test-Path (Join-Path $brandDir "package.json"))) { $RepoDir = $classic } else { $RepoDir = $brandDir }
}
try { $Host.UI.RawUI.WindowTitle = "$ProductName Setup" } catch { }

# If this script sits next to server.cmd, we're already inside a clone.
$here = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
if (-not $PSBoundParameters.ContainsKey('RepoDir') -and (Test-Path (Join-Path $here "server.cmd"))) { $RepoDir = $here }
Update-SessionPath

# ---- shared paths + state (used across steps, so any step can be skipped) ----
# Work from TEMP so this window never holds the app folder open (reinstall/uninstall move or delete it).
Set-Location $env:TEMP
$script:later = New-Object System.Collections.Generic.List[string]
$script:createdNetwork = $false   # set when this run creates a brand-new vault (= a new network)
$useOllama = -not $SkipOllama
$envFile = Join-Path $RepoDir ".env.local"
$clusterFile = Join-Path $RepoDir "data\cluster.json"
$pauseFile = Join-Path $RepoDir "data\watchdog.pause"
$startupDir = [Environment]::GetFolderPath('Startup')
$vbs = Join-Path $startupDir 'Mission Control Server.vbs'
$server = Join-Path $RepoDir 'server.cmd'
$WatchdogTask = 'Mission Control Watchdog'
$ServerTask = 'Mission Control Server'   # the server runs in it; the watchdog makes and starts it (rule 309)
$PeerRule = 'Mission Control LAN link'
function Test-ClockAuto {
  # "Set time automatically" = Windows Time syncing from NTP (or from the domain). Readable without admin.
  try { return (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\W32Time\Parameters' -ErrorAction Stop).Type -in @('NTP', 'NT5DS', 'AllSync') } catch { return $true }
}
function Set-PeerFirewall {
  # The steps that need an administrator, in ONE approval (scripts\admin-fixes.ps1, the same script Health's
  # "Fix with administrator approval" button runs): the LAN link's firewall rule (machines on the same LAN talk
  # directly on TCP 3101; the app stays on 127.0.0.1:3000) and the clock (automatic time + a sync now: a clock a
  # few minutes off makes a running machine look off to the others).
  if ($DryRun) { Warn "would allow TCP 3101 in Windows Firewall (private/domain networks) and turn on automatic time"; return }
  $needRule = -not $NoFirewall -and -not (Get-NetFirewallRule -DisplayName $PeerRule -ErrorAction SilentlyContinue)
  $needClock = -not (Test-ClockAuto)
  if (-not $needRule -and -not $needClock) {
    if ($NoFirewall) { Info "LAN link: firewall rule not selected - other machines reach this one through OneDrive only" } else { Ok "LAN link: firewall rule present" }
    Ok "Clock: set time automatically is on"
    return
  }
  $script = Join-Path $RepoDir 'scripts\admin-fixes.ps1'
  $add = "New-NetFirewallRule -DisplayName '$PeerRule' -Direction Inbound -Protocol TCP -LocalPort 3101 -Action Allow -Profile Domain,Private"
  $args2 = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$script`"")
  if ($NoFirewall) { $args2 += "-NoFirewall" }
  $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not (Test-Path $script)) {
    # an older copy of the app: the firewall rule alone, as before
    $args2 = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", $add)
    if (-not $needRule) { return }
  }
  if (-not $admin) {
    # Not elevated (the normal case): only these steps need administrator rights, so ask Windows for them just
    # here. Everything else keeps running as you, in your profile.
    $what = @(); if ($needRule) { $what += "let your other machines reach this one on port 3101" }; if ($needClock) { $what += "set the clock to sync automatically" }
    Info "Windows will ask for permission to $($what -join ' and ')"
    if (-not $script:firewallChosen -and -not (YesNo "Do that now?" $true)) { Todo "Later: $productName -> Health -> Fix with administrator approval (or run this installer again: Modify -> Auto-start)"; return }
  }
  try {
    if ($admin) { & powershell.exe @args2 | Out-Null }
    else { Start-Process -FilePath "powershell.exe" -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList $args2 | Out-Null }
  } catch { }
  if ($needRule) {
    if (Get-NetFirewallRule -DisplayName $PeerRule -ErrorAction SilentlyContinue) { Done "LAN link: allowed TCP 3101 on private/work networks" }
    else { Todo "LAN link: the firewall rule wasn't added (permission declined?). Later: Health -> Fix with administrator approval, or in an administrator PowerShell: $add" }
  }
  if ($needClock) {
    if (Test-ClockAuto) { Done "Clock: set time automatically is on, and synced" }
    else { Todo "Clock: not set to sync automatically. Later: Health -> Fix with administrator approval" }
  }
}
function Read-EnvValue($key) {
  if (-not (Test-Path $envFile)) { return $null }
  $line = Get-Content $envFile | Where-Object { $_ -match "^\s*$key\s*=" } | Select-Object -First 1
  if ($line) { return ($line -replace "^\s*$key\s*=\s*", '').Trim('"', ' ') }
  return $null
}
function Test-Vault($p) {
  # String concat, not Join-Path: Join-Path throws when the path's drive doesn't exist
  # on this machine (e.g. a .env.local copied from a PC that has a D: drive).
  if (-not $p) { return $false }
  try { return [bool](Test-Path -LiteralPath ($p.TrimEnd('\', '/') + '\Agentic OS') -ErrorAction Stop) } catch { return $false }
}
$current = Read-EnvValue "VAULT_DIR"
$vaultDir = $Vault
if (-not $vaultDir -and -not $NewNetwork -and (Test-Vault $current)) { $vaultDir = $current }
$script:envBackedUp = $false
function Set-EnvKey($key, $value) {
  # Set KEY=value in .env.local: replace an existing (or commented-out) line, else append. Backs up once.
  if ($DryRun -or -not (Test-Path $envFile)) { return }
  $lines = @(Get-Content $envFile)
  $active = $lines | Where-Object { $_ -match "^\s*$key\s*=" } | Select-Object -First 1
  if ($active -and ($active -replace "^\s*$key\s*=\s*", '').Trim('"', ' ') -eq $value) { return }
  if (-not $script:envBackedUp) { Copy-Item $envFile "$envFile.bak-$stamp"; $script:envBackedUp = $true }
  $replaced = $false
  $lines = $lines | ForEach-Object {
    if (-not $replaced -and ($_ -match "^\s*$key\s*=" -or $_ -match "^\s*#\s*$key\s*=")) { $replaced = $true; "$key=$value" } else { $_ }
  }
  if (-not $replaced) { $lines = @($lines) + "$key=$value" }
  Set-Content -Path $envFile -Value $lines -Encoding UTF8
  Info "set $key in .env.local"
}
function Stop-MissionControl {
  Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
}
function Read-ClusterConfig {
  if (Test-Path $clusterFile) { try { return Get-Content $clusterFile -Raw | ConvertFrom-Json } catch { } }
  return $null
}

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  $ProductName - Windows installer" -ForegroundColor Cyan
Write-Host "  folder:  $RepoDir" -ForegroundColor Cyan
Write-Host "  log:     $logFile" -ForegroundColor Cyan
if ($DryRun) { Write-Host "  DRY RUN - nothing will be installed or changed" -ForegroundColor Yellow }
Write-Host "==================================================" -ForegroundColor Cyan

# ---- what to do -------------------------------------------------------------
$installed = Test-Path (Join-Path $RepoDir "package.json")
if ($Mode -eq "update") { $Mode = "install" }
if (-not $Mode) {
  if (-not $installed -or $Yes -or $DryRun) { $Mode = "install" }
  else {
    $cfg0 = Read-ClusterConfig
    $who = if ($cfg0 -and $cfg0.label) { " as '$($cfg0.label)' ($($cfg0.role))" } else { "" }
    Write-Host "`n$ProductName is already installed here$who." -ForegroundColor White
    Write-Host "  1  Update / repair   (latest code, fix problems, re-check everything)"
    Write-Host "  2  Modify            (name/role, vault, Codex/Hermes/OpenClaw/models, sign-ins, auto-start)"
    Write-Host "  3  Reinstall         (fresh copy of the app; keeps your settings and keys)"
    Write-Host "  4  Uninstall"
    $choice = Read-Host "Choose 1-4 [1]"
    $Mode = switch ($choice.Trim()) { "2" { "modify" } "3" { "reinstall" } "4" { "uninstall" } default { "install" } }
  }
}
Write-Host "`nMode: $Mode" -ForegroundColor White

# Modify: pick what to change; everything else is left alone.
$sel = @{}
if ($Mode -eq "modify") {
  Write-Host "`nWhat do you want to change? (comma-separated, e.g. 1,4)" -ForegroundColor White
  Write-Host "  1  Machine name / role in the machine group"
  Write-Host "  2  Vault folder (VAULT_DIR)"
  Write-Host "  3  Tools: Codex CLI, Ollama + local models"
  Write-Host "  4  Companions: Hermes, OpenClaw"
  Write-Host "  5  Sign-ins (Claude Code, Codex)"
  Write-Host "  6  Auto-start at login + watchdog (on/off)"
  Write-Host "  7  Update the code too"
  Write-Host "  8  Phone access (use the app from your phone over the LAN, with a PIN)"
  $picks = if ($Yes -or $DryRun) { "1,2,3,4,5,6" } else { Read-Host "Change" }
  foreach ($p in ($picks -split '[,\s]+' | Where-Object { $_ })) {
    switch ($p) { "1" { $sel.group = $true } "2" { $sel.vault = $true } "3" { $sel.tools = $true } "4" { $sel.companions = $true } "5" { $sel.signin = $true } "6" { $sel.autostart = $true } "7" { $sel.app = $true } "8" { $sel.phone = $true } }
  }
  if ($sel.Count -eq 0) { Write-Host "Nothing selected - no changes made." -ForegroundColor Yellow; try { Stop-Transcript | Out-Null } catch { }; exit 0 }
  if ($sel.vault) { $vaultDir = $Vault }          # re-detect / re-ask
}
# Install / update / reinstall: choose the optional parts up front (one checklist),
# so the steps below don't ask about each one. Already-installed items are kept.
# The local chat model is the one heavy optional download (the search model is
# 0.3 GB and worth having everywhere). It is offered on every machine, but only
# pre-ticked where it will run well: a GPU with enough memory to hold it.
$ChatModel = 'gpt-oss:20b'
$ChatModelGB = 14
$ChatModelNeedsGpuGB = 16
function Get-GpuMemoryGB {
  try {
    $o = & nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits 2>$null
    if ($LASTEXITCODE -eq 0 -and $o) {
      $mib = ($o | ForEach-Object { [int]("$_".Trim()) } | Measure-Object -Maximum).Maximum
      return [int][math]::Round($mib / 1024)
    }
  } catch { }
  return 0
}
$GpuGB = Get-GpuMemoryGB
$ChatModelFits = $GpuGB -ge $ChatModelNeedsGpuGB
$ChatModelNote = if ($ChatModelFits) { "this PC: $GpuGB GB GPU, a good fit" } elseif ($GpuGB -gt 0) { "this PC: $GpuGB GB GPU, too small to run it well - leave off" } else { "this PC: no NVIDIA GPU found, it would be very slow - leave off" }
# inkling-2-mini: the model for routine work (project runs give it their smallest text tasks, and
# other machines in the group can send it theirs). 18 GB on disk. It must fit on the GPU to be quick,
# and loading it takes about 1.4x its size in memory even then (measured with gpt-oss:20b on a PC
# with a 24 GB GPU: commit went from 69% to 94%), which the app checks before every load. So it is
# offered everywhere and pre-ticked only on a big machine: 24 GB+ GPU and 96 GB+ of RAM. (A "64 GB"
# PC reports about 63 here, and Raider18, one of those, could not load it while busy.)
$InklingModel = 'inkling-2-mini'
$InklingGB = 18
$RamGB = 0
try { $RamGB = [int][math]::Round((Get-CimInstance Win32_ComputerSystem -ErrorAction Stop).TotalPhysicalMemory / 1GB) } catch { }
$InklingFits = ($GpuGB -ge 24) -and ($RamGB -ge 90)
$InklingNote = if ($InklingFits) { "this PC: $GpuGB GB GPU, $RamGB GB RAM - a good fit" } elseif ($GpuGB -lt 24) { "this PC: " + $(if ($GpuGB) { "$GpuGB GB GPU" } else { "no NVIDIA GPU" }) + " - it needs 24 GB to run well; leave off" } elseif ($RamGB -ge 60) { "this PC: $GpuGB GB GPU, $RamGB GB RAM - it loads only when about 31 GB is free (the app checks first), so only if this PC is mostly idle" } else { "this PC: $RamGB GB RAM - too little to load it; leave off" }
$script:inklingDecided = $false
$script:chatModelDecided = $false          # true once the checklist below has settled it
$script:skipAllModels = [bool]$SkipModels  # -SkipModels on the command line means "no local models at all"

if ($Mode -in @("install", "reinstall") -and -not $RepairOnly) {
  $items = [ordered]@{
    ollama   = @{ label = "Ollama - free local AI models + smarter vault search (~2.3 GB; best on the primary machine)"; have = [bool](Have ollama); on = $false }
    models   = @{ label = "Search model for Ollama (nomic-embed-text, 0.3 GB) - smarter vault search"; have = $false; on = $false }
    chatmodel = @{ label = "Local chat model ($ChatModel, $ChatModelGB GB download) - a free worker that runs on this PC ($ChatModelNote)"; have = $false; on = $false }
    inkling  = @{ label = "Routine-work model ($InklingModel, $InklingGB GB download) - does low-complexity tasks for free, here and for your other machines ($InklingNote)"; have = $false; on = $false }
    codex    = @{ label = "Codex CLI - ChatGPT/Codex jobs on this machine (your ChatGPT subscription)"; have = [bool](Have codex); on = $false }
    hermes   = @{ label = "Hermes - goal mode + Control Room (~5-10 min, downloads Python)"; have = [bool](Test-Path (Join-Path $env:LOCALAPPDATA "hermes\hermes-agent\venv\Scripts\hermes.exe")) -or [bool](Get-Command hermes -ErrorAction SilentlyContinue); on = $false }
    openclaw = @{ label = "OpenClaw - Telegram gateway + approvals (primary machine only)"; have = [bool](Have openclaw); on = $false }
    firewall = @{ label = "LAN link - let your other machines reach this one (firewall rule, port 3101)"; have = [bool](Get-NetFirewallRule -DisplayName $PeerRule -ErrorAction SilentlyContinue); on = $true }
  }
  if ($items.ollama.have) { $items.models.on = $true; $items.chatmodel.on = $ChatModelFits; $items.inkling.on = $InklingFits }
  # flags given on the command line win over the defaults
  if ($InstallOllama) { $items.ollama.on = $true; $items.models.on = $true; $items.chatmodel.on = $ChatModelFits; $items.inkling.on = $InklingFits }
  if ($SkipOllama) { $items.ollama.on = $false; $items.models.on = $false; $items.chatmodel.on = $false; $items.inkling.on = $false }
  if ($SkipModels) { $items.models.on = $false; $items.chatmodel.on = $false; $items.inkling.on = $false }
  if ($SkipInkling) { $items.inkling.on = $false }
  if ($InstallInkling) { $items.inkling.on = $true; if (-not $items.ollama.have) { $items.ollama.on = $true }; $items.models.on = $true }
  if ($SkipChatModel) { $items.chatmodel.on = $false }
  if ($InstallChatModel) { $items.chatmodel.on = $true; if (-not $items.ollama.have) { $items.ollama.on = $true }; $items.models.on = $true }
  if ($InstallCodex) { $items.codex.on = $true }
  if ($InstallHermes) { $items.hermes.on = $true }
  if ($InstallOpenClaw) { $items.openclaw.on = $true }
  if ($NoFirewall) { $items.firewall.on = $false }
  if ($Components) {
    foreach ($k in @($items.Keys)) { $items[$k].on = $false }
    foreach ($c in ($Components.ToLower() -split '[,\s]+' | Where-Object { $_ -and $_ -ne "none" })) {
      if ($items.Contains($c)) { $items[$c].on = $true } else { Warn "-Components: unknown item '$c' (use ollama, models, chatmodel, inkling, codex, hermes, openclaw, firewall)" }
    }
  } elseif (-not ($Yes -or $DryRun)) {
    $keys = @($items.Keys)
    while ($true) {
      Write-Host ""
      Write-Host "Choose what to install" -ForegroundColor White
      Write-Host "  Always installed: Git, Node.js, the $ProductName app, Claude Code CLI, auto-start" -ForegroundColor DarkGray
      for ($i = 0; $i -lt $keys.Count; $i++) {
        $it = $items[$keys[$i]]
        if ($it.have -and $keys[$i] -notin @("models", "chatmodel", "inkling")) { Write-Host ("   [*] {0}  {1}  (already installed - kept)" -f ($i + 1), $it.label) -ForegroundColor DarkGray; continue }
        $box = if ($it.on) { "[x]" } else { "[ ]" }
        Write-Host ("   {0} {1}  {2}" -f $box, ($i + 1), $it.label) -ForegroundColor $(if ($it.on) { "Green" } else { "Gray" })
      }
      $t = Read-Host "Type numbers to turn items on/off (e.g. 1 3), or press Enter to continue"
      if (-not $t.Trim()) { break }
      foreach ($n in ($t -split '[,\s]+' | Where-Object { $_ -match '^\d+$' })) {
        $i = [int]$n - 1
        if ($i -lt 0 -or $i -ge $keys.Count) { continue }
        $k = $keys[$i]
        if ($items[$k].have -and $k -notin @("models", "chatmodel", "inkling")) { continue }
        $items[$k].on = -not $items[$k].on
        if ($k -eq "ollama" -and $items.ollama.on) { $items.models.on = $true; $items.chatmodel.on = $ChatModelFits; $items.inkling.on = $InklingFits }
        # the routine-work model needs Ollama too
        if ($k -eq "inkling" -and $items.inkling.on -and -not $items.ollama.have) { $items.ollama.on = $true; $items.models.on = $true }
        # the chat model needs Ollama: ticking it brings Ollama along
        if ($k -eq "chatmodel" -and $items.chatmodel.on -and -not $items.ollama.have) { $items.ollama.on = $true; $items.models.on = $true }
      }
    }
  }
  # apply: the steps below read these switches and stop asking
  $SkipOllama = -not ($items.ollama.on -or $items.ollama.have); $InstallOllama = $items.ollama.on
  $useOllama = -not $SkipOllama
  $SkipModels = -not $items.models.on
  $SkipChatModel = -not $items.chatmodel.on; $script:chatModelDecided = $true
  $SkipInkling = -not $items.inkling.on; $script:inklingDecided = $true
  $NoCodex = -not ($items.codex.on -or $items.codex.have); $InstallCodex = $items.codex.on
  $NoHermes = -not $items.hermes.on; $InstallHermes = $items.hermes.on
  $NoOpenClaw = -not $items.openclaw.on; $InstallOpenClaw = $items.openclaw.on
  $NoFirewall = -not $items.firewall.on; $script:firewallChosen = $items.firewall.on
  $picked = @($items.Keys | Where-Object { $items[$_].on -and -not ($items[$_].have -and $_ -notin @("models", "chatmodel", "inkling")) })
  Info ("optional items: " + $(if ($picked.Count) { $picked -join ", " } else { "none" }) + " (re-run the installer -> Modify to add more later)")
}

function Should($area) {
  if ($RepairOnly) { return ($area -eq "app") }   # repair-only touches nothing but the code
  if ($Mode -ne "modify") { return $true }
  if ($area -eq "start") { return $true }        # restart so changes apply
  return [bool]$sel[$area]
}

# ---- uninstall ----------------------------------------------------------------
function Invoke-Uninstall {
  Section "Uninstall $ProductName"
  if (-not (Test-Path $RepoDir)) { Warn "nothing installed at $RepoDir"; return }
  $cfg = Read-ClusterConfig
  Write-Host "    This stops $ProductName, removes its auto-start and watchdog, and deletes $RepoDir." -ForegroundColor White
  Write-Host "    Your vault, Claude Code, Git and Node stay. You'll be offered a backup of your settings first." -ForegroundColor White
  if (-not $Yes -and -not $DryRun) {
    $c = Read-Host "    Type UNINSTALL to continue"
    if ($c -cne "UNINSTALL") { Warn "cancelled - nothing changed"; return }
  }
  if ($DryRun) { Warn "would stop the server, remove the login launcher + watchdog task, offer to leave the group, back up data\ + .env.local, and delete $RepoDir"; return }

  Stop-MissionControl
  if (Test-Path $vbs) { Remove-Item $vbs -Force; Done "removed start-at-login" }
  if (Get-ScheduledTask -TaskName $WatchdogTask -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $WatchdogTask -Confirm:$false; Done "removed the watchdog task" }
  if (Get-ScheduledTask -TaskName $ServerTask -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $ServerTask -Confirm:$false; Done "removed the server's own task" }
  if (Get-NetFirewallRule -DisplayName $PeerRule -ErrorAction SilentlyContinue) { Remove-NetFirewallRule -DisplayName $PeerRule -ErrorAction SilentlyContinue; Done "removed the LAN firewall rule" }

  # Leave the machine group (only this machine's own files in the vault)
  if ($cfg -and $cfg.enabled -and $vaultDir) {
    if (YesNo "Remove this machine from the machine group (Fleet, Health)?" $true) {
      $cl = Join-Path $vaultDir "Agentic OS\Cluster"
      foreach ($sub in @("nodes", "health", "sessions")) {
        $f = Join-Path $cl "$sub\$($env:COMPUTERNAME).json"
        if (Test-Path $f) { Remove-Item $f -Force }
      }
      Done "left the machine group"
      $name = if ($cfg.label) { $cfg.label } else { $env:COMPUTERNAME }
      if (YesNo "Also delete this machine's shared conversations and tool-memory copies from the vault?" $false) {
        foreach ($d in @("Agentic OS\Sessions\$name", "Agentic OS\Tool Memory\$name")) {
          $p = Join-Path $vaultDir $d
          if (Test-Path $p) { Remove-Item $p -Recurse -Force }
        }
        Done "deleted this machine's shared conversations and tool memory"
      }
    }
  }

  # Back up settings + keys before the folder goes
  $bk = Join-Path (Split-Path $RepoDir -Parent) "mission-control-backup-$stamp"
  if (YesNo "Keep a backup of your settings and API keys (data\ and .env.local) in $bk ?" $true) {
    New-Item -ItemType Directory -Force $bk | Out-Null
    foreach ($keep in @("data", ".env.local")) { $src = Join-Path $RepoDir $keep; if (Test-Path $src) { Copy-Item $src (Join-Path $bk $keep) -Recurse -Force } }
    Done "backup saved to $bk (it contains API keys - keep it private)"
  }
  Remove-Item $RepoDir -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path $RepoDir) { Todo "couldn't delete everything in $RepoDir (a file is in use) - close any window open there and delete the folder" }
  else { Done "deleted $RepoDir" }

  # Optional: tools that were installed for it
  if ((Have codex) -and (YesNo "Also uninstall the Codex CLI?" $false)) { & npm uninstall -g @openai/codex | Out-Host; Done "Codex CLI removed" }
  if ((Have ollama) -and (YesNo "Also uninstall Ollama and its local models?" $false)) { winget uninstall --id Ollama.Ollama -e --silent | Out-Host; Done "Ollama removed" }
  if (Have openclaw) { $script:later.Add("OpenClaw is still installed - to remove it see https://docs.openclaw.ai/install (stop its gateway first: openclaw gateway stop)") }
  if (Find-HermesQuick) { $script:later.Add("Hermes is still installed - to remove it see https://hermes-agent.nousresearch.com/docs/getting-started/installation") }
  $script:later.Add("Left in place on purpose: your vault, Claude Code, Git and Node.js (other tools may use them).")
}
function Find-HermesQuick { return (Test-Path (Join-Path $env:LOCALAPPDATA "hermes\hermes-agent\venv\Scripts\hermes.exe")) -or (Have hermes) }

if ($Mode -eq "uninstall") {
  Invoke-Uninstall
  Write-Host "`n==================================================" -ForegroundColor Green
  Write-Host "  Uninstall finished." -ForegroundColor Green
  Write-Host "==================================================" -ForegroundColor Green
  foreach ($t in $script:todo) { Write-Host "  * $t" -ForegroundColor Yellow }
  foreach ($t in $script:later) { Write-Host "  - $t" -ForegroundColor Gray }
  Write-Host "  Log: $logFile" -ForegroundColor Gray
  try { Stop-Transcript | Out-Null } catch { }
  exit 0
}

# Reinstall: move the current app aside (the clone step below copies data\ and .env.local back).
if ($Mode -eq "reinstall" -and (Test-Path $RepoDir)) {
  $old = "$RepoDir.old-$stamp"
  if ($DryRun) { Warn "would move $RepoDir to $old and install a fresh copy (keeping data\ and .env.local)" }
  else {
    Stop-MissionControl
    Start-Sleep -Seconds 2
    try { Move-Item $RepoDir $old -ErrorAction Stop; Info "moved the old install to $old" }
    catch { Write-Host "Couldn't move $RepoDir (a file is in use - close windows and editors open there): $($_.Exception.Message)" -ForegroundColor Red; try { Stop-Transcript | Out-Null } catch { }; exit 1 }
  }
}

# ---- 1. Windows + winget --------------------------------------------------
do { if (-not (Should "prereqs")) { break }
Section "Windows + package manager"
if ([Environment]::OSVersion.Platform -ne "Win32NT") { Write-Host "This installer is for Windows." -ForegroundColor Red; exit 1 }
Ok "Windows $([Environment]::OSVersion.Version)"
if (Find-Winget) { Ok "winget present ($((Get-Command winget).Source))" }
else {
  Todo "winget can't be started, even though App Installer may be installed. Fix, then run this installer again:"
  Write-Host "    1. Settings > Apps > Advanced app settings > App execution aliases: turn ON 'Windows Package Manager Client' (winget.exe)." -ForegroundColor Yellow
  Write-Host "    2. Microsoft Store > Library > Get updates (App Installer must be up to date)." -ForegroundColor Yellow
  Write-Host "       Store page: press Win+R, paste  ms-windows-store://pdp/?productid=9NBLGGH4NNS1" -ForegroundColor Yellow
  Write-Host "    3. Open a NEW PowerShell window and check that 'winget --version' prints a version." -ForegroundColor Yellow
  Write-Host "    (Run this installer as your normal user, not 'Run as administrator' under another account.)" -ForegroundColor Yellow
  if (-not $DryRun) { try { Stop-Transcript | Out-Null } catch { }; Read-Host "Press Enter to close"; exit 1 }
}

} while ($false)

# ---- 2. Git ---------------------------------------------------------------
do { if (-not (Should "prereqs")) { break }
Section "Git"
if (Have git) { Ok "git $((& git --version) -replace 'git version ','')" }
else { Winget-Install "Git.Git" "Git"; if (Have git) { Done "Git installed" } elseif (-not $DryRun) { Todo "Git didn't land on PATH - open a NEW PowerShell window and run the installer again." } }

} while ($false)

# ---- 3. Node.js -----------------------------------------------------------
do { if (-not (Should "prereqs")) { break }
Section "Node.js (22.15 or newer)"
function NodeVersion { if (Have node) { return [version](((& node --version) -replace '^v', '').Trim()) } return $null }
$nv = NodeVersion
if (-not $nv) { Winget-Install "OpenJS.NodeJS.LTS" "Node.js LTS"; $nv = NodeVersion }
elseif ($nv -lt [version]"22.15.0") {
  Warn "Node $nv is too old (reading Codex session files needs 22.15+)"
  if (-not $DryRun) {
    Info "upgrading Node.js LTS..."
    winget upgrade --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements --silent | Out-Host
    if ($LASTEXITCODE -ne 0) { winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements --silent --force | Out-Host }
    Update-SessionPath; $nv = NodeVersion
  }
}
if ($nv -and $nv -ge [version]"22.15.0") { Ok "Node $nv" }
elseif (-not $DryRun) { Todo "Node.js 22.15+ isn't available yet - open a NEW PowerShell window and run the installer again." }

} while ($false)

# ---- 4. Ollama ------------------------------------------------------------
do { if (-not (Should "tools")) { break }
Section "Ollama (free local models + vault search embeddings)"
if ($SkipOllama) { Info "skipped (-SkipOllama)" }
elseif (Have ollama) { Ok "ollama present" }
elseif ($InstallOllama -or (YesNo "Install Ollama? Recommended - powers semantic vault search and free local models." $true)) {
  Winget-Install "Ollama.Ollama" "Ollama"; if (Have ollama) { Done "Ollama installed" }
} else { $useOllama = $false; Info "skipped" }

} while ($false)

# ---- 5. The app: clone or repair ------------------------------------------
do { if (-not (Should "app")) { break }
Section "$ProductName app"
$isRepo = Test-Path (Join-Path $RepoDir ".git")
if (-not $isRepo -and (Test-Path $RepoDir) -and (Get-ChildItem $RepoDir -Force -ErrorAction SilentlyContinue | Select-Object -First 1)) {
  # A copied (non-git) install: keep its settings, replace the code with a real clone.
  $old = "$RepoDir.old-$stamp"
  if ($DryRun) { Warn "folder exists but isn't a git clone - would move it to $old, clone fresh, and carry over data\ and .env.local" }
  else {
    Warn "folder exists but isn't a git clone - moving it to $old and cloning fresh (data\ and .env.local are carried over)"
    Move-Item $RepoDir $old
  }
}
if (-not (Test-Path (Join-Path $RepoDir ".git"))) {
  if ($DryRun) { Warn "would clone $RepoUrl -> $RepoDir" }
  else {
    Info "cloning $RepoUrl ..."
    & git clone --branch $Branch $RepoUrl $RepoDir | Out-Host
    if ($LASTEXITCODE -ne 0) { Write-Host "git clone failed - check your internet connection and run again." -ForegroundColor Red; try { Stop-Transcript | Out-Null } catch { }; Read-Host "Press Enter to close"; exit 1 }
    if ($old -and (Test-Path $old)) {
      foreach ($keep in @("data", ".env.local")) {
        $src = Join-Path $old $keep
        if (Test-Path $src) { Copy-Item $src (Join-Path $RepoDir $keep) -Recurse -Force; Info "carried over $keep" }
      }
    }
    Done "cloned into $RepoDir"
  }
} else {
  Ok "clone exists at $RepoDir"
  if (-not $DryRun) {
    Push-Location $RepoDir
    # GitHub link
    $r = Invoke-Git @("remote", "get-url", "origin")
    if ($r.code -ne 0) { Invoke-Git @("remote", "add", "origin", $RepoUrl) | Out-Null; Info "added the GitHub remote (origin)" }
    $got = Get-Fetched
    if ($got.code -ne 0) { Warn "git fetch failed: $($got.out)" }
    # On the right branch, linked to GitHub
    $cur = (Invoke-Git @("branch", "--show-current")).out
    if ($cur -ne $Branch) {
      $hasLocal = (Invoke-Git @("rev-parse", "--verify", "--quiet", "refs/heads/$Branch")).code -eq 0
      $args1 = if ($hasLocal) { @("checkout", $Branch) } else { @("checkout", "-b", $Branch, "origin/$Branch") }
      $r = Invoke-Git $args1
      if ($r.code -ne 0 -and (Move-Blockers $r.out) -gt 0) { $r = Invoke-Git $args1 }
      if ($r.code -eq 0) { Info "switched from '$cur' to '$Branch'" } else { Todo "couldn't switch to '$Branch' (local changes?): $($r.out)" }
    }
    Invoke-Git @("branch", "--set-upstream-to=origin/$Branch", $Branch) | Out-Null
    # Move on to it; move aside untracked files that block it (hand-copied files from an older install)
    $r = Use-Fetched $Branch
    if ($r.code -ne 0 -and (Move-Blockers $r.out) -gt 0) { $r = Use-Fetched $Branch }
    if ($got.code -ne 0) { Todo "couldn't get the newest code from GitHub - check the internet connection, then run the installer again. Details: $($got.out)" }
    elseif ($r.code -eq 0) { Done "code is up to date ($((Invoke-Git @('log','-1','--format=%h %s')).out))" }
    else { Todo "the newest code couldn't be put in place - run 'git status' in $RepoDir and fix what it reports, then run the installer again. Details: $($r.out)" }
    Pop-Location
  }
}
if ($RepairOnly) {
  Write-Host "`n-RepairOnly: code repaired/updated; nothing else changed." -ForegroundColor Green
  foreach ($t in $script:todo) { Write-Host "  * $t" -ForegroundColor Yellow }
  try { Stop-Transcript | Out-Null } catch { }
  if ($script:todo.Count) { exit 1 } else { exit 0 }
}

} while ($false)

# ---- 6. Dependencies + build ----------------------------------------------
do { if (-not (Should "app")) { break }
Section "Dependencies + build"
if ($DryRun) { Warn "would stop a running $ProductName on port 3000, run npm install + npm run build, then restart it" }
elseif (Test-Path (Join-Path $RepoDir "package.json")) {
  Push-Location $RepoDir
  # Pause the watchdog and stop the server so the build can replace its files.
  New-Item -ItemType Directory -Force (Join-Path $RepoDir "data") | Out-Null
  Set-Content -Path $pauseFile -Value "installer" -Encoding Ascii
  Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
  Info "npm install (a few minutes the first time)..."
  & npm install --no-audit --no-fund | Out-Host
  if ($LASTEXITCODE -ne 0) { Todo "npm install failed - see the log: $logFile" }
  else {
    Info "npm run build..."
    & npm run build | Out-Host
    if ($LASTEXITCODE -eq 0) { Done "app built" } else { Todo "build failed - see the log: $logFile" }
  }
  Pop-Location
} else { Todo "app folder has no package.json - the clone step didn't complete" }

} while ($false)

# ---- 7. Local models ------------------------------------------------------
do { if (-not (Should "tools")) { break }
Section "Local models (search model + optional chat and routine-work models)"
if (-not $useOllama) { Info "skipped" }
elseif (Have ollama) {
  $have = (& ollama list 2>$null) | Out-String
  # The chat model: a $ChatModelGB GB download that wants a capable GPU. The checklist decides it on
  # an install; in Modify (no checklist) it is asked here, with the default this PC's GPU suggests.
  if ($have -match [regex]::Escape($ChatModel)) { Ok "$ChatModel already pulled"; Register-ChatModel }
  else {
    $want = $false
    if ($InstallChatModel) { $want = $true }
    elseif ($SkipChatModel -or ($script:skipAllModels -and -not $script:chatModelDecided)) { $want = $false }
    elseif ($script:chatModelDecided) { $want = $true }
    else { $want = YesNo "Pull the local chat model $ChatModel? $ChatModelGB GB download ($ChatModelNote)." $ChatModelFits }
    if ($want -and $DryRun) { Warn "would pull $ChatModel ($ChatModelGB GB) and add it to $ProductName as a local agent" }
    elseif ($want) {
      Info "pulling $ChatModel ($ChatModelGB GB - this takes a while)..."; & ollama pull $ChatModel | Out-Host
      if ($LASTEXITCODE -eq 0) { Done "pulled $ChatModel"; Register-ChatModel } else { Todo "couldn't pull $ChatModel - run 'ollama pull $ChatModel' later, then run the installer again (Modify -> tools) to add it to $ProductName" }
    }
    else { Info "local chat model not installed ($ChatModelNote) - add it any time with 'ollama pull $ChatModel'" }
  }
  # The routine-work model: inkling-2-mini, 18 GB. Decided by the checklist on an install; asked here
  # in Modify, pre-answered by what this PC can run. Pulled, added as its own agent, and made the
  # model for routine work (lent to the other machines' project runs while memory allows).
  # already pulled: set up only if it was chosen (or in Modify, where nothing was un-ticked); left unticked
  # on an install, this machine's routine-work setting is not touched
  if ($have -match [regex]::Escape($InklingModel)) {
    if ($SkipInkling) { Ok "$InklingModel already pulled (not set as the routine-work model: not ticked)" }
    else { Ok "$InklingModel already pulled"; Register-Inkling }
  }
  else {
    $wantI = $false
    if ($InstallInkling) { $wantI = $true }
    elseif ($SkipInkling -or ($script:skipAllModels -and -not $script:inklingDecided)) { $wantI = $false }
    elseif ($script:inklingDecided) { $wantI = $true }
    else { $wantI = YesNo "Pull the routine-work model $InklingModel? $InklingGB GB download ($InklingNote)." $InklingFits }
    if ($wantI -and $DryRun) { Warn "would pull $InklingModel ($InklingGB GB) and make it the model for routine work" }
    elseif ($wantI) {
      Info "pulling $InklingModel ($InklingGB GB - this takes a while)..."; & ollama pull $InklingModel | Out-Host
      if ($LASTEXITCODE -eq 0) { Done "pulled $InklingModel"; Register-Inkling } else { Todo "couldn't pull $InklingModel - run 'ollama pull $InklingModel' later, then run the installer again (Modify -> tools)" }
    }
    else { Info "routine-work model not installed ($InklingNote) - add it any time with 'ollama pull $InklingModel', then the installer's Modify -> tools" }
  }
  # The search model: small, and what makes vault search understand meaning.
  foreach ($m in @('nomic-embed-text')) {
    if ($SkipModels) { Info "search model skipped"; continue }
    if ($have -match [regex]::Escape($m)) { Ok "$m already pulled" }
    elseif ($DryRun) { Warn "would pull $m" }
    else { Info "pulling $m (can take a while)..."; & ollama pull $m | Out-Host; if ($LASTEXITCODE -eq 0) { Done "pulled $m" } else { Todo "couldn't pull $m - run 'ollama pull $m' later" } }
  }
} else { Todo "Ollama isn't on PATH yet - open a new window and run 'ollama pull nomic-embed-text' later" }

} while ($false)

# ---- 8. Agent CLIs --------------------------------------------------------
do { if (-not (Should "prereqs")) { break }
Section "Claude Code CLI (required)"
if (Have claude) { Ok "claude present" }
elseif ($DryRun) { Warn "would install Claude Code with the official installer (claude.ai/install.ps1)" }
else {
  Info "installing Claude Code..."
  $null = Invoke-OfficialInstaller "https://claude.ai/install.ps1" "claude"
  Update-SessionPath
  if (Have claude) { Done "Claude Code installed" } else { Todo "Claude Code didn't install - see https://claude.com/claude-code, then run this installer again" }
}

} while ($false)

# ---- 8b. Codex CLI ------------------------------------------------------------
do { if (-not (Should "tools")) { break }
Section "Codex CLI (optional - uses your ChatGPT subscription)"
if (Have codex) { Ok "codex present" }
elseif ($NoCodex) { Info "skipped (-NoCodex)" }
elseif ($InstallCodex -or (YesNo "Install the Codex CLI?" $false)) {
  if ($DryRun) { Warn "would run: npm install -g @openai/codex" }
  else { & npm install -g @openai/codex | Out-Host; Update-SessionPath; if (Have codex) { Done "Codex installed" } else { Todo "Codex didn't install - run 'npm install -g @openai/codex' later" } }
} else { Info "skipped" }

} while ($false)

# ---- 9. Obsidian vault -----------------------------------------------------
do { if (-not (Should "vault")) { break }
Section "Obsidian vault (the shared brain)"
function Find-Vaults {
  $roots = New-Object System.Collections.Generic.List[string]
  foreach ($v in @($env:OneDriveCommercial, $env:OneDrive, $env:OneDriveConsumer)) { if ($v -and (Test-Path $v)) { $roots.Add($v) } }
  Get-ChildItem $env:USERPROFILE -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -notin @('AppData', 'node_modules', '.git') } | ForEach-Object { $roots.Add($_.FullName) }
  Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue | Where-Object { $_.Root -ne "C:\" -and $_.Used -gt 0 } | ForEach-Object { $roots.Add($_.Root) }
  $found = New-Object System.Collections.Generic.List[string]
  foreach ($r in ($roots | Select-Object -Unique)) {
    Get-ChildItem $r -Directory -Recurse -Depth 5 -Filter "Agentic OS" -ErrorAction SilentlyContinue | ForEach-Object {
      $v = $_.Parent.FullName
      if (-not $found.Contains($v)) { $found.Add($v) }
    }
  }
  # the real shared vault first
  return $found | Sort-Object { if ($_ -match 'IdrisGV75') { 0 } else { 1 } }, Length
}
# A new network = a brand-new vault in a OneDrive folder; every machine in that network syncs it.
function Get-OneDriveRoots {
  $r = New-Object System.Collections.Generic.List[string]
  foreach ($v in @($env:OneDriveCommercial, $env:OneDriveConsumer, $env:OneDrive)) { if ($v -and (Test-Path $v) -and -not $r.Contains($v)) { $r.Add($v) } }
  # SharePoint / Teams libraries synced with OneDrive
  try {
    Get-ChildItem "HKCU:\Software\SyncEngines\Providers\OneDrive" -ErrorAction Stop | ForEach-Object {
      $mp = (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).MountPoint
      if ($mp -and (Test-Path $mp) -and -not $r.Contains($mp)) { $r.Add($mp) }
    }
  } catch { }
  return $r
}
function Write-NetSettingsFile($vault, $settings) {
  $f = Join-Path $vault "Agentic OS\Cluster\settings.json"
  New-Item -ItemType Directory -Force (Split-Path $f) | Out-Null
  # UTF-8 without a BOM (Set-Content -Encoding UTF8 adds one in Windows PowerShell 5.1)
  [System.IO.File]::WriteAllText($f, ($settings | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))
  return $f
}
function New-NetworkVault {
  Info "A new network gets its own vault: a folder in OneDrive that every machine in that network syncs."
  $parent = $VaultParent
  if (-not $parent) {
    $roots = @(Get-OneDriveRoots)
    if ($roots.Count -gt 0) {
      Info "OneDrive folders on this PC:"
      for ($i = 0; $i -lt $roots.Count; $i++) { Info "  [$($i + 1)] $($roots[$i])" }
      $pick = Ask "Create the new vault in which folder? (number, or paste a path)" "1"
      if ($pick -match '^\d+$' -and [int]$pick -ge 1 -and [int]$pick -le $roots.Count) { $parent = $roots[[int]$pick - 1] } else { $parent = $pick }
    } else {
      Warn "OneDrive isn't set up on this PC - sign in to OneDrive first, so the vault syncs to your other machines"
      $parent = Ask "Folder to create the vault in (paste a path)" (Join-Path $env:USERPROFILE "Documents")
    }
  }
  if (-not $parent -or -not (Test-Path -LiteralPath $parent)) { Warn "'$parent' doesn't exist - no vault created"; return "" }
  $defVault = if ($branded) { "$ProductName Vault" } else { "AI Operations Vault" }
  $name = if ($VaultName) { $VaultName } else { Ask "Name for the new vault folder" $defVault }
  $name = ($name -replace '[\\/:*?"<>|]', '').Trim()
  if (-not $name) { $name = $defVault }
  $dir = Join-Path $parent $name
  if (Test-Vault $dir) { Warn "'$dir' is already a vault - using it as is (every machine that uses it is one network)"; return $dir }
  if ($DryRun) { Warn "would create the new vault $dir"; return "" }
  New-Item -ItemType Directory -Force (Join-Path $dir "Agentic OS\Cluster") | Out-Null
  # its own settings file from the start, so it never inherits another network's Telegram chat
  Write-NetSettingsFile $dir ([ordered]@{ v = 1; networkName = ""; ownerName = ""; appName = ""; appTagline = ""; telegram = [ordered]@{ botToken = ""; chatId = "" }; updatedBy = $env:COMPUTERNAME }) | Out-Null
  Done "new vault created: $dir"
  $script:createdNetwork = $true
  return $dir
}

$current = $null
if (Test-Path $envFile) {
  $line = Get-Content $envFile | Where-Object { $_ -match '^\s*VAULT_DIR\s*=' } | Select-Object -First 1
  if ($line) { $current = ($line -replace '^\s*VAULT_DIR\s*=\s*', '').Trim('"', ' ') }
}
if ($Mode -eq "modify") { $vaultDir = $Vault }
if ($NewNetwork -and (Test-Vault $current)) { Warn "this machine uses the vault $current now - -NewNetwork moves it to a new network's vault" }
if (-not $vaultDir -and -not $NewNetwork -and $Mode -ne "modify" -and (Test-Vault $current)) { $vaultDir = $current; Ok "VAULT_DIR already points at the vault: $current" }
if (-not $vaultDir -and $NewNetwork) {
  $vaultDir = New-NetworkVault
  if (-not $vaultDir) { if (-not $DryRun) { Todo "No new vault was created - run this installer again with -NewNetwork, or create it in the app: Settings -> This network" }; break }
}
if (-not $vaultDir -and $current -and -not (Test-Vault $current)) { Warn "VAULT_DIR in .env.local is '$current', which doesn't exist on this machine (copied from another PC?)" }
if (-not $vaultDir) {
  Info "looking for the synced vault (a folder containing 'Agentic OS')..."
  $cands = @(Find-Vaults)
  if ($cands.Count -gt 0) {
    for ($i = 0; $i -lt [Math]::Min($cands.Count, 6); $i++) { Info "  [$($i + 1)] $($cands[$i])" }
    Info "  [N] start a NEW network (create a new vault)"
    $pick = Ask "Use which vault? (number, N, or paste a path)" "1"
    if ($pick -match '^[nN]$') { $vaultDir = New-NetworkVault }
    elseif ($pick -match '^\d+$' -and [int]$pick -ge 1 -and [int]$pick -le $cands.Count) { $vaultDir = $cands[[int]$pick - 1] } else { $vaultDir = $pick }
  } else {
    Warn "no vault found on this PC."
    Info "  To JOIN an existing network: sign in to OneDrive and sync that network's vault folder (the one that"
    Info "  contains 'Agentic OS'; if someone shared it with you, use 'Add shortcut to My files'). When 'Agentic OS'"
    Info "  shows in File Explorer, paste the vault's path below (or run this installer again)."
    Info "  To START a new network on this machine: type N."
    $a = Ask "Paste the vault path, type N for a new network, or press Enter to set it later" ""
    if ($a -match '^[nN]$') { $vaultDir = New-NetworkVault } else { $vaultDir = $a }
  }
}
if ($vaultDir -and -not (Test-Vault $vaultDir)) { Warn "'$vaultDir' has no 'Agentic OS' folder - that's not the vault"; $vaultDir = "" }
if ($vaultDir) {
  Ok "vault: $vaultDir"
  # OneDrive "Always keep on this device": cloud-only placeholders make the brain slow or missing offline.
  $probe = Get-ChildItem (Join-Path $vaultDir "Agentic OS") -File -Recurse -Depth 1 -ErrorAction SilentlyContinue | Select-Object -First 25
  $cloudOnly = @($probe | Where-Object { ([int]$_.Attributes -band 0x400000) -or ([int]$_.Attributes -band 0x1000) }).Count
  if ($cloudOnly -gt 0) {
    Warn "$cloudOnly vault file(s) are cloud-only (not downloaded)"
    if (YesNo "Pin the vault to this device ('Always keep on this device')?" $true) {
      if ($DryRun) { Warn "would run: attrib +P -U on the vault" } else { & attrib.exe +P -U "$vaultDir\*" /S /D | Out-Null; Done "vault pinned - OneDrive downloads it in the background" }
    } else { Todo "Right-click the vault folder in File Explorer -> 'Always keep on this device'" }
  } else { Ok "vault files are on this device" }
} else { Todo "Set VAULT_DIR in $envFile to the synced vault (the folder containing 'Agentic OS'), then run update.cmd" }

} while ($false)

# ---- 10. .env.local --------------------------------------------------------
do { if (-not (Should "vault")) { break }
Section "Machine config (.env.local)"
if ($DryRun) { Warn "would write/update $envFile (VAULT_DIR + local embeddings)" }
elseif (Test-Path $envFile) {
  if ($vaultDir -and $vaultDir -ne $current) { Set-EnvKey "VAULT_DIR" $vaultDir; Done "updated VAULT_DIR (backup: .env.local.bak-$stamp)" }
  else { Ok ".env.local present" }
} elseif (Test-Path $RepoDir) {
  $v = if ($vaultDir) { $vaultDir } else { "<SET-ME: the synced vault folder that contains 'Agentic OS'>" }
  $embed = if ($useOllama) { @("EMBED_BASE_URL=http://localhost:11434/v1", "EMBED_MODEL=nomic-embed-text") } else { @("# EMBED_BASE_URL=http://localhost:11434/v1", "# EMBED_MODEL=nomic-embed-text") }
  $lines = @(
    "# Obsidian vault - the OneDrive-synced folder that contains 'Agentic OS'.",
    "VAULT_DIR=$v",
    "",
    "# Semantic vault search via local Ollama embeddings (keyless, localhost).",
    $embed,
    "",
    "# Telegram: only the master machine needs these (see the Guide).",
    "# TELEGRAM_BOT_TOKEN=",
    "",
    "# Companion agents - uncomment once installed on this machine:",
    "# OPENCLAW_CMD=openclaw agent --agent main --message {input}",
    "# HERMES_BIN=C:\Users\<you>\AppData\Local\hermes\hermes-agent\venv\Scripts\hermes.exe",
    "# HERMES_CMD=C:\Users\<you>\AppData\Local\hermes\hermes-agent\venv\Scripts\hermes.exe -z {input}"
  ) | ForEach-Object { $_ }
  Set-Content -Path $envFile -Value $lines -Encoding UTF8
  Done "wrote .env.local"
}

} while ($false)

# ---- 10b. New network settings (only when this run created a new vault) -----
do { if (-not $script:createdNetwork -or -not $vaultDir) { break }
Section "New network settings (shared by every machine in it)"
Info "Stored in the vault (Agentic OS\Cluster\settings.json). Change them any time in the app: Settings -> This network."
$netName = Ask "Network name (e.g. Office LAN)" (Split-Path $vaultDir -Leaf)
$owner = Ask "Your name (the agents work for this person)" $env:USERNAME
$app = Ask "App name shown in the header" $(if ($branded) { $ProductName.ToUpper() } else { "AI OPERATIONS CONTROL" })
$tag = Ask "Subtitle under the app name" "LOCAL AI OPERATIONS DECK"
$tok = ""; $chat = ""
Info "Telegram is optional - you can also set it up later in the app (Settings -> This network -> Telegram)."
if (-not $Yes -and -not $DryRun -and (YesNo "Set up this network's Telegram bot now?" $true)) {
  Info "  1. In Telegram, open @BotFather, send /newbot and follow the steps. It replies with a token like 123456789:ABC..."
  $tok = (Read-Host "    Paste the bot token (or press Enter to skip)").Trim()
  if ($tok -and $tok -notmatch '^\d{5,}:[A-Za-z0-9_-]{30,}$') { Warn "that doesn't look like a bot token - skipped (set it later in Settings -> This network)"; $tok = "" }
  if ($tok) {
    try {
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      $me = Invoke-RestMethod "https://api.telegram.org/bot$tok/getMe" -TimeoutSec 20
      $botName = $me.result.username
      Ok "bot: @$botName"
      Info "  2. In Telegram, open @$botName and press Start (or send it any message)."
      Read-Host "    Then press Enter here" | Out-Null
      $up = Invoke-RestMethod "https://api.telegram.org/bot$tok/getUpdates" -TimeoutSec 20
      $chats = @($up.result | ForEach-Object { if ($_.message) { $_.message.chat } elseif ($_.my_chat_member) { $_.my_chat_member.chat } } | Where-Object { $_ } | Sort-Object id -Unique)
      $chats = @($chats | Sort-Object { if ($_.type -eq 'private') { 0 } else { 1 } })   # your own chat with the bot first
      if ($chats.Count -eq 0) { Warn "no message from you yet - set the chat later in the app (Settings -> This network -> Find my chat)" }
      else {
        for ($i = 0; $i -lt $chats.Count; $i++) {
          $c = $chats[$i]
          $t = if ($c.title) { $c.title } else { (@($c.first_name, $c.last_name) | Where-Object { $_ }) -join ' ' }
          Info "  [$($i + 1)] $t ($($c.type), id $($c.id))"
        }
        $p = Ask "Send messages to which chat?" "1"
        if ($p -match '^\d+$' -and [int]$p -ge 1 -and [int]$p -le $chats.Count) { $chat = [string]$chats[[int]$p - 1].id }
      }
      if ($chat) {
        $body = @{ chat_id = $chat; text = "Test from $app on $env:COMPUTERNAME - Telegram is set up for $netName." } | ConvertTo-Json
        try { Invoke-RestMethod "https://api.telegram.org/bot$tok/sendMessage" -Method Post -ContentType "application/json; charset=utf-8" -Body $body -TimeoutSec 20 | Out-Null; Done "test message sent - check Telegram" }
        catch { Warn "test message failed: $($_.Exception.Message)" }
      }
    } catch { Warn "Telegram didn't accept the token or couldn't be reached ($($_.Exception.Message)) - set it later in Settings -> This network"; $tok = "" }
  }
}
$appOut = if ($app -eq "AI OPERATIONS CONTROL") { "" } else { $app }
$tagOut = if ($tag -eq "LOCAL AI OPERATIONS DECK") { "" } else { $tag }
$prodOut = if ($branded) { $ProductName } else { "" }
$sf = Write-NetSettingsFile $vaultDir ([ordered]@{ v = 1; networkName = $netName; ownerName = $owner; appName = $appOut; appTagline = $tagOut; productName = $prodOut; telegram = [ordered]@{ botToken = $tok; chatId = $chat }; updatedBy = $env:COMPUTERNAME })
Done "network settings saved ($sf)"
$script:later.Add("Add machines to '$netName': give them the vault folder '$vaultDir' through OneDrive (same Microsoft account, or Share it -> 'Add shortcut to My files'), wait until it syncs, then run the installer there and pick that vault.")
if (-not $chat) { $script:later.Add("Telegram for '$netName': in the app, Settings -> This network -> Telegram (paste the bot token, Find my chat, Save, Send test).") }
} while ($false)

# ---- 11. Machine group -----------------------------------------------------
do { if (-not (Should "group")) { break }
Section "Machine group (shares sessions, health and jobs through the vault)"
$cfg = $null
if (Test-Path $clusterFile) { try { $cfg = Get-Content $clusterFile -Raw | ConvertFrom-Json } catch { } }
if ($cfg -and $cfg.enabled -and -not $Label -and -not $Role -and $Mode -ne "modify" -and -not $script:createdNetwork) {
  Ok "already in the group as '$($cfg.label)' ($($cfg.role))"
} elseif (-not $vaultDir) {
  Todo "Join the machine group later (Settings -> Machine Group & Roles) once the vault is set"
} elseif (YesNo "Join the machine group?" $true) {
  # Who's already primary?
  $livePrimary = $null
  $nodesDir = Join-Path $vaultDir "Agentic OS\Cluster\nodes"
  Get-ChildItem $nodesDir -Filter *.json -ErrorAction SilentlyContinue | ForEach-Object {
    try { $n = Get-Content $_.FullName -Raw | ConvertFrom-Json; if ($n.role -eq "primary" -and $n.host -ne $env:COMPUTERNAME) { $livePrimary = $n.label } } catch { }
  }
  $defaultLabel = if ($Label) { $Label } elseif ($cfg -and $cfg.label) { $cfg.label } else { $env:COMPUTERNAME }
  $name = Ask "Display name for this machine" $defaultLabel
  if ($livePrimary) { Info "the group's primary is $livePrimary" }
  Info "roles: workstation = shares + works, never runs scheduled jobs (recommended)"
  Info "       backup      = also takes over jobs while the primary is down"
  Info "       primary     = runs the scheduled jobs (only ONE machine)"
  $defaultRole = if ($Role) { $Role } elseif ($script:createdNetwork) { "primary" } elseif ($cfg -and $cfg.role) { $cfg.role } else { "workstation" }
  $r = (Ask "Role (workstation / backup / primary)" $defaultRole).ToLower()
  if ($r -notin @("workstation", "backup", "primary")) { $r = "workstation" }
  if ($r -eq "primary" -and $livePrimary) { Warn "$livePrimary is already primary - two primaries fight over the jobs"; if (-not (YesNo "Make this machine primary anyway?" $false)) { $r = "backup" } }
  if ($DryRun) { Warn "would write data\cluster.json: $name / $r" }
  else {
    New-Item -ItemType Directory -Force (Split-Path $clusterFile) | Out-Null
    $json = @{ enabled = $true; role = $r; installDir = $RepoDir; label = $name } | ConvertTo-Json
    Set-Content -Path $clusterFile -Value $json -Encoding UTF8
    Done "joined the machine group as '$name' ($r)"
  }
} else { Info "skipped - this machine runs on its own (join later in Settings -> Machine Group & Roles)" }

} while ($false)

# ---- 11b. Companions: Ollama autostart, Hermes, OpenClaw --------------------
do { if (-not (Should "companions")) { break }
Section "Companions (start automatically with $ProductName)"
# Ollama: its own login entry, plus Mission Control's service supervisor starts 'ollama serve' if it's down.
if ($useOllama -and (Have ollama)) {
  $ollamaApp = Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama app.exe"
  $hasEntry = (Test-Path (Join-Path $startupDir "Ollama.lnk")) -or [bool](Get-CimInstance Win32_StartupCommand -ErrorAction SilentlyContinue | Where-Object { $_.Command -match 'ollama' })
  if ($hasEntry) { Ok "Ollama starts at login" }
  elseif (Test-Path $ollamaApp) {
    if ($DryRun) { Warn "would add Ollama to Startup" }
    else {
      $sc = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $startupDir "Ollama.lnk"))
      $sc.TargetPath = $ollamaApp; $sc.WorkingDirectory = (Split-Path $ollamaApp); $sc.Save()
      Done "Ollama set to start at login"
    }
  } else { Info "Ollama login entry not found - $ProductName starts 'ollama serve' itself when it boots" }
}
# Hermes (Nous Research): goal mode + Control Room. Optional. Official installer; Mission Control
# then starts its dashboard automatically (service supervisor) once HERMES_BIN is set.
$HermesDocs = "https://hermes-agent.nousresearch.com/docs/getting-started/installation"
$OpenClawDocs = "https://docs.openclaw.ai/install"
function Find-Hermes {
  # Hermes 0.23+ has its own launcher, which starts it on the Python its packages were built for
  $l = Join-Path $env:LOCALAPPDATA "hermes\bin\hermes.exe"
  if (Test-Path $l) { return $l }
  $p = Join-Path $env:LOCALAPPDATA "hermes\hermes-agent\venv\Scripts\hermes.exe"
  if (Test-Path $p) { return $p }
  $c = Get-Command hermes -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  return $null
}
$hermesExe = Find-Hermes
if (-not $hermesExe -and -not $NoCompanions -and -not $NoHermes) {
  Info "Hermes (Nous Research agent: goal mode + Control Room) - optional"
  Info "  docs: $HermesDocs"
  $wantHermes = $InstallHermes -or (YesNo "Install Hermes now with its official installer? (downloads Python + tools, ~5-10 min)" $false)
  if ($wantHermes) {
    if ($DryRun) { Warn "would run: iex (irm https://hermes-agent.nousresearch.com/install.ps1)" }
    else {
      Info "running the official Hermes installer..."
      $null = Invoke-OfficialInstaller "https://hermes-agent.nousresearch.com/install.ps1" "hermes"
      Update-SessionPath
      $hermesExe = Find-Hermes
      if (-not $hermesExe) { Todo "Hermes didn't finish installing - see $HermesDocs, then run this installer again (Modify) to wire it up" }
    }
  } else { $script:later.Add("Hermes (optional): in PowerShell run   iex (irm https://hermes-agent.nousresearch.com/install.ps1)   then run this installer again -> Modify.  Docs: $HermesDocs") }
}
if ($hermesExe) {
  Set-EnvKey "HERMES_BIN" $hermesExe
  Set-EnvKey "HERMES_CMD" "$hermesExe -z {input}"
  Done "Hermes wired up - $ProductName starts its dashboard automatically ($hermesExe)"
}

# OpenClaw: Telegram gateway + approvals from your phone. PRIMARY machine only - two gateways
# polling one bot steal each other's messages. Its installer runs onboarding; --install-daemon
# makes the gateway start automatically.
$myRole = if (Test-Path $clusterFile) { try { (Get-Content $clusterFile -Raw | ConvertFrom-Json).role } catch { "" } } else { "" }
$isPrimary = ($myRole -eq "primary") -or -not (Test-Path $clusterFile)
if (Have openclaw) {
  Set-EnvKey "OPENCLAW_CMD" "openclaw agent --agent main --message {input}"
  Ok "OpenClaw present"
  if (-not $isPrimary) { Warn "this isn't the primary machine - keep the OpenClaw Telegram gateway OFF here (openclaw gateway stop)" }
} elseif (($isPrimary -or $InstallOpenClaw) -and -not $NoCompanions -and -not $NoOpenClaw) {
  Info "OpenClaw (Telegram gateway + approvals from your phone) - optional, primary machine only"
  Info "  docs: $OpenClawDocs"
  $wantClaw = $InstallOpenClaw -or (YesNo "Install OpenClaw now with its official installer? (it opens a setup wizard: model, Telegram bot)" $false)
  if ($wantClaw) {
    if ($DryRun) { Warn "would run: iwr -useb https://openclaw.ai/install.ps1 | iex   then: openclaw onboard --install-daemon" }
    else {
      Info "running the official OpenClaw installer (follow its wizard)..."
      $null = Invoke-OfficialInstaller "https://openclaw.ai/install.ps1" "openclaw"
      Update-SessionPath
      if (Have openclaw) {
        Set-EnvKey "OPENCLAW_CMD" "openclaw agent --agent main --message {input}"
        Done "OpenClaw installed"
        & openclaw gateway status 2>&1 | Out-Host
        $script:later.Add("OpenClaw: if the gateway isn't running yet, run   openclaw onboard --install-daemon   (starts it automatically), then pair your Telegram bot. $ProductName approval protocol: Guide -> Installing Companions. Docs: $OpenClawDocs")
      } else { Todo "OpenClaw didn't finish installing - see $OpenClawDocs, then run this installer again (Modify)" }
    }
  } else { $script:later.Add("OpenClaw (optional, primary only): in PowerShell run   iwr -useb https://openclaw.ai/install.ps1 | iex   then   openclaw onboard --install-daemon.  Docs: $OpenClawDocs") }
} elseif ($NoOpenClaw) { Info "OpenClaw: not selected" } else { Info "OpenClaw: not on this machine (only the primary runs the Telegram gateway)" }

} while ($false)

# ---- 12. Sign-ins ----------------------------------------------------------
do { if (-not (Should "signin")) { break }
Section "Sign in (Claude Code + Codex) - opens your browser"
function Claude-SignedIn {
  if (-not (Have claude)) { return $false }
  $o = & claude auth status --json 2>$null | Out-String
  try { return [bool]((($o.Substring($o.IndexOf('{'))) | ConvertFrom-Json).loggedIn) } catch { return $false }
}
if (-not (Have claude)) { Info "claude not installed - skipped" }
elseif (Claude-SignedIn) { Ok "Claude Code: signed in" }
elseif ($NoLogin -or $Yes -or $DryRun) { Todo "Sign in to Claude Code: open PowerShell and run 'claude auth login'" }
elseif (YesNo "Claude Code is signed out. Sign in now?" $true) {
  & claude auth login
  if (Claude-SignedIn) { Done "Claude Code signed in" } else { Todo "Claude Code still signed out - run 'claude auth login' later" }
} else { Todo "Sign in to Claude Code: run 'claude auth login'" }

if (Have codex) {
  $cs = Get-NativeText { codex login status }
  if ($LASTEXITCODE -eq 0 -and $cs -match 'Logged in') { Ok "Codex: signed in" }
  elseif ($NoLogin -or $Yes -or $DryRun) { Todo "Sign in to Codex: run 'codex login'" }
  elseif (YesNo "Codex is signed out. Sign in now?" $true) {
    & codex login
    $cs = Get-NativeText { codex login status }
    if ($cs -match 'Logged in') { Done "Codex signed in" } else { Todo "Codex still signed out - run 'codex login' later" }
  } else { Todo "Sign in to Codex: run 'codex login'" }
}

} while ($false)

# ---- 13. Auto-start + watchdog ----------------------------------------------
do { if (-not (Should "autostart")) { break }
Section "Auto-start at login + watchdog"
$wantAuto = $true
if ($Mode -eq "modify") { $wantAuto = YesNo "Start $ProductName automatically at login (with the watchdog)?" $true }
if (-not $wantAuto) {
  if ($DryRun) { Warn "would remove the login launcher and the watchdog task" }
  else {
    if (Test-Path $vbs) { Remove-Item $vbs -Force }
    if (Get-ScheduledTask -TaskName $WatchdogTask -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $WatchdogTask -Confirm:$false }
    if (Get-ScheduledTask -TaskName $ServerTask -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $ServerTask -Confirm:$false }
    Done "auto-start and watchdog turned off - start it with server.cmd when you need it"
  }
}
elseif ($DryRun) { Warn "would register the '$WatchdogTask' task (starts the server at login, restarts it within 5 minutes)" }
else {
  # One Scheduled Task does both jobs (no .vbs launcher: Smart App Control blocks those).
  # watchdog.ps1 -Install also removes an old Startup-folder launcher.
  $wd = Join-Path $RepoDir 'watchdog.ps1'
  if (Test-Path $wd) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $wd -Install | Out-Host
    if ($LASTEXITCODE -eq 0) { Done "starts hidden at every login, and restarts within 5 minutes if it ever stops" } else { Todo "the '$WatchdogTask' task didn't register - run install-watchdog.cmd" }
  } else { Todo "watchdog.ps1 is missing from $RepoDir - run update.cmd, then install-watchdog.cmd" }
  # LAN link between machines: let the peer listener (TCP 3101) through Windows Firewall on private/work networks
  Set-PeerFirewall
}

} while ($false)

# ---- 14. Start + verify -----------------------------------------------------
function Read-Secret($q) {
  $sec = Read-Host $q -AsSecureString
  $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }
}
function Send-Phone($body) {
  return Invoke-RestMethod -Method Post -TimeoutSec 20 -ContentType "application/json" -Body ($body | ConvertTo-Json -Compress) http://127.0.0.1:3000/api/phone
}
# Phone access (optional): the whole app on the LAN port 3101 behind a PIN - the same as
# Settings -> Phone access in the app. The PIN is typed hidden and only its hash is stored.
function Set-PhoneAccess {
  if ($NoPhone -or $Yes -or $DryRun) { return }
  if ($Mode -eq "modify" -and -not $sel.phone) { return }
  try { $st = Invoke-RestMethod -TimeoutSec 10 http://127.0.0.1:3000/api/phone } catch { Warn "phone access: couldn't reach the app ($($_.Exception.Message))"; return }
  $url = @($st.urls)[0]
  if ($st.enabled) {
    if ($Mode -ne "modify") { Ok "Phone access is on - $url"; return }
    Info "Phone access is on - $url"
    if (-not (YesNo "Change the phone PIN (signs every phone out)?" $false)) {
      if (YesNo "Turn phone access off?" $false) {
        try { Send-Phone @{ enabled = $false } | Out-Null; Done "Phone access turned off" } catch { Warn "couldn't turn it off: $($_.Exception.Message)" }
      }
      return
    }
  } else {
    Info "Phone access: open $ProductName on your phone (same Wi-Fi, or Tailscale when away) - sessions, live replies,"
    Info "permission prompts - signed in with a PIN you choose. Off by default; you can also do this later in Settings."
    if (-not (YesNo "Turn on phone access now?" $false)) { $script:later.Add("Phone access: Settings -> Phone access in the app (set a PIN, turn it on)"); return }
  }
  for ($try = 0; $try -lt 3; $try++) {
    $a = Read-Secret "    PIN for phone access (6+ characters, no spaces)"
    if ($a -notmatch '^\S{6,64}$') { Warn "use at least 6 characters, no spaces"; continue }
    $b = Read-Secret "    Same PIN again"
    if ($a -cne $b) { Warn "the PINs don't match"; continue }
    try {
      $r = Send-Phone @{ pin = $a; enabled = $true }
      $a = $null; $b = $null
      $url = @($r.urls)[0]
      Done "Phone access on - open $url on your phone and sign in with the PIN"
      if (-not $r.listening) { Todo "Phone access: nothing is listening on port 3101 yet - restart $ProductName, then check Fleet -> LAN link" }
      if (-not (Get-NetFirewallRule -DisplayName $PeerRule -ErrorAction SilentlyContinue)) { Todo "Phone access needs the LAN link firewall rule (port 3101) - run this installer again: Modify -> 6 Auto-start" }
      $script:later.Add("Away from home: install Tailscale on this PC and your phone, then open http://<this PC's Tailscale IP>:3101/ (Guide -> Remote Control)")
    } catch { Warn "couldn't turn on phone access: $($_.Exception.Message)"; $script:later.Add("Phone access: Settings -> Phone access in the app") }
    return
  }
  Todo "Phone access isn't set up - Settings -> Phone access in the app"
}

do { if (-not (Should "start")) { break }
Section "Start + health check"
if (Test-Path $pauseFile) { Remove-Item $pauseFile -Force -ErrorAction SilentlyContinue }
if ($DryRun -or $NoStart) { Info "skipped" }
elseif (Test-Path $server) {
  if ($Mode -eq "modify") { Info "restarting so the changes apply..."; Stop-MissionControl; Start-Sleep -Seconds 2 }
  if (-not (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)) {
    # Prefer the task: it starts the server as you, not elevated, even from an admin window.
    if (Get-ScheduledTask -TaskName $WatchdogTask -ErrorAction SilentlyContinue) { Start-ScheduledTask -TaskName $WatchdogTask }
    else { Start-Process -FilePath "cmd.exe" -ArgumentList "/c `"$server`"" -WindowStyle Hidden -WorkingDirectory $RepoDir }
  }
  Info "waiting for http://127.0.0.1:3000 ..."
  $up = $false
  for ($i = 0; $i -lt 60 -and -not $up; $i++) {
    try { $resp = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://127.0.0.1:3000/ ; $up = ($resp.StatusCode -eq 200) } catch { Start-Sleep -Seconds 3 }
  }
  if (-not $up) { Todo "$ProductName didn't answer on port 3000 - run server.cmd in $RepoDir to see why" }
  else {
    Done "$ProductName is running"
    try {
      $h = Invoke-RestMethod -Method Post -TimeoutSec 90 -ContentType "application/json" -Body '{"action":"run"}' http://127.0.0.1:3000/api/health
      foreach ($c in $h.report.checks) {
        $line = "{0,-34} {1}" -f $c.label, $c.detail
        if ($line.Length -gt 140) { $line = $line.Substring(0, 137) + "..." }
        switch ($c.level) {
          "ok"   { Write-Host "    OK   $line" -ForegroundColor Green }
          "warn" { Write-Host "    !!   $line" -ForegroundColor Yellow }
          "info" { Write-Host "    i    $line" -ForegroundColor Magenta }
          "fail" { Write-Host "    XX   $line" -ForegroundColor Red; if ($c.fix) { $script:todo.Add("$($c.label): $($c.fix)") } }
          default { Write-Host "    --   $line" -ForegroundColor DarkGray }
        }
      }
    } catch { Warn "couldn't read the health report: $($_.Exception.Message)" }
    Set-PhoneAccess
    Start-Process "http://127.0.0.1:3000/command"
  }
}

} while ($false)

# ---- summary ---------------------------------------------------------------
Write-Host "`n==================================================" -ForegroundColor Green
$verb = switch ($Mode) { "modify" { "Changes applied" } "reinstall" { "Reinstalled" } default { "Installed" } }
if ($DryRun) { Write-Host "  Dry run finished - nothing was changed." -ForegroundColor Green }
elseif ($script:todo.Count -eq 0) { Write-Host "  All done - $verb. $ProductName is running." -ForegroundColor Green }
else { Write-Host "  $verb, with $($script:todo.Count) thing(s) left for you:" -ForegroundColor Yellow }
Write-Host "==================================================" -ForegroundColor Green
foreach ($t in $script:todo) { Write-Host "  * $t" -ForegroundColor Yellow }
if ($script:later.Count) {
  Write-Host "`n  Optional next steps:" -ForegroundColor White
  foreach ($t in $script:later) { Write-Host "  - $t" -ForegroundColor Gray }
}
Write-Host @"

  Dashboard:  http://127.0.0.1:3000/command   (Guide -> "Install, update & uninstall" has all of this)
  Run again:  this installer (or install.cmd in $RepoDir) to update, modify, reinstall or uninstall
  Optional:   Studio / WordPress keys in Settings
  Log:        $logFile
"@ -ForegroundColor Gray
if ($Mode -eq "reinstall" -and $old -and (Test-Path $old)) { Write-Host "  The previous install is in $old - delete it once everything works." -ForegroundColor Gray }
try { Stop-Transcript | Out-Null } catch { }
