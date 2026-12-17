# Windows equivalent of pull-the-plug-test.sh - see that file for what each
# phase proves. Run from the project root after `npm run build` with .env set.
param(
  [int]$RunSecondsBeforeKill = 90,
  [int]$RunSecondsAfterRestart = 60
)

$ErrorActionPreference = "Stop"
$Checkpoint = "state/checkpoint.json"
$Log = "logs/run.log"

function Get-FixedCount {
  if (Test-Path $Checkpoint) {
    (Select-String -Path $Checkpoint -Pattern '"status": "fixed"' -AllMatches).Matches.Count
  } else { 0 }
}
function Get-LogLineCount {
  if (Test-Path $Log) { (Get-Content $Log | Measure-Object -Line).Lines } else { 0 }
}

Write-Host "== pull-the-plug test =="
Write-Host "phase 1: starting the crew"
$proc = Start-Process -FilePath "node" -ArgumentList "dist/index.js","start" -PassThru -NoNewWindow
Start-Sleep -Seconds $RunSecondsBeforeKill

$fixedBefore = Get-FixedCount
$linesBefore = Get-LogLineCount

Write-Host "phase 2: killing pid $($proc.Id) with Stop-Process -Force (no graceful shutdown)"
Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

Write-Host "phase 3: restarting from the same checkpoint"
$proc2 = Start-Process -FilePath "node" -ArgumentList "dist/index.js","resume" -PassThru -NoNewWindow
Start-Sleep -Seconds $RunSecondsAfterRestart
Stop-Process -Id $proc2.Id -Force -ErrorAction SilentlyContinue

$fixedAfter = Get-FixedCount
$linesAfter = Get-LogLineCount

Write-Host "fixed issues before kill: $fixedBefore, after restart: $fixedAfter (must not go down)"
Write-Host "log lines before kill: $linesBefore, after restart: $linesAfter (must go up)"

if ($fixedAfter -ge $fixedBefore -and $linesAfter -gt $linesBefore) {
  Write-Host "PASS: resumed without losing finished work, and kept making progress."
  exit 0
} else {
  Write-Host "FAIL: either finished work was lost, or the restart made no progress."
  exit 1
}
