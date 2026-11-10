# Zaregistruje naplánovanou úlohu „Aurivon Hub“: po přihlášení spustí hub-service.ps1 skrytě na pozadí.
# Odebrání: Unregister-ScheduledTask -TaskName 'Aurivon Hub' -Confirm:$false

$script = Join-Path $PSScriptRoot 'hub-service.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName 'Aurivon Hub' -Action $action -Trigger $trigger -Settings $settings `
    -Description 'Aurivon Hub (Next.js produkční server, port 3000) na pozadí' -Force | Out-Null
Write-Output "Úloha 'Aurivon Hub' zaregistrována."
