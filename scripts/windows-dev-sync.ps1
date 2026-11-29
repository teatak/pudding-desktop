# Sync source over SSH, then open the existing launcher in the logged-in desktop.
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
$r=Get-Content -Raw (Join-Path $PSScriptRoot 'request.json') | ConvertFrom-Json
. $r.environmentScript -Arch arm64
Remove-Item Env:PUDDING_CORE_DIR -ErrorAction SilentlyContinue
function Git([string[]]$Arguments) {
  $text=& git.exe @Arguments
  if($LASTEXITCODE) {throw "git $Arguments failed"}
  return ($text | Out-String).Trim()
}
function Clean([string]$Directory) {
  if((Git @('-C',$Directory,'rev-parse','--show-toplevel')).Replace('\','/').TrimEnd('/') -ine $Directory.Replace('\','/').TrimEnd('/')) {throw 'Expected repository root'}
  if(Git @('-C',$Directory,'status','--porcelain')) {throw "Local changes in $Directory; nothing overwritten"}
}
function DependencyKey([string]$Directory) {
  return ((Get-FileHash (Join-Path $Directory 'package.json'),(Join-Path $Directory 'package-lock.json')).Hash -join ':')
}
$sessions=(& quser.exe $env:USERNAME 2>$null | Out-String)
if($LASTEXITCODE -or $sessions -notmatch '\sconsole\s+\d+') {throw 'Log into the Windows desktop first'}
if((& node.exe -p 'process.arch') -ne 'arm64') {throw 'ARM64 Node required'}
if(-not(Test-Path $r.launcherScript)) {throw 'Development launcher missing'}
Set-Location $r.checkout
$root=(Get-Location).Path
Clean $root
$busy=Get-CimInstance Win32_Process | Where-Object {
  $_.Name -in @('node.exe','electron.exe','puddingd.exe') -and
  (($_.ExecutablePath -and $_.ExecutablePath.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)) -or
   ($_.CommandLine -and $_.CommandLine.Replace('/','\').Contains($root,[StringComparison]::OrdinalIgnoreCase)))
}
if($busy) {throw 'Exit this ARM64 development app before syncing again'}
$core=Join-Path $root '.core/source'
if(Test-Path $core) {Clean $core}
$before=@{'.'=(DependencyKey '.');'web'=(DependencyKey 'web')}
Git @('config','core.autocrlf','false') | Out-Null
Git @('fetch',(Join-Path $PSScriptRoot 'desktop.bundle'),'HEAD') | Out-Null
if((Git @('rev-parse','FETCH_HEAD')) -ne $r.desktop) {throw 'Transferred source mismatch'}
Git @('merge','--ff-only',$r.desktop) | Out-Null
if((Git @('rev-parse','HEAD')) -ne $r.desktop) {throw 'VM checkout is ahead of the requested commit'}
if((Get-Content -Raw core.lock.json | ConvertFrom-Json).commit -ne $r.core) {throw 'Core pin mismatch'}
if(-not(Test-Path $core)) {
  Git @('-c','core.autocrlf=false','clone','--no-checkout',(Join-Path $PSScriptRoot 'core.bundle'),$core) | Out-Null
  Git @('-C',$core,'remote','set-url','origin','https://github.com/teatak/pudding-core.git') | Out-Null
  Git @('-C',$core,'checkout','--detach',$r.core) | Out-Null
}
Git @('-C',$core,'fetch',(Join-Path $PSScriptRoot 'core.bundle'),'HEAD') | Out-Null
if((Git @('-C',$core,'rev-parse','FETCH_HEAD')) -ne $r.core) {throw 'Transferred core mismatch'}
foreach($dir in @('.','web')) {
  $modules=Join-Path $dir 'node_modules'
  if((Test-Path $modules) -and ((Get-Item $modules).Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Dependencies must belong to this checkout'}
  $installed=Join-Path $modules '.package-lock.json'
  if($before[$dir] -ne (DependencyKey $dir) -or -not(Test-Path $installed)) {
    Write-Output "Installing $dir dependencies..."
    & npm.cmd --prefix $dir ci --no-audit --no-fund
    if($LASTEXITCODE) {
      Remove-Item $installed -Force -ErrorAction SilentlyContinue
      throw "Dependency installation failed: $dir"
    }
  } else {Write-Output "$dir dependencies unchanged"}
}
# SSH has no interactive desktop. This short-lived task opens a normal PowerShell
# window; the launcher and app outlive the task and the Mac SSH connection.
$task='Pudding Dev Launch '+[Guid]::NewGuid().ToString('N')
$quote={param($s) "'"+$s.Replace("'","''")+"'"}
$start="Start-Process -FilePath $(& $quote $r.powershell) -WorkingDirectory $(& $quote $r.checkout) -ArgumentList @('-NoLogo','-NoProfile','-NoExit','-File', $(& $quote ('"'+$r.launcherScript+'"')))"
$encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($start))
$action=New-ScheduledTaskAction -Execute $r.powershell -Argument "-NoLogo -NoProfile -NonInteractive -EncodedCommand $encoded"
$principal=New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $task -Action $action -Principal $principal | Out-Null
try {
  Start-ScheduledTask -TaskName $task
  $deadline=[DateTime]::UtcNow.AddSeconds(30)
  do {
    Start-Sleep -Milliseconds 500
    $state=Get-ScheduledTask -TaskName $task
    $info=Get-ScheduledTaskInfo -TaskName $task
    if([DateTime]::UtcNow -gt $deadline) {throw 'Desktop launch task did not finish'}
  } while($state.State -eq 'Running' -or $info.LastTaskResult -in @(267009,267011))
  if($info.LastTaskResult -ne 0) {throw "Desktop launch failed: $($info.LastTaskResult)"}
} finally {Unregister-ScheduledTask -TaskName $task -Confirm:$false}
