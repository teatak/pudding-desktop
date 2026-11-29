const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const session=require('../../scripts/build-session.cjs');
const {macWorker,options}=require('../../scripts/desktop-build.cjs');
const source={desktop:'a'.repeat(40),core:'b'.repeat(40),version:'1.2.3',channel:'stable'};
const request={id:'aaaaaaaa-012345abcdef',source,architectures:['x64','arm64']};
const executor={node:'fixture',scripts:{build:'fixture'}};
function temp(t){const p=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-session-test-'));t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p;}
function state(){return session.createState(request,'all',executor);}
function passed(name){return {formatVersion:1,request:name==='mac'?request:{...request,architectures:[name.slice(8)]},status:'passed',completedArchitectures:[name.slice(8)],artifacts:[]};}
test('Mac receipt becomes usable while Windows still builds; failed x64 does not discard ARM64',async t=>{
  const directory=temp(t),s=state(),events=[];
  let releaseWindows;const gate=new Promise(resolve=>releaseWindows=resolve);
  await session.coordinate(s,{
    runUnit:async(name,unit)=>{
      events.push(name);unit.attempts.push({fixture:true});
      if(name==='windows-x64'){await gate;throw new Error('fixture x64 test failure');}
      return passed(name);
    },verifyUnit:()=>{},saveState:()=>session.save(directory,s),
    onPlatformReady:async platform=>{
      if(platform==='mac') {
        const receipt=JSON.parse(fs.readFileSync(path.join(directory,'build-result.json')));
        assert.equal(receipt.results.find(r=>r.platform==='mac').status,'passed');
        assert.notEqual(receipt.results.find(r=>r.platform==='windows').status,'passed');
        releaseWindows();
      }
    },
  });
  assert.deepEqual(events,['mac','windows-x64','windows-arm64']);
  assert.equal(s.units.mac.status,'passed');assert.equal(s.units['windows-arm64'].status,'passed');
  assert.equal(s.units['windows-x64'].status,'failed');
  const retried=[];
  await session.coordinate(s,{runUnit:async name=>{retried.push(name);return passed(name);},verifyUnit:()=>{},saveState:()=>session.save(directory,s)});
  assert.deepEqual(retried,['windows-x64']);
  const receipt=JSON.parse(fs.readFileSync(path.join(directory,'build-result.json')));
  assert.ok(receipt.results.every(r=>r.status==='passed'));
  assert.deepEqual(receipt.results[1].result.completedArchitectures,['x64','arm64']);
});
test('invalid saved evidence stops resume before starting any work',async()=>{
  const s=state();s.units.mac.status='passed';let started=false;
  await assert.rejects(session.coordinate(s,{verifyUnit:()=>{throw Error('checksum mismatch');},runUnit:()=>{started=true;},saveState:()=>{}}),/checksum/);
  assert.equal(started,false);
});
test('resume rejects changed source, executor, unit set and escaping attempt directories',()=>{
  const s=state();assert.equal(session.validateState(s,source,executor),s);
  for(const change of [s=>s.request.source.desktop='c'.repeat(40),s=>s.executor.node='changed',s=>delete s.units.mac,
    s=>s.units.mac.attempts.push({id:'aaaaaaaa-012345abcdef',directory:'../../other',request})]) {
    const changed=structuredClone(s);change(changed);assert.throws(()=>session.validateState(changed,source,executor));
  }
  const mismatched=state();
  mismatched.units['windows-x64'].attempts.push({id:request.id,directory:`attempts/windows-x64/${request.id}`,request:{...request,id:'../other',architectures:['x64']}});
  assert.throws(()=>session.validateState(mismatched,source,executor),/attempt\/job mismatch/);
  // A VM configuration failure happens before an attempt starts and is resumable.
  s.units['windows-x64'].status='failed';assert.doesNotThrow(()=>session.validateState(s,source,executor));
  assert.throws(()=>options(['--resume','receipt','--platform','mac']),/original platform/);
});
test('coordinator lock blocks duplicate builds and can be released safely',t=>{
  const directory=temp(t),unlock=session.lock(directory);
  assert.throws(()=>session.lock(directory),/still running/);
  unlock();const again=session.lock(directory);again();
});
test('competing stale-lock recovery cannot remove a replacement owner',t=>{
  const directory=temp(t),file=path.join(directory,'build.lock');
  const exited=spawnSync(process.execPath,['-e','']);
  assert.equal(exited.status,0);
  fs.writeFileSync(file,JSON.stringify({pid:exited.pid,host:os.hostname(),nonce:'stale'}));
  const read=fs.readFileSync;
  let competed=false,unlock,secondUnlock;
  // Interleave a second acquisition after the first one has read the stale
  // owner, exactly where a check-then-unlink lock would lose mutual exclusion.
  fs.readFileSync=function(target,...args) {
    const bytes=read.call(this,target,...args);
    if(target===file&&!competed) {
      competed=true;
      assert.throws(()=>{secondUnlock=session.lock(directory);},/lock acquisition is busy/);
    }
    return bytes;
  };
  try {
    unlock=session.lock(directory);
    assert.equal(competed,true);
    assert.throws(()=>session.lock(directory),/still running/);
  } finally {
    fs.readFileSync=read;
    if(secondUnlock) secondUnlock();
    if(unlock) unlock();
  }
  const again=session.lock(directory);again();
});
test('interrupted lock acquisition fails closed without deleting its marker',t=>{
  const directory=temp(t),marker=path.join(directory,'build.lock.acquiring');
  fs.mkdirSync(marker);
  assert.throws(()=>session.lock(directory),/confirm no command is running/);
  assert.equal(fs.existsSync(marker),true);
  assert.equal(fs.existsSync(path.join(directory,'build.lock')),false);
});
test('archive failure waits for other build units before coordinator exits',async()=>{
  const s=state();let finished=false;
  await assert.rejects(session.coordinate(s,{runUnit:async name=>{
    if(name==='windows-arm64') finished=true;
    return passed(name);
  },verifyUnit:()=>{},saveState:()=>{},onPlatformReady:async platform=>{if(platform==='mac') throw Error('archive interrupted');}}),/archive interrupted/);
  assert.equal(finished,true);
});
test('Mac reconnection observes an existing worker and does not launch another build',
  {skip:process.platform==='win32'?'Mac worker recovery uses POSIX process groups':false},async t=>{
  const directory=temp(t),file=path.join(directory,'worker-result.json');
  const script=`setTimeout(()=>{require('node:fs').writeFileSync(process.argv[1],JSON.stringify(${JSON.stringify({status:'passed',request,result:passed('mac')})}));},150);`;
  const child=spawn(process.execPath,['-e',script,file],{detached:true,stdio:'ignore'});
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  session.writeJSON(path.join(directory,'worker.json'),{pid:child.pid,request});
  const result=await macWorker(directory,directory,request);
  assert.equal(result.status,'passed');
  assert.equal(fs.existsSync(path.join(directory,'launch.json')),false);
  await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));
});
test('Mac completed result is reused even after its worker exited',async t=>{
  const directory=temp(t);
  session.writeJSON(path.join(directory,'worker-result.json'),{status:'passed',request,result:passed('mac')});
  assert.equal((await macWorker(directory,directory,request)).status,'passed');
  session.writeJSON(path.join(directory,'worker-result.json'),{status:'passed',request:{...request,id:'other'},result:passed('mac')});
  await assert.rejects(macWorker(directory,directory,request),/source mismatch/);
});

test('archiving a completed Mac does not delay resuming Windows',async()=>{
  const s=state();s.units.mac.status='passed';s.units.mac.result=passed('mac');
  let releaseArchive;const gate=new Promise(resolve=>releaseArchive=resolve);
  await session.coordinate(s,{runUnit:async name=>{if(name==='windows-x64') releaseArchive();return passed(name);},
    verifyUnit:()=>{},saveState:()=>{},onPlatformReady:async platform=>{if(platform==='mac') await gate;}});
  assert.equal(s.units['windows-arm64'].status,'passed');
});
test('Windows lost start response reconnects the original task and recovers an interrupted download',async t=>{
  const {buildWindows}=require('../../scripts/desktop-build.cjs');
  const {sha256File}=require('../../scripts/release-metadata.cjs');
  const directory=temp(t),config={host:'fixture@vm',buildRoot:'C:/jobs',environmentScript:'C:/env.ps1',powershell:'C:/pwsh.exe',identityFile:'/fixture/key',knownHostsFile:'/fixture/hosts'};
  const jobRequest={...request,architectures:['x64']};
  let registered=false,starts=0,uploads=0,downloads=0,cleanups=0;
  const deps={remote:async(config,script)=>{
    if(script.includes('@{task=')) return JSON.stringify({task:registered,done:registered});
    if(script.includes('Register-ScheduledTask -TaskName')) {assert.match(script,/-Priority 4/);assert.match(script,/-RunLevel Limited/);registered=true;starts++;throw Error('lost start response');}
    if(script.includes('@{done=')) {assert.ok(script.indexOf('$done = Test-Path')>script.indexOf('$code = if ($task)'), 'sample task state before the receipt to avoid falsely reporting a stopped worker');return JSON.stringify({done:true,state:'Ready',code:0,stage:'passed'});}
    if(script.includes('Unregister-ScheduledTask')) {cleanups++;registered=false;}
    return '';
  },transfer:async args=>{
    if(!args.includes('-r')) {uploads++;return;}
    downloads++;
    const output=path.join(args.at(-1),'output'),relative='x64/Pudding-1.2.3-windows-x64.appx',file=path.join(output,'artifacts',relative);
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'fixture package');
    fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({formatVersion:1,request:jobRequest,status:'passed',completedArchitectures:['x64'],artifacts:[{path:relative,size:fs.statSync(file).size,sha256:sha256File(file)}]}));
    if(downloads===1) throw Error('lost download');
  }};
  const bundles={desktop:'fixture-desktop.bundle',core:'fixture-core.bundle'};
  await assert.rejects(buildWindows(config,jobRequest,directory,bundles,deps),/lost start/);
  assert.equal(cleanups,0);
  await assert.rejects(buildWindows(config,jobRequest,directory,bundles,deps),/lost download/);
  assert.equal(cleanups,1);
  // The remote task has been removed, but its finished output remains available.
  const original=deps.remote;deps.remote=async(c,s)=>s.includes('@{task=')?JSON.stringify({task:false,done:true}):original(c,s);
  assert.equal((await buildWindows(config,jobRequest,directory,bundles,deps)).status,'passed');
  assert.equal(starts,1);assert.equal(uploads,1);assert.equal(downloads,2);
  assert.equal(fs.existsSync(path.join(directory,'windows/output')),false);
});
test('missing Windows task after unknown start outcome never starts a duplicate',async t=>{
  const {buildWindows}=require('../../scripts/desktop-build.cjs');
  const directory=temp(t),config={host:'fixture@vm',buildRoot:'C:/jobs',environmentScript:'C:/env.ps1',powershell:'C:/pwsh.exe'};
  session.writeJSON(path.join(directory,'windows-start-intent.json'),{request});
  let transfers=0;
  await assert.rejects(buildWindows(config,request,directory,{},
    {remote:async()=>JSON.stringify({task:false,done:false}),transfer:async()=>transfers++}),/outcome is unknown/);
  assert.equal(transfers,0);
});

test('Mac worker completion racing with exit preserves the successful receipt',async t=>{
  const directory=temp(t),file=path.join(directory,'worker-result.json');
  session.writeJSON(path.join(directory,'worker.json'),{pid:12345,request});
  const original=session.alive;
  session.alive=()=>{
    session.writeJSON(file,{status:'passed',request,result:passed('mac')});
    return false;
  };
  try {assert.equal((await macWorker(directory,directory,request)).status,'passed');}
  finally {session.alive=original;}
});
test('Windows explicit failure resumes the same job; a lost retry response never uploads source again',async t=>{
  const {buildWindows}=require('../../scripts/desktop-build.cjs'),{sha256File}=require('../../scripts/release-metadata.cjs');
  const directory=temp(t),config={host:'fixture@vm',buildRoot:'C:/jobs',environmentScript:'C:/env.ps1',powershell:'C:/pwsh.exe',identityFile:'/fixture/key',knownHostsFile:'/fixture/hosts'};
  const req={...request,architectures:['x64']};let started=false,restarts=0,uploads=0;
  fs.mkdirSync(path.join(directory,'windows'));session.writeJSON(path.join(directory,'windows/result.json'),{request:req,status:'failed'});
  const deps={retryFailed:true,remote:async(c,script)=>{
    if(script.includes('$previous = Get-Content')) {if(!started){started=true;restarts++;throw Error('lost retry response');}return '';}
    if(script.includes('@{task='))return JSON.stringify({task:true,done:true});
    if(script.includes('@{done='))return JSON.stringify({done:true,state:'Ready',code:0,stage:'passed'});
    return '';
  },transfer:async args=>{
    if(!args.includes('-r')){uploads++;return;}
    const out=path.join(args.at(-1),'output'),relative='x64/Pudding-1.2.3-windows-x64.appx',file=path.join(out,'artifacts',relative);
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'package');
    session.writeJSON(path.join(out,'result.json'),{formatVersion:1,request:req,status:'passed',completedArchitectures:['x64'],artifacts:[{path:relative,size:7,sha256:sha256File(file)}]});
  }};
  await assert.rejects(buildWindows(config,req,directory,{},deps),/lost retry/);
  assert.equal((await buildWindows(config,req,directory,{},deps)).status,'passed');
  assert.equal(restarts,1);assert.equal(uploads,0);
  assert.ok(fs.readdirSync(directory).some(name=>name.startsWith('windows-failed-')));
});
