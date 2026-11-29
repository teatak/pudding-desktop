# Private worker of desktop-build.cjs, launched as an interactive scheduled task.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PSNativeCommandUseErrorActionPreference = $false
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
$job = $PSScriptRoot
$request = Get-Content -Raw (Join-Path $job 'request.json') | ConvertFrom-Json
$out = Join-Path $job 'output'
New-Item -ItemType Directory -Path $out -Force -ErrorAction Stop | Out-Null
$result = [ordered]@{formatVersion=1; request=$null; status='failed'; completedArchitectures=@(); artifacts=@(); error=$null;
  validation='host unit tests and target package checks; runtime probes and GUI smoke only for native targets; not Store-installed upgrade or certification'; validationDetails=@()}
$publicRequest = $request | Select-Object id,source,architectures
$result.request = $publicRequest
function Step([string]$Label, [string]$Command, [string[]]$Arguments) {
  "$arch $Label" | Set-Content (Join-Path $out 'stage.txt')
  & $Command @Arguments *> (Join-Path $logs "$Label.log")
  if ($LASTEXITCODE -ne 0) { throw "$arch $Label failed ($LASTEXITCODE); see $Label.log" }
}
try {
  if ($request.id -notmatch '^[a-f0-9]{8}-[a-f0-9]{12}$' -or (Split-Path -Leaf $job) -ne $request.id) { throw 'Invalid job identity' }
  if ($request.source.desktop -notmatch '^[a-f0-9]{40}$' -or $request.source.core -notmatch '^[a-f0-9]{40}$') { throw 'Invalid source identity' }
  if ($request.source.channel -ne 'stable') { throw 'Store builds require a stable version' }
  if (@($request.architectures).Count -lt 1 -or @($request.architectures).Count -gt 2 -or
      @($request.architectures | Select-Object -Unique).Count -ne @($request.architectures).Count) { throw 'Invalid architecture set' }
  foreach ($arch in $request.architectures) {
    if ($arch -notin @('x64','arm64')) { throw 'Invalid architecture' }
    . $request.environmentScript -Arch $arch
    # Discard development overrides from the environment entry point. Only a
    # private, pinned .core/source may be used by this build.
    Get-ChildItem Env:PUDDING_* | Remove-Item
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    $env:PUDDING_RELEASE_CHANNEL = $request.source.channel
    $env:TEMP = Join-Path $job "tmp-$arch"
    $env:TMP = $env:TEMP
    New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
    $logs = Join-Path $out "logs/$arch"
    New-Item -ItemType Directory -Path $logs -Force | Out-Null
    $checkout = Join-Path $job "source-$arch"
    $sourceReady = Join-Path $job "source-$arch.ready"
    if (-not (Test-Path $sourceReady)) {
      # Only this job's incomplete clone is replaced; completed checkpoints are kept.
      if (Test-Path $checkout) { Remove-Item $checkout -Recurse -Force }
      Step 'clone' 'git.exe' @('-c','core.autocrlf=false','clone','--no-checkout',(Join-Path $job 'desktop.bundle'),$checkout)
      Set-Location $checkout
      Step 'line-endings' 'git.exe' @('config','core.autocrlf','false')
      Step 'checkout' 'git.exe' @('checkout','--detach',$request.source.desktop)
      New-Item -ItemType Directory -Path '.core' | Out-Null
      Step 'core-clone' 'git.exe' @('-c','core.autocrlf=false','clone','--no-checkout',(Join-Path $job 'core.bundle'),'.core/source')
      Step 'core-line-endings' 'git.exe' @('-C','.core/source','config','core.autocrlf','false')
      Step 'core-checkout' 'git.exe' @('-C','.core/source','checkout','--detach',$request.source.core)
      'ready' | Set-Content $sourceReady
    }
    Set-Location $checkout
    $stamp = [DateTime]::UtcNow.ToString('yyyyMMddHHmmssfff')
    & node.exe 'scripts/windows-build-worker.cjs' $job $arch *> (Join-Path $logs "worker-$stamp.log")
    if ($LASTEXITCODE -ne 0) { throw "$arch worker failed; see worker-$stamp.log and stage checkpoints" }
    $stem = "Pudding-$($request.source.version)-windows-$arch"
    $names = @("$stem.appx")
    $artifacts = Join-Path $out "artifacts/$arch"
    New-Item -ItemType Directory -Path $artifacts -Force | Out-Null
    foreach ($name in $names) {
      $file = Join-Path $artifacts $name
      Copy-Item (Join-Path 'dist/windows' $name) $file
      $result.artifacts += @{path="$arch/$name"; size=(Get-Item $file).Length; sha256=(Get-FileHash -Algorithm SHA256 $file).Hash.ToLowerInvariant();
        signing='unsigned-store-submission'}
    }
    Get-ChildItem $env:TEMP -Directory -Filter 'pudding-package-results-*' | ForEach-Object { Copy-Item $_.FullName (Join-Path $logs $_.Name) -Recurse }
    $result.validationDetails += Get-Content -Raw (Join-Path $out "validation-$arch.json") | ConvertFrom-Json
    $result.completedArchitectures += $arch
  }
  $result.status = 'passed'
} catch {
  $result.error = $_.Exception.Message
  $_ | Out-String | Set-Content (Join-Path $out 'failure.txt')
} finally {
  $result.status | Set-Content (Join-Path $out 'stage.txt')
  $result | ConvertTo-Json -Depth 12 | Set-Content -Encoding utf8 (Join-Path $out 'result.json.tmp')
  Move-Item (Join-Path $out 'result.json.tmp') (Join-Path $out 'result.json')
}
if ($result.status -ne 'passed') { exit 1 }
