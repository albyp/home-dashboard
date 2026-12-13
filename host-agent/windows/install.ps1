# Install the Windows drive-health task (run in an elevated PowerShell):
#   powershell -ExecutionPolicy Bypass -File install.ps1
# Optional first, for full data including data written:
#   winget install --id smartmontools.smartmontools -e
# Copies drives.ps1 to C:\ProgramData\home-dashboard and runs it as SYSTEM every
# 5 minutes. To remove: Unregister-ScheduledTask -TaskName 'home-dashboard drives'

$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:ProgramData 'home-dashboard'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item -Force (Join-Path $PSScriptRoot 'drives.ps1') (Join-Path $dir 'drives.ps1')

$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$dir\drives.ps1`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName 'home-dashboard drives' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null

# The first run can take a while (smartctl reads every drive): wait up to 90 s
$started = Get-Date
Start-ScheduledTask -TaskName 'home-dashboard drives'
$file = Join-Path $dir 'drives.json'
do { Start-Sleep -Seconds 3 } until (((Test-Path $file) -and (Get-Item $file).LastWriteTime -ge $started) -or ((Get-Date) - $started).TotalSeconds -gt 90)
if ((Test-Path $file) -and (Get-Item $file).LastWriteTime -ge $started) {
  Get-Content $file
} else {
  $info = Get-ScheduledTaskInfo -TaskName 'home-dashboard drives'
  Write-Warning "No drives.json after 90 s. Task result: $($info.LastTaskResult). See $dir\drives.log"
}
