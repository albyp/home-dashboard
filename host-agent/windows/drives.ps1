# home-dashboard: drive health on Windows, for a machine whose host agent runs in WSL
# (WSL only sees virtual disks). Runs as SYSTEM from a scheduled task every 5 minutes
# (see install.ps1) and writes one JSON file that the WSL agent merges in:
#   C:\ProgramData\home-dashboard\drives.json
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
$smartctl = @("$env:ProgramFiles\smartmontools\bin\smartctl.exe", (Get-Command smartctl.exe).Source) |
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

# Errors are not shown (the task runs hidden): keep the last run's in drives.log
$Error | Select-Object -First 20 | ForEach-Object { "$($_.ToString()) @ line $($_.InvocationInfo.ScriptLineNumber)" } |
  Set-Content -Path (Join-Path $dir 'drives.log') -Encoding UTF8

# Write atomically, UTF-8 without a BOM
$json = ConvertTo-Json -InputObject @($drives) -Depth 4
$tmp = "$out.tmp"
[IO.File]::WriteAllText($tmp, $json, (New-Object Text.UTF8Encoding $false))
Move-Item -Force $tmp $out
