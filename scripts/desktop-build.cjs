#!/usr/bin/env node
// Build candidates only: no tags, uploads, Store submissions or installed-app changes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {spawn, execFileSync} = require('node:child_process');
const {readLock, resolveCore} = require('./core-dependency.cjs');
const {resolveReleaseChannel} = require('../packaging/release-channel.cjs');
const {sha256File,expectedAssetNames} = require('./release-metadata.cjs');
const {windowsPath, sshArgs, quotePS, psCommand} = require('./windows-vm.cjs');
const session = require('./build-session.cjs');
const root = path.resolve(__dirname, '..');

function options(argv) {
  const value = {platform: 'all', arch: 'all', plan: false};
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    if (name === '--plan' && !value.plan) { value.plan = true; continue; }
    const key = {'--platform':'platform', '--arch':'arch', '--config':'config', '--resume':'resume'}[name];
    assert.ok(key && argv[i + 1] && !argv[i + 1].startsWith('--'), 'usage: desktop-build.cjs [--platform all|mac|windows] [--arch all|x64|arm64] [--config file] [--resume build-result.json] [--plan]');
    assert.ok(!value['seen-' + key], `duplicate ${name}`);
    value['seen-' + key] = true;
    value[key] = argv[++i];
  }
  assert.ok(['all','mac','windows'].includes(value.platform), 'invalid platform');
  assert.ok(['all','x64','arm64'].includes(value.arch), 'invalid Windows architecture');
  if (value.platform === 'mac') assert.ok(!value['seen-arch'], 'Mac builds both architectures; Windows options do not apply');
  if (value.resume) assert.ok(!value['seen-platform'] && !value['seen-arch'], 'resume uses the original platform and architecture set');
  return value;
}
function readConfig(file) {
  assert.ok(file, 'Windows builds require --config <local JSON>; see docs/desktop-build.md');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(config).sort(), ['host','identityFile','knownHostsFile','powershell','environmentScript','buildRoot'].sort(), 'unexpected/missing VM configuration fields');
  assert.match(config.host, /^[A-Za-z0-9_.-]+@[A-Za-z0-9][A-Za-z0-9.-]*$/, 'host must be user@host (no shell arguments)');
  for (const key of ['identityFile','knownHostsFile']) {
    config[key] = path.resolve(config[key].replace(/^~\//, os.homedir() + '/'));
    assert.ok(fs.statSync(config[key]).isFile(), `missing ${key}`);
  }
  for (const key of ['powershell','environmentScript','buildRoot']) windowsPath(config[key]);
  return config;
}
function git(cwd, args) { return execFileSync('git', args, {cwd, encoding:'utf8'}).trim(); }
function sourceIdentity(cwd) {
  assert.equal(git(cwd, ['status','--porcelain']), '', 'commit changes before building; uncommitted files are never copied');
  const version = require('./release-gate.cjs').validateManifestVersions(
    JSON.parse(fs.readFileSync(path.join(cwd,'package.json'))), JSON.parse(fs.readFileSync(path.join(cwd,'package-lock.json'))));
  const channel = version.includes('-beta.') ? 'preview' : 'stable';
  resolveReleaseChannel(channel, version);
  return {desktop:git(cwd,['rev-parse','HEAD']), core:readLock(cwd).commit, version, channel};
}
async function run(command, args, {cwd = root, env = process.env, log, capture = false} = {}) {
  const fd = log ? fs.openSync(log, 'a') : undefined;
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(command, args, {cwd, env, stdio:['ignore', capture ? 'pipe' : fd ?? 'inherit', fd ?? 'inherit']});
      let output = '';
      child.stdout?.on('data', data => { output += data; });
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve(output.trim()) : reject(new Error(`${path.basename(command)} exited ${code}${log ? `; see ${log}` : ''}`)));
    });
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
function remote(config, script) { return run('ssh', [...sshArgs(config),config.host,psCommand(config,script)], {capture:true}); }
function artifactNames(request, arch) {
  const stem = `Pudding-${request.source.version}-windows-${arch}`;
  return [stem + '.appx'];
}
function verifyReceipt(directory, request, receipt) {
  assert.equal(receipt.formatVersion, 1);
  assert.deepEqual(receipt.request, request, 'receipt must identify this exact job, source and architecture set');
  assert.ok(['passed','failed'].includes(receipt.status));
  assert.ok(Array.isArray(receipt.artifacts));
  const expected = new Set(request.architectures.flatMap(arch => artifactNames(request, arch).map(name => `${arch}/${name}`)));
  const seen = new Set();
  for (const asset of receipt.artifacts) {
    assert.ok(expected.has(asset.path) && !seen.has(asset.path), 'unexpected/duplicate artifact');
    seen.add(asset.path);
    const file = path.join(directory, 'artifacts', asset.path);
    assert.ok(fs.lstatSync(file).isFile() && !fs.lstatSync(path.dirname(file)).isSymbolicLink(), 'artifact must be a regular file');
    assert.equal(fs.statSync(file).size, asset.size, 'artifact size mismatch');
    assert.equal(sha256File(file), asset.sha256, 'artifact checksum mismatch');
  }
  if (receipt.status === 'passed') {
    assert.deepEqual(seen, expected, 'incomplete artifact set');
    assert.deepEqual(receipt.completedArchitectures, request.architectures, 'each architecture must pass packaging and smoke');
  }
  return receipt;
}
function windowsTaskScript(config,job,task) {
  return `
$action = New-ScheduledTaskAction -Execute ${quotePS(config.powershell)} -Argument ${quotePS(`-NoLogo -NoProfile -NonInteractive -File "${job}/windows-build-job.ps1"`)}
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 2) -Priority 4
Register-ScheduledTask -TaskName ${quotePS(task)} -Action $action -Principal $principal -Settings $settings | Out-Null
Start-ScheduledTask -TaskName ${quotePS(task)}
`;
}
async function buildWindows(config, request, output, bundles, dependencies = {}) {
  const remoteCall = dependencies.remote || remote;
  const transfer = dependencies.transfer || (args => run('scp', args));
  const delay = dependencies.delay || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const job = `${config.buildRoot}/${request.id}`, task = `Pudding Build ${request.id}`;
  const destination = path.join(output, 'windows');
  // Keep this recovery pointer even if the connection drops after starting the task.
  const pointer = path.join(output,'windows-job.json');
  const identity = {host:config.host,job,task,request,environmentScript:config.environmentScript,powershell:config.powershell};
  if (fs.existsSync(pointer)) assert.deepEqual(JSON.parse(fs.readFileSync(pointer)),identity,'Windows job configuration changed');
  else session.writeJSON(pointer,identity);
  const intent = path.join(output,'windows-start-intent.json');
  if(dependencies.retryFailed) {
    // Only an explicit failed receipt may restart this same workspace. A lost
    // response reconnects the running task instead of registering a duplicate.
    await remoteCall(config, `
$task = Get-ScheduledTask -TaskName ${quotePS(task)} -ErrorAction SilentlyContinue
$resultFile = ${quotePS(job+'/output/result.json')}
if ($task -and $task.State -eq 'Running') { }
elseif (Test-Path $resultFile) {
  $previous = Get-Content -Raw $resultFile | ConvertFrom-Json
  if ($previous.status -eq 'failed') {
    if ($previous.request.id -ne ${quotePS(request.id)}) { throw 'Retry job identity mismatch' }
    Move-Item $resultFile ($resultFile + '.failed-' + [DateTime]::UtcNow.Ticks)
    if ($task) { $task | Unregister-ScheduledTask -Confirm:$false }
    ${windowsTaskScript(config,job,task)}
  } elseif ($previous.status -ne 'passed') { throw 'Unknown job result' }
} elseif (-not $task) { throw 'Retry start outcome unknown; inspect recorded job' }
`);
    if(fs.existsSync(destination)) fs.renameSync(destination,path.join(output,`windows-failed-${Date.now()}`));
  }
  const existing = JSON.parse(await remoteCall(config, `
$task = Get-ScheduledTask -TaskName ${quotePS(task)} -ErrorAction SilentlyContinue
@{task=($null -ne $task); done=(Test-Path ${quotePS(job+'/output/result.json')})} | ConvertTo-Json -Compress`));
  if (!existing.task && !existing.done) {
    assert.ok(!fs.existsSync(intent),'Windows start outcome is unknown; inspect the recorded task/job before retrying, do not start a duplicate');
    await remoteCall(config, `New-Item -ItemType Directory -Path ${quotePS(job)} -Force | Out-Null`);
    const requestFile = path.join(output,'request.json');
    fs.writeFileSync(requestFile, JSON.stringify({...request, environmentScript:config.environmentScript},null,2));
    await transfer([...sshArgs(config),bundles.desktop,bundles.core,requestFile,path.join(root,'scripts/windows-build-job.ps1'),`${config.host}:${job}/`]);
    await remoteCall(config, `
$sessions = (& quser.exe $env:USERNAME 2>$null | Out-String)
if ($LASTEXITCODE -ne 0 -or $sessions -notmatch '\\sconsole\\s+\\d+') { throw 'Log into the Windows console desktop before building' }
if (-not (Test-Path ${quotePS(config.environmentScript)})) { throw 'Toolchain environment script is missing' }
$parseErrors=$null; $tokens=$null
[Management.Automation.Language.Parser]::ParseFile(${quotePS(job + '/windows-build-job.ps1')},[ref]$tokens,[ref]$parseErrors) | Out-Null
if ($parseErrors.Count) { throw ($parseErrors | Out-String) }`);
    session.writeJSON(intent,identity);
    const start = windowsTaskScript(config,job,task);
    await remoteCall(config, start);
    console.log(`Windows job started: ${task}`);
  }
  let completed = false, lastStage = '';
  try {
    const deadline = Date.now() + 125 * 60 * 1000;
    while (Date.now() < deadline) {
      const state = JSON.parse(await remoteCall(config, `
$task = Get-ScheduledTask -TaskName ${quotePS(task)} -ErrorAction SilentlyContinue
$code = if ($task) { (Get-ScheduledTaskInfo -TaskName ${quotePS(task)}).LastTaskResult } else { -1 }
# The worker publishes its receipt before exiting. Check it after sampling task state.
$done = Test-Path ${quotePS(job + '/output/result.json')}
$stage = if (Test-Path ${quotePS(job + '/output/stage.txt')}) { Get-Content -Raw ${quotePS(job + '/output/stage.txt')} } else { 'starting' }
if ($task -and $task.State -ne 'Running' -and $code -eq 267011 -and -not $done) { Start-ScheduledTask -TaskName ${quotePS(task)} }
@{done=$done; stage=$stage.Trim(); state=[string]$task.State; code=$code} | ConvertTo-Json -Compress`));
      if (state.stage !== lastStage) { lastStage = state.stage; console.log(`Windows: ${lastStage}`); }
      if (state.done && state.state !== 'Running') { completed = true; break; }
      if (state.state !== 'Running' && state.code !== 267009 && state.code !== 267011) { const error=new Error(`Windows task stopped without a completed receipt (code ${state.code}); see ${job}`); if (state.code !== -1) error.code='BUILD_JOB_STOPPED'; throw error; }
      await delay(15000);
    }
    assert.ok(completed, `Windows build timed out; inspect ${task}; artifacts remain at ${job}`);
    // scp into a fresh staging directory; retrying must not nest output/output.
    const staging = fs.mkdtempSync(path.join(output,'download-'));
    await transfer([...sshArgs(config),'-r',`${config.host}:${job}/output`,staging]);
    assert.ok(!fs.existsSync(destination),'Windows output already retrieved; use its receipt');
    fs.renameSync(path.join(staging,'output'),destination);
    fs.rmdirSync(staging);
    const receipt = verifyReceipt(destination, request, JSON.parse(fs.readFileSync(path.join(destination,'result.json'))));
    assert.equal(receipt.status, 'passed', receipt.error || 'Windows checks failed');
    return receipt;
  } finally {
    // Never unregister a running task on a transient SSH failure. Its two-hour
    // limit remains in force; the recovery pointer identifies only our task.
    if (completed) await remoteCall(config, `Get-ScheduledTask -TaskName ${quotePS(task)} -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false`);
  }
}
function buildEnvironment(env, source) {
  const clean = {...env, PUDDING_RELEASE_CHANNEL:source.channel};
  for (const key of Object.keys(clean)) {
    if (key.startsWith('PUDDING_') && !['PUDDING_RELEASE_CHANNEL','PUDDING_MAC_IDENTITY','PUDDING_MAC_TEAM_ID','PUDDING_MAC_WEBAUTHN_PROFILE','PUDDING_NOTARY_PROFILE'].includes(key)) delete clean[key];
  }
  delete clean.ELECTRON_RUN_AS_NODE;
  return clean;
}
function collectMacArtifacts(releaseDirectory, destination, source) {
  // Share the release manifest's exact asset list. Builder also writes diagnostic
  // YAML files; a file extension is not evidence that something is a release asset.
  const names = expectedAssetNames(`v${source.version}`, source.channel);
  for (const name of names) assert.ok(fs.lstatSync(path.join(releaseDirectory, name)).isFile(), `missing Mac artifact: ${name}`);
  fs.mkdirSync(destination);
  return names.map(name => {
    const file = path.join(destination, name);
    fs.copyFileSync(path.join(releaseDirectory, name), file);
    return {path:name, size:fs.statSync(file).size, sha256:sha256File(file)};
  });
}
async function buildMac(request, output, bundles) {
  const directory=path.join(output,'mac'),checkout=path.join(directory,'source');
  fs.mkdirSync(directory,{recursive:true});
  const {buildMacPackagingEnvironment,validateNotaryCredentials}=require('../packaging/macos-release-env.cjs');
  const env=buildMacPackagingEnvironment(buildEnvironment(process.env,request.source));
  const signing=require('../packaging/macos-webauthn.cjs').releaseWebAuthnSigning({
    identity:env.PUDDING_MAC_IDENTITY,teamID:env.PUDDING_MAC_TEAM_ID || '',
    profilePath:env.PUDDING_MAC_WEBAUTHN_PROFILE,appID:'com.teatak.pudding',outputDir:path.join(directory,'signing'),
  });
  env.PUDDING_MAC_WEBAUTHN_PROFILE=signing.provisioningProfile;
  env.GOCACHE=path.join(directory,'go-cache');
  const signingIdentity={identity:env.PUDDING_MAC_IDENTITY,teamID:env.PUDDING_MAC_TEAM_ID || '',profileHash:sha256File(signing.provisioningProfile)};
  const step=require('./build-stages.cjs').stages(path.join(directory,'stages.json'),{request,executor:executorIdentity(),signing:signingIdentity},
    {onStage:(name,reused)=>{session.writeJSON(path.join(output,'stage.json'),{stage:name,reused});console.log(`Mac: ${name}${reused?' (reused)':''}`);}});
  const command=(name,deps,cmd,args,outputs=[],cwd=checkout)=>step(name,deps,
    generation=>run(cmd,args,{cwd,env,log:path.join(directory,`${name}-${generation}.log`)}),outputs.map(p=>path.join(checkout,p)));
  // Failed clone/checkouts are private to this candidate; completed sources stay in place.
  await step('source',[],async()=>{
    fs.rmSync(checkout,{recursive:true,force:true});
    await run('git',['clone','--no-checkout',bundles.desktop,checkout],{cwd:directory});
    await run('git',['checkout','--detach',request.source.desktop],{cwd:checkout});
    fs.mkdirSync(path.join(checkout,'.core'));
    await run('git',['clone','--no-checkout',bundles.core,'.core/source'],{cwd:checkout});
    await run('git',['checkout','--detach',request.source.core],{cwd:path.join(checkout,'.core/source')});
  },[path.join(checkout,'.git/HEAD'),path.join(checkout,'.core/source/.git/HEAD')]);
  assert.equal(git(checkout,['status','--porcelain']),'','private Desktop checkout changed');
  assert.equal(git(path.join(checkout,'.core/source'),['status','--porcelain']),'','private Core checkout changed');
  if(process.arch==='arm64') {
    await command('audio-dependency',['source'],'bash',['scripts/prepare-abseil.sh'],['.core/source/dist/deps/abseil'],path.join(checkout,'.core/source'));
    env.PKG_CONFIG_PATH=[path.join(checkout,'.core/source/dist/deps/abseil/lib/pkgconfig'),env.PKG_CONFIG_PATH].filter(Boolean).join(':');
  }
  await command('dependencies',['source'],'npm',['ci'],['node_modules/.package-lock.json','node_modules/electron-builder/package.json']);
  await command('web-dependencies',['source'],'npm',['--prefix','web','ci'],['web/node_modules/.package-lock.json','web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron']);
  await command('core-tests',process.arch==='arm64'?['audio-dependency']:['source'],'node',['scripts/core-dependency.cjs','run','make','test']);
  await command('electron-tests',['dependencies','web-dependencies'],'npm',['run','test:electron']);
  await command('web-tests',['web-dependencies'],'npm',['--prefix','web','test']);
  await command('web-build',['web-tests'],'make',['schema-check','web-build'],['web/dist','web/contracts']);
  await command('browser-test-daemon',['core-tests'],'node',
    ['scripts/core-dependency.cjs','run','make','daemon',`DAEMON_OUT=${path.join(checkout,'bin','puddingd')}`],['bin/puddingd']);
  await command('browser-regression',['electron-tests','web-build','browser-test-daemon'],'node',['scripts/browser-regression.cjs','--output','dist/browser-regression'],['dist/browser-regression']);
  env.PUDDING_PACKAGING_PIPELINE='1';
  for(const arch of ['arm64','x64']) {
    await command(`runtime-${arch}`,['core-tests','web-build'],'bash',['packaging/macos/prepare-runtime.sh',arch],[`dist/runtime/${arch}`]);
    await command(`widget-${arch}`,['web-dependencies'],'node',['-e',`require('./scripts/widget-runtime.cjs').prepare('${arch}')`],[`dist/widget-runtime/${arch}`]);
  }
  await command('legal',['runtime-arm64','runtime-x64','widget-arm64','widget-x64','dependencies'],'node',['scripts/generate-third-party-notices.cjs'],['dist/legal']);
  for(const arch of ['arm64','x64']) {
    const part=path.join(checkout,'dist/release-parts',arch);
    await step(`signed-${arch}`,['legal','electron-tests','web-build','browser-regression',`runtime-${arch}`],async generation=>{
      validateNotaryCredentials(env);
      fs.rmSync(part,{recursive:true,force:true});
      await run(path.join(checkout,'node_modules/.bin/electron-builder'),['--config','packaging/electron-builder.config.cjs',`--${arch}`,'--publish','never',`--config.directories.output=${part}`],
        {cwd:checkout,env,log:path.join(directory,`signed-${arch}-${generation}.log`)});
    },[part]);
  }
  await step('merge',['signed-arm64','signed-x64'],()=>require('./mac-release-parts.cjs').mergeMacParts(
    path.join(checkout,'dist/release-parts'),path.join(checkout,'dist/release'),request.source),[path.join(checkout,'dist/release')]);
  await command('package-verification',['merge'],'node',['scripts/verify-desktop-release.cjs']);
  const destination=path.join(directory,'artifacts');
  fs.rmSync(destination,{recursive:true,force:true});
  const artifacts=collectMacArtifacts(path.join(checkout,'dist/release'),destination,request.source);
  const result={formatVersion:1,request,status:'passed',artifacts,validation:'storage preflight, tests including source Electron browser regression, per-architecture signing/notarization and package verification; no installed upgrade test'};
  session.writeJSON(path.join(directory,'result.json'),result);
  return result;
}
function executorIdentity() {
  const files=['desktop-build.cjs','build-session.cjs','mac-build-worker.cjs','windows-build-job.ps1','windows-build-worker.cjs','build-stages.cjs','release-upgrade-check.cjs','mac-release-parts.cjs'];
  return {go:execFileSync('go',['version'],{encoding:'utf8'}).trim(),xcode:execFileSync('xcodebuild',['-version'],{encoding:'utf8'}).trim(),node:process.version,npm:execFileSync('npm',['--version'],{encoding:'utf8'}).trim(),arch:process.arch,host:os.hostname(),
    scripts:Object.fromEntries(files.map(name=>[name,sha256File(path.join(__dirname,name))]))};
}
function verifyUnit(output,state,name,unit) {
  const attempt=unit.attempts.at(-1);
  assert.ok(attempt,'missing build provenance');
  if(name==='mac') {
    assert.deepEqual(unit.result.request,state.request);
    const candidate={formatVersion:1,request:state.request,results:[{platform:'mac',status:'passed',result:unit.result}]};
    // Use the same verifier as publication, including committed source metadata.
    require('./release-candidate.cjs').validateMacReceipt(candidate,path.join(output,'mac','artifacts'),root);
  } else {
    const arch=name.slice(8);
    assert.deepEqual(attempt.request.source,state.request.source);
    assert.deepEqual(attempt.request.architectures,[arch]);
    assert.equal(unit.result.status,'passed');
    verifyReceipt(path.join(output,'windows'),attempt.request,unit.result);
  }
}
function promoteDirectory(from,to) {
  if(fs.existsSync(to)) return; // Crash after rename: verification below still checks every byte.
  fs.mkdirSync(path.dirname(to),{recursive:true});
  fs.renameSync(from,to);
}
async function macWorker(attemptDirectory,output,request) {
  const resultFile=path.join(attemptDirectory,'worker-result.json');
  const marker=path.join(attemptDirectory,'worker.json');
  if(!fs.existsSync(resultFile) && !fs.existsSync(marker)) {
    const intent=path.join(attemptDirectory,'launch.json');
    assert.ok(!fs.existsSync(intent),'Mac launch outcome is unknown; wait for its worker record before resuming');
    session.writeJSON(path.join(attemptDirectory,'request.json'),request);
    session.writeJSON(intent,{request});
    const fd=fs.openSync(path.join(attemptDirectory,'worker.log'),'a');
    try {
      const child=spawn(process.execPath,[path.join(__dirname,'mac-build-worker.cjs'),attemptDirectory,output],
        {cwd:root,env:process.env,detached:true,stdio:['ignore',fd,fd]});
      await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',error=>{
        session.writeJSON(resultFile,{status:'failed',request,error:error.message});reject(error);
      });});
      session.writeJSON(marker,{pid:child.pid,request});
      child.unref();
    } finally { fs.closeSync(fd); }
  }
  const deadline=Date.now()+125*60*1000;
  let lastStage='';
  while(!fs.existsSync(resultFile)) {
    const stageFile=path.join(attemptDirectory,'stage.json');
    if(fs.existsSync(stageFile)) {
      const stage=JSON.parse(fs.readFileSync(stageFile)).stage;
      if(stage!==lastStage) {console.log(`Mac: ${stage}`);lastStage=stage;}
    }
    const worker=JSON.parse(fs.readFileSync(marker));
    assert.deepEqual(worker.request,request,'Mac worker source mismatch');
    if(!session.alive(worker.pid,true)) {
      // No member of the detached process group remains; a new attempt is safe.
      if(!fs.existsSync(resultFile)) session.writeJSON(resultFile,{status:'failed',request,error:'Mac worker stopped without a completed receipt'});
      break;
    }
    assert.ok(Date.now()<deadline,'Mac worker still running; resume this build to reconnect');
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  const result=JSON.parse(fs.readFileSync(resultFile));
  assert.deepEqual(result.request,request,'Mac worker source mismatch');
  assert.equal(result.status,'passed',result.error||'Mac build failed');
  return result.result;
}
async function executeUnit(name,unit,state,output,config,bundles,save) {
  let attempt=unit.attempts.at(-1);
  if(attempt) {
    const directory=path.join(output,attempt.directory);
    const resultFile=path.join(directory,name==='mac'?'worker-result.json':'windows/result.json');
    if(name==='mac' && !fs.existsSync(resultFile) && fs.existsSync(path.join(directory,'worker.json'))) {
      const worker=JSON.parse(fs.readFileSync(path.join(directory,'worker.json')));
      assert.deepEqual(worker.request,attempt.request,'Mac worker source mismatch');
      if(!session.alive(worker.pid,true) && !fs.existsSync(resultFile)) {
        session.writeJSON(resultFile,{status:'failed',request:attempt.request,error:'Mac worker stopped without a completed receipt'});
      }
    }
    if(attempt.terminal) attempt=null;
    else if(name==='mac' && fs.existsSync(resultFile) && JSON.parse(fs.readFileSync(resultFile)).status==='failed') {
      const marker=path.join(directory,'worker.json');
      if(fs.existsSync(marker)) assert.ok(!session.alive(JSON.parse(fs.readFileSync(marker)).pid,true),'failed Mac worker is still exiting; resume after it stops');
      const history=path.join(directory,`failed-${Date.now()}`);fs.mkdirSync(history);
      for(const name of ['worker-result.json','worker.json','launch.json']) {
        const file=path.join(directory,name);if(fs.existsSync(file))fs.renameSync(file,path.join(history,name));
      }
    }
  }
  if(!attempt) {
    const id=`${state.request.source.desktop.slice(0,8)}-${crypto.randomBytes(6).toString('hex')}`;
    attempt={id,directory:`attempts/${name}/${id}`,request:name==='mac'?state.request:
      {id,source:state.request.source,architectures:[name.slice(8)]}};
    unit.attempts.push(attempt);
    fs.mkdirSync(path.join(output,attempt.directory),{recursive:true});
  }
  unit.status='running';delete unit.error;save();
  const directory=path.join(output,attempt.directory);
  if(name==='mac') {
    const result=await macWorker(directory,output,attempt.request);
    promoteDirectory(path.join(directory,'mac'),path.join(output,'mac'));
    return result;
  }
  let result;
  const file=path.join(directory,'windows/result.json');
  try {
    const previous=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):undefined;
    result=previous?.status==='passed'?previous:await buildWindows(config,attempt.request,directory,bundles,{retryFailed:previous?.status==='failed'});
  } catch(error) {
    if(error.code==='BUILD_JOB_STOPPED') {attempt.terminal=true;save();}
    throw error;
  }
  assert.equal(result.status,'passed',result.error||'Windows build failed');
  const arch=name.slice(8);
  promoteDirectory(path.join(directory,'windows/artifacts',arch),path.join(output,'windows/artifacts',arch));
  verifyReceipt(path.join(output,'windows'),attempt.request,result);
  return result;
}
async function main(argv, {onPlatformReady} = {}) {
  assert.equal(process.platform,'darwin','start this orchestrator on macOS');
  assert.equal(Number(process.versions.node.split('.')[0]),24,'release builds require Node.js 24; use the configured toolchain PATH');
  const opt=options(argv), source=sourceIdentity(root), executor=executorIdentity();
  if(process.env.PUDDING_APP_VERSION) assert.equal(process.env.PUDDING_APP_VERSION,source.version,'version overrides are not supported; commit the version first');
  let state,output;
  if(opt.resume) {
    const receipt=path.resolve(opt.resume);
    assert.equal(path.basename(receipt),'build-result.json','resume requires build-result.json');
    output=path.dirname(receipt);
    const stateFile=path.join(output,'build-state.json');
    assert.ok(fs.existsSync(stateFile),'this receipt predates resumable builds; use status/publish for passed artifacts, or start a new build for failed work');
    state=session.validateState(JSON.parse(fs.readFileSync(stateFile)),source,executor);
    opt.platform=state.platform;
  } else {
    const request={id:`${source.desktop.slice(0,8)}-${crypto.randomBytes(6).toString('hex')}`,source,
      architectures:opt.arch==='all'?['x64','arm64']:[opt.arch]};
    state=session.createState(request,opt.platform,executor);
    output=path.join(root,'dist/builds',request.id);
  }
  if(opt.platform!=='mac') assert.equal(source.channel,'stable','Store builds require a stable version; preview builds are Mac-only');
  if(opt.plan) {console.log(JSON.stringify({platform:opt.platform,request:state.request,units:state.units,publishes:false},null,2));return;}
  fs.mkdirSync(output,{recursive:true});
  const unlock=session.lock(output);
  try {
    const save=()=>session.save(output,state);
    const receiptFile=path.join(output,'build-result.json');
    save();console.log(`Build candidate output: ${output}`);
    const needsBuild=state.upgradeCheck?.status!=='passed'||Object.values(state.units).some(unit=>unit.status!=='passed');
    const bundles={desktop:path.join(output,'desktop.bundle'),core:path.join(output,'core.bundle')};
    if(needsBuild) {
      const core=resolveCore({root,env:{...process.env,PUDDING_CORE_DIR:''},release:true});
      for(const [name,cwd] of [['desktop',root],['core',core]]) {
        if(!fs.existsSync(bundles[name])) {
          const temporary=bundles[name]+'.tmp';
          if(fs.existsSync(temporary)) fs.unlinkSync(temporary);
          await run('git',['bundle','create',temporary,'HEAD'],{cwd});
          fs.renameSync(temporary,bundles[name]);
        }
        const head=await run('git',['bundle','list-heads',bundles[name],'HEAD'],{cwd,capture:true});
        assert.equal(head.split(/\s+/)[0],state.request.source[name],'bundle source mismatch');
      }
      assert.deepEqual(sourceIdentity(root),source,'source changed while preparing build');
    }
    let config;
    // A missing/unreachable VM does not prevent the Mac unit from completing.
    const getConfig=()=>config||(config=readConfig(opt.config));
    const summary=await session.coordinate(state,{
      upgradeCheck:()=>require('./release-upgrade-check.cjs').upgradeCheck(state.request,output,bundles.core,{run,env:buildEnvironment(process.env,source)}),
      runUnit:(name,unit)=>executeUnit(name,unit,state,output,name==='mac'?undefined:getConfig(),bundles,save),
      verifyUnit:(name,unit)=>verifyUnit(output,state,name,unit),saveState:save,
      onPlatformReady:async platform=>{
        console.log(`${platform} candidate ready: ${receiptFile}`);
        if(onPlatformReady) await onPlatformReady(platform,receiptFile);
      },
    });
    save();console.log(`Build report: ${receiptFile}`);
    if(summary.results.some(result=>result.status!=='passed')) process.exitCode=1;
    else for(const file of Object.values(bundles)) if(fs.existsSync(file)) fs.unlinkSync(file);
    return {receiptFile,summary};
  } finally { unlock(); }
}
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode=1; });
module.exports = {main,options,readConfig,sourceIdentity,artifactNames,verifyReceipt,buildEnvironment,collectMacArtifacts,buildMac,buildWindows,macWorker,executeUnit,verifyUnit,executorIdentity};
