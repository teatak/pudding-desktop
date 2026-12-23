param([string]$BuildRoot, [object[]]$Jobs)
$ErrorActionPreference = 'Stop'

function Assert-PlainPath([string]$Path) {
  while ($Path) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked build path: $Path" }
    $Path = Split-Path -LiteralPath $Path
  }
}

function Assert-Hash([string]$Path, [string]$Expected) {
  Assert-PlainPath $Path
  if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Expected) { throw "Changed build file: $Path" }
}

# Validate both jobs before deleting anything. Paths come from the coordinator,
# never from the contents of a file on the VM.
$targets = foreach ($entry in $Jobs) {
  $id = $entry.id
  $arch = $entry.arch
  if ($id -cnotmatch '^[a-f0-9]{8}-[a-f0-9]{12}$' -or $arch -notin @('x64','arm64') -or
      $entry.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid Windows cleanup identity' }
  $job = Join-Path $BuildRoot $id
  Assert-Hash (Join-Path $job 'request.json') $entry.requestHash
  Assert-Hash (Join-Path $job 'output/result.json') $entry.resultHash
  $package = Join-Path $job "output/artifacts/$arch/Pudding-$($entry.version)-windows-$arch.appx"
  if (Test-Path -LiteralPath $package) { Assert-Hash $package $entry.packageHash }
  foreach ($relative in @("source-$arch", "source-$arch.ready", "tmp-$arch", 'desktop.bundle', 'core.bundle')) {
    $target = Join-Path $job $relative
    if (Test-Path -LiteralPath $target) { Assert-PlainPath $target; $target }
  }
  if (Test-Path -LiteralPath $package) { $package }
}

$tasks = Get-ScheduledTask | Where-Object { $_.State -in @('Running','Queued') }
$processes = Get-CimInstance Win32_Process
foreach ($entry in $Jobs) {
  $id = $entry.id
  if ($tasks.TaskName -contains "Pudding Build $id" -or
      ($processes | Where-Object { $_.ProcessId -ne $PID -and ($_.CommandLine -like "*$id*" -or $_.ExecutablePath -like "*$id*") })) {
    throw "Windows build is still active: $id"
  }
}
foreach ($target in $targets) {
  Assert-PlainPath $target
  Remove-Item -LiteralPath $target -Recurse -Force
}
ConvertTo-Json -InputObject @($Jobs.id) -Compress
