# Aurivon TG Engine - měřicí jádro timegrapheru pro Hub (127.0.0.1:8302).
# Běží jako úloha přihlášeného uživatele (ne služba: potřebuje mikrofon).
# Spadne-li, za 5 s se spustí znovu. Log: C:\Aurivon\Timegrapher\tg_engine.log
$ErrorActionPreference = 'Continue'
$py = 'C:\Aurivon\Timegrapher\.venv-win\Scripts\pythonw.exe'
if (-not (Test-Path $py)) { $py = 'C:\Aurivon\Timegrapher\.venv-win\Scripts\python.exe' }
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
while ($true) {
    # Uz bezi jiny meric (port obsazeny) -> nespoustet dalsi, jen pockat (jinak se kazdych 5 s spousti a pada).
    if (Get-NetTCPConnection -LocalPort 8302 -State Listen -ErrorAction SilentlyContinue) {
        Start-Sleep -Seconds 30
        continue
    }
    $p = Start-Process -FilePath $py -ArgumentList '-m', 'tg_engine.server' -WorkingDirectory $dir -WindowStyle Hidden -PassThru
    $p.WaitForExit()
    Start-Sleep -Seconds 5
}
