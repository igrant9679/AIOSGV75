<#
  Rule 179: install llama.cpp and Unsloth's Qwen 4 35B-A3B on every machine that has the memory for it, through
  this machine's Daedalus (the same changes as Fleet -> Setup -> llama.cpp; each is logged there). Run it on any
  machine in the fleet:

    powershell -ExecutionPolicy Bypass -File scripts\install-qwen4.ps1            # every machine with 44 GB+ that is on
    powershell -ExecutionPolicy Bypass -File scripts\install-qwen4.ps1 -Only IdrisArea51,IdrisLegion7

  Per machine: install llama.cpp if it isn't there (waits for it, a minute or two), then start the download of the
  suggested size (UD-Q4_K_XL from 60 GB of RAM, UD-IQ3_XXS from 44 GB). The downloads run on the machines and take
  hours; follow them in Fleet -> Setup. A machine that allows only answers from the fleet is skipped and named: run
  this script ON that machine (it may always change itself), or press the buttons in Setup there.
#>
param([string[]]$Only = @(), [int]$Port = 3000)
$ErrorActionPreference = "Stop"
$Api = "http://127.0.0.1:$Port/api/hub/setup"

function Say($t, $c = "Gray") { Write-Host $t -ForegroundColor $c }
function Post($body) { Invoke-RestMethod -Uri $Api -Method Post -ContentType "application/json" -Body ($body | ConvertTo-Json -Compress) -TimeoutSec 120 }
function Suggest($ram) { if ($ram -ge 60) { "UD-Q4_K_XL" } elseif ($ram -ge 44) { "UD-IQ3_XXS" } else { $null } }

try { $view = Invoke-RestMethod -Uri $Api -TimeoutSec 120 } catch { Say "Daedalus on this machine didn't answer on port $Port. Start it, then run this again." Red; exit 1 }

$picked = @($view.machines | Where-Object { if ($Only.Count) { $Only -contains $_.label -or $Only -contains $_.host } else { (Suggest $_.ramGb) -ne $null } })
if (-not $picked.Count) { Say "No machine matched (44 GB of RAM or more, and on)." Yellow; exit 0 }

$downloads = @()
foreach ($m in $picked) {
  $name = $m.label
  $quant = Suggest $m.ramGb
  if (-not $quant) { Say "$name : $($m.ramGb) GB of RAM is too little for Qwen 4 35B-A3B. Skipped." Yellow; continue }
  if (-not $m.self -and $m.acceptsReplies -ne "edit") { Say "$name : allows only answers from other machines. Run this script on $name itself, or press the buttons in Fleet -> Setup there." Yellow; continue }
  if ($null -eq $m.PSObject.Properties["llamacpp"] -and -not $m.self -and -not $m.PSObject.Properties["ramGb"]) { Say "$name : runs an older Daedalus. Update it first (Fleet -> Versions)." Yellow; continue }

  # 1. llama.cpp
  $l = $m.llamacpp
  if (-not $l -or -not $l.version) {
    Say "$name : installing llama.cpp..." Cyan
    $r = Post @{ action = "change"; host = $m.host; change = "llamacpp-install"; target = "llamacpp" }
    if ($r.error) { Say "$name : $($r.error)" Red; continue }
    $id = $r.job.id; $end = (Get-Date).AddMinutes(30); $job = $null
    do {
      Start-Sleep -Seconds 10
      $job = (Invoke-RestMethod -Uri $Api -TimeoutSec 120).jobs | Where-Object { $_.id -eq $id } | Select-Object -First 1
    } while ($job -and $job.status -notin @("done", "failed", "error") -and (Get-Date) -lt $end)
    if (-not $job -or $job.status -ne "done") { Say "$name : llama.cpp didn't install: $($job.reply)$($job.error)" Red; continue }
    Say "$name : $($job.reply)" Green
  } else { Say "$name : llama.cpp $($l.version) is there" Green }

  # 2. Qwen 4
  if ($l -and $l.ref -eq "unsloth/Qwen4-35B-A3B-GGUF:$quant") { Say "$name : Qwen 4 $quant is already added" Green; continue }
  if ($l -and $l.pull -and $l.pull.state -eq "running") { Say "$name : already downloading $($l.pull.ref)" Green; continue }
  $r = Post @{ action = "change"; host = $m.host; change = "llamacpp-model"; target = $quant }
  if ($r.error) { Say "$name : $($r.error)" Red; continue }
  Say "$name : downloading Qwen 4 $quant (about $(if ($quant -eq 'UD-Q4_K_XL') { 36 } else { 29 }) GB)" Cyan
  $downloads += $name
}

Say ""
if ($downloads.Count) { Say ("Downloads started on: " + ($downloads -join ", ") + ". They take a while; Fleet -> Setup -> llama.cpp shows how far each has got. When one says downloaded, click its Qwen 4 chip to test it.") Green }
