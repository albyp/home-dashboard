# home-dashboard: drive health on Windows, for a machine whose host agent runs in WSL
# (WSL only sees virtual disks). Runs as SYSTEM from a scheduled task every 5 minutes
# (see install.ps1) and writes two JSON files that the WSL agent merges in:
#   C:\ProgramData\home-dashboard\drives.json   physical drives and their health
#   C:\ProgramData\home-dashboard\host.json     the PC's own CPU and RAM (WSL only gets
#                                               part of the RAM), drive letters, GPU
# Reads only. Uses smartctl when smartmontools is installed (full data, including
# data written); otherwise Windows' own reliability counters (no data written).
# Windows PowerShell 5.1 compatible.

$ErrorActionPreference = 'SilentlyContinue'
$dir = Join-Path $env:ProgramData 'home-dashboard'
$out = Join-Path $dir 'drives.json'
New-Item -ItemType Directory -Force -Path $dir | Out-Null

function Get-Usage($diskNumber) {
  $vols = Get-Partition -DiskNumber $diskNumber | Get-Volume | Where-Object { $_.Size -gt 0 }
  if (-not $vols) { return $null }
  $total = ($vols | Measure-Object -Property Size -Sum).Sum
  $free = ($vols | Measure-Object -Property SizeRemaining -Sum).Sum
  [ordered]@{ used = [int64]($total - $free); total = [int64]$total }
}

function Get-Level($passed, $realloc, $wear, $mediaErrors) {
  if ($passed -eq $false) { return @('bad', 'Failing') }
  if ($passed -ne $true) { return @('unknown', 'No SMART data') }
  if ($realloc -gt 0) { return @('warn', 'Reallocated sectors') }
  if ($mediaErrors -gt 0) { return @('warn', 'Media errors') }
  if ($wear -ge 80) { return @('warn', 'Worn') }
  return @('ok', 'Passed')
}

$physical = @(Get-PhysicalDisk)
# smartctl: the installer's folder, or anywhere on PATH (searched by hand: Get-Command logs an error when it isn't found)
$smartctl = @("$env:ProgramFiles\smartmontools\bin\smartctl.exe") + @($env:Path -split ';' | Where-Object { $_ } | ForEach-Object { Join-Path $_ 'smartctl.exe' }) |
  Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
$drives = @()

if ($smartctl) {
  $scan = & $smartctl --scan-open -j | Out-String | ConvertFrom-Json
  foreach ($dev in $scan.devices) {
    $j = & $smartctl -j -i -H -A -l selftest -d $dev.type $dev.name | Out-String | ConvertFrom-Json
    if (-not $j) { continue }
    $nv = $j.nvme_smart_health_information_log
    $ata = @($j.ata_smart_attributes.table)
    $realloc = ($ata | Where-Object { $_.id -eq 5 } | Select-Object -First 1).raw.value
    $lbas = ($ata | Where-Object { $_.id -eq 241 } | Select-Object -First 1).raw.value
    $written = if ($nv -and $nv.data_units_written -ne $null) { [double]$nv.data_units_written * 512000 } elseif ($lbas) { [double]$lbas * 512 } else { $null }
    # Match smartctl's drive to a Windows disk number: by serial first; Windows formats
    # some serials differently (NVMe), so then by smartctl's naming, where /dev/sda is
    # PhysicalDrive0, /dev/sdb PhysicalDrive1 and so on, if the size agrees.
    $pd = $physical | Where-Object { $_.SerialNumber -and $j.serial_number -and $_.SerialNumber.Trim() -eq $j.serial_number.Trim() } | Select-Object -First 1
    if (-not $pd -and $dev.name -match '^/dev/sd([a-z])$') {
      $num = [int][char]$Matches[1] - [int][char]'a'
      $cap = [double]$j.user_capacity.bytes
      $pd = $physical | Where-Object { [int]$_.DeviceId -eq $num -and (-not $cap -or [math]::Abs([double]$_.Size - $cap) -le $cap * 0.01) } | Select-Object -First 1
    }
    $level = Get-Level $j.smart_status.passed $realloc $nv.percentage_used $nv.media_errors
    $drives += [ordered]@{
      name = if ($pd) { "disk$($pd.DeviceId)" } else { ($dev.name -replace '^/dev/', '') }
      model = $j.model_name
      type = $j.device.type
      capacity = if ($j.user_capacity.bytes) { [int64]$j.user_capacity.bytes } else { $pd.Size }
      level = $level[0]; result = $level[1]
      temp = $j.temperature.current
      powerOnHours = $j.power_on_time.hours
      written = $written
      wear = $nv.percentage_used
      mediaErrors = $nv.media_errors
      reallocated = $realloc
      usage = if ($pd) { Get-Usage $pd.DeviceId } else { $null }
    }
  }
}

if (-not $drives.Count) {
  foreach ($pd in $physical) {
    $r = $pd | Get-StorageReliabilityCounter
    $passed = switch ($pd.HealthStatus) { 'Healthy' { $true } 'Unhealthy' { $false } default { $null } }
    $level = if ($pd.HealthStatus -eq 'Warning') { @('warn', 'Warning') } else { Get-Level $passed 0 $r.Wear 0 }
    $drives += [ordered]@{
      name = "disk$($pd.DeviceId)"
      model = $pd.FriendlyName
      type = "$($pd.BusType)".ToLower()
      capacity = [int64]$pd.Size
      level = $level[0]; result = $level[1]
      temp = if ($r.Temperature) { $r.Temperature } else { $null }
      powerOnHours = $r.PowerOnHours
      written = $null
      wear = $r.Wear
      mediaErrors = $null
      reallocated = $null
      usage = Get-Usage $pd.DeviceId
    }
  }
}

# ---- The PC itself: CPU, RAM, drive letters, GPU -------------------------------
$os = Get-CimInstance Win32_OperatingSystem
$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
$volumes = @(Get-Volume | Where-Object { $_.DriveLetter -and $_.Size -gt 0 -and $_.DriveType -eq 'Fixed' } |
  Sort-Object DriveLetter | ForEach-Object {
    [ordered]@{ letter = "$($_.DriveLetter):"; name = $_.FileSystemLabel; used = [int64]($_.Size - $_.SizeRemaining); total = [int64]$_.Size }
  })
# GPU from Windows' own counters (any vendor). The WSL agent prefers nvidia-smi when it has it.
$gpu = $null
$util = (Get-Counter '\GPU Engine(*engtype_3D)\Utilization Percentage').CounterSamples | Measure-Object -Property CookedValue -Sum
$vram = (Get-Counter '\GPU Adapter Memory(*)\Dedicated Usage').CounterSamples | Measure-Object -Property CookedValue -Sum
# Prefer a dedicated card over integrated graphics; skip virtual adapters (Parsec, Meta, RDP)
$card = Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Basic|Remote|Virtual|Parsec|Meta' } |
  Sort-Object { if ($_.Name -match 'NVIDIA|Radeon|AMD|Arc') { 0 } else { 1 } } | Select-Object -First 1
if ($util.Count -or $card) {
  $gpu = [ordered]@{
    name = $card.Name
    util = if ($util.Count) { [math]::Min(100, [math]::Round($util.Sum)) } else { $null }
    memUsed = if ($vram.Count) { [int64]$vram.Sum } else { $null }
    memTotal = $null
    temp = $null
  }
}
$hostInfo = [ordered]@{
  cpu = if ($cpu -ne $null) { [int][math]::Round($cpu) } else { $null }
  ram = [ordered]@{ used = [int64](($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) * 1024); total = [int64]($os.TotalVisibleMemorySize * 1024) }
  volumes = $volumes
  gpu = $gpu
}
$hostOut = Join-Path $dir 'host.json'
[IO.File]::WriteAllText("$hostOut.tmp", (ConvertTo-Json -InputObject $hostInfo -Depth 4), (New-Object Text.UTF8Encoding $false))
Move-Item -Force "$hostOut.tmp" $hostOut

# Errors are not shown (the task runs hidden): keep the last run's in drives.log
$errLines = @($Error | Select-Object -First 20 | ForEach-Object { "$($_.ToString()) @ line $($_.InvocationInfo.ScriptLineNumber)" })
Set-Content -Path (Join-Path $dir 'drives.log') -Value $errLines -Encoding UTF8   # empty after a clean run

# Write atomically, UTF-8 without a BOM
$json = ConvertTo-Json -InputObject @($drives) -Depth 4
$tmp = "$out.tmp"
[IO.File]::WriteAllText($tmp, $json, (New-Object Text.UTF8Encoding $false))
Move-Item -Force $tmp $out
