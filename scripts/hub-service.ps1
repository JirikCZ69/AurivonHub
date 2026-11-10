# Aurivon Hub — produkční běh na pozadí.
# Spouští `next start` na portu 3000 (LAN + Tailscale) a po pádu ho do 5 s znovu nahodí.
# Výstup jde do logs\hub.log (rotace při > 20 MB). Spouští ho naplánovaná úloha „Aurivon Hub“ při přihlášení.

$ErrorActionPreference = 'Continue'
$hubDir = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $hubDir 'logs'
$log = Join-Path $logDir 'hub.log'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
Set-Location $hubDir

# Bez produkčního buildu nemá smysl startovat.
if (-not (Test-Path (Join-Path $hubDir '.next\BUILD_ID'))) {
    Add-Content $log "$(Get-Date -Format s) [service] Chybí build, spouštím npm run build"
    & npm.cmd run build *>> $log
}

while ($true) {
    if ((Test-Path $log) -and (Get-Item $log).Length -gt 20MB) {
        Move-Item -Force $log "$log.1"
    }
    Add-Content $log "$(Get-Date -Format s) [service] Start Hubu (next start :3000)"
    & npx.cmd next start -H 0.0.0.0 -p 3000 *>> $log
    Add-Content $log "$(Get-Date -Format s) [service] Hub skončil (kód $LASTEXITCODE), restart za 5 s"
    Start-Sleep -Seconds 5
}
