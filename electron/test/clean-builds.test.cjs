const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {createPlan,applyPlan,compareVersions,registerTemporary} = require('../../scripts/clean-builds.cjs');
const {expectedAssetNames,sha256File} = require('../../scripts/release-metadata.cjs');
const {lock}=require('../../scripts/build-session.cjs');
const {temporaryPath,usageSnapshot}=require('../../scripts/cleanup-workspaces.cjs');

function temporary(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-clean-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return fs.realpathSync(root);
}
function write(file,value) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value));
}
function job(root,id,version,{platform='mac',status='passed'}={}) {
  const directory=path.join(root,'dist/builds',id);
  const request={id,source:{desktop:'a'.repeat(40),core:'b'.repeat(40),version,channel:version.includes('-')?'preview':'stable'},architectures:['x64','arm64']};
  const artifacts=[];
  if(status==='passed') {
    const names=platform==='mac'?expectedAssetNames(`v${version}`,request.source.channel)
      : ['x64','arm64'].map(arch=>`${arch}/Pudding-${version}-windows-${arch}.appx`);
    for(const relative of names) {
      const file=path.join(directory,platform,'artifacts',relative);write(file,version);
      artifacts.push({path:relative,size:fs.statSync(file).size,sha256:sha256File(file)});
    }
  }
  const receipt={formatVersion:1,request,results:[{platform,status,result:{status,request,artifacts}}]};
  write(path.join(directory,'build-result.json'),receipt);
  return {directory,receipt};
}
const idle={isAlive:()=>false,inUse:()=>false};
const apply=plan=>applyPlan(plan,{...idle,log:()=>{}});
const history=(root,j)=>path.join(root,'dist/build-history',j.receipt.request.source.version,path.basename(j.directory));
function retained(root) {
  job(root,'win-current','0.11.2',{platform:'windows'});
  return [job(root,'current','0.11.2')];
}

test('keeps only the latest release files, trims all finished intermediates and consolidates superseded records',t=>{
  const root=temporary(t),[current]=retained(root);
  const previous=job(root,'previous','0.11.1');
  const priorWindows=job(root,'win-previous','0.11.1',{platform:'windows'});
  write(path.join(previous.directory,'attempts/mac/retry/mac/artifacts/Pudding-0.11.1-arm64.zip'),'duplicate');
  const old=job(root,'old','0.11.0');
  const failed=job(root,'failed-old','0.10.0',{status:'failed'});
  const retry=job(root,'failed-retained','0.11.2',{status:'failed'});
  const future=job(root,'new-unfinished','0.12.0',{status:'failed'});
  const running=job(root,'running','0.12.1',{status:'running'});
  const windows=job(root,'windows','0.11.2',{platform:'windows'});
  for(const j of [current,previous,old,failed,retry,future,running]) {
    write(path.join(j.directory,'mac/source/fixture'),'source');
    write(path.join(j.directory,'mac/go-cache/fixture'),'cache');
    write(path.join(j.directory,'acceptance/report.json'),{status:'passed'});
    write(path.join(j.directory,'store/submission.json'),{submissionId:'10'});
    write(path.join(j.directory,'store/status.json'),{submissionId:'10',status:'Published'});
    write(path.join(j.directory,'store/packages.zip'),'store package');
  }
  const outside=['web/node_modules/dependency','bin/puddingd','dist/windows-vm.json',
    'Library/Caches/pudding-desktop-updater/update.zip','dist/builds/unknown/file'];
  for(const name of outside)write(path.join(root,name),'preserved');
  const plan=createPlan(root,idle);
  assert.deepEqual(plan.versions,['0.11.2']);
  assert.ok(fs.existsSync(path.join(old.directory,'mac/source')),'planning is read-only');
  const result=apply(plan);assert.ok(result.skipped.some(s=>s.directory===running.directory));
  assert.ok(fs.existsSync(path.join(running.directory,'mac/source/fixture')));
  for(const j of [current,future]) {
    assert.ok(!fs.existsSync(path.join(j.directory,'mac/source')));
    assert.equal(fs.readFileSync(path.join(j.directory,'store/packages.zip'),'utf8'),'store package');
    assert.ok(fs.existsSync(path.join(j.directory,'acceptance/report.json')));
  }
  for(const j of [previous,old,failed,retry]) {
    const archived=history(root,j);
    assert.ok(!fs.existsSync(j.directory));
    assert.ok(!fs.existsSync(path.join(archived,'mac/source')));
    assert.equal(fs.existsSync(path.join(archived,'store/packages.zip')),j===retry);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(archived,'acceptance/report.json'))),{status:'passed'});
    assert.ok(fs.existsSync(path.join(archived,'store/submission.json')));
    assert.ok(fs.existsSync(path.join(archived,'build-result.json')));
    assert.ok(!fs.existsSync(path.join(archived,'build.lock')));
  }
  for(const file of ['mac/artifacts/Pudding-0.11.1-x64.dmg','attempts/mac/retry/mac/artifacts/Pudding-0.11.1-arm64.zip']) {
    assert.ok(!fs.existsSync(path.join(history(root,previous),file)));
  }
  assert.ok(!fs.existsSync(path.join(history(root,priorWindows),'windows/artifacts/x64/Pudding-0.11.1-windows-x64.appx')));
  assert.ok(fs.existsSync(path.join(history(root,priorWindows),'build-result.json')));
  for(const {file,sha256} of plan.artifacts)assert.equal(sha256File(file),sha256);
  assert.ok(fs.existsSync(path.join(windows.directory,'windows/artifacts/x64/Pudding-0.11.2-windows-x64.appx')));
  for(const name of outside)assert.ok(fs.existsSync(path.join(root,name)));
  const second=createPlan(root,idle);
  assert.deepEqual(second.remove,[],'cleanup is idempotent');assert.deepEqual(second.archive,[]);
});
test('numeric version ordering includes beta; failed versions do not evict recovery versions',t=>{
  assert.deepEqual(['1.0.0-beta.2','0.9.99','1.0.0','1.0.0-beta.10','0.10.0'].sort(compareVersions),
    ['0.9.99','0.10.0','1.0.0-beta.2','1.0.0-beta.10','1.0.0']);
  const root=temporary(t);job(root,'one','0.11.1');const old=job(root,'failed','0.10.0',{status:'failed'});
  write(path.join(old.directory,'mac/source/file'),'retry');
  const plan=createPlan(root,idle);
  assert.deepEqual(plan.versions,['0.11.1']);assert.equal(plan.archive.length,1);
  apply(plan);assert.ok(!fs.existsSync(path.join(old.directory,'mac/source')));
  assert.ok(fs.existsSync(path.join(history(root,old),'build-result.json')));
});
test('single-architecture diagnostic builds do not evict a complete recovery version',t=>{
  const root=temporary(t);retained(root);
  const diagnostic=job(root,'diagnostic','0.12.0',{platform:'windows'});
  diagnostic.receipt.request.architectures=['x64'];
  diagnostic.receipt.results[0].result.artifacts=diagnostic.receipt.results[0].result.artifacts.filter(a=>a.path.startsWith('x64/'));
  write(path.join(diagnostic.directory,'build-result.json'),diagnostic.receipt);
  assert.deepEqual(createPlan(root,idle).versions,['0.11.2']);
});
test('platforms and stable/preview releases keep independent recovery versions, including partial platform success',t=>{
  const root=temporary(t),[macOld]=retained(root);
  const latestMac=job(root,'new-mac','0.12.2');
  const partial=job(root,'partial-mac','0.12.1');
  partial.receipt.results.push({platform:'windows',status:'failed',result:{status:'failed',request:partial.receipt.request,artifacts:[]}});
  write(path.join(partial.directory,'build-result.json'),partial.receipt);
  const previews=[job(root,'preview-1','0.13.0-beta.1'),job(root,'preview-2','0.13.0-beta.2')];
  const old=job(root,'old','0.10.0');write(path.join(old.directory,'mac/source/file'),'disposable');
  const plan=createPlan(root,idle);
  assert.deepEqual(plan.retention,{'stable/windows':['0.11.2'],'stable/mac':['0.12.2'],'preview/mac':['0.13.0-beta.2']});
  apply(plan);
  for(const directory of [latestMac.directory,partial.directory,previews[1].directory,path.join(root,'dist/builds/win-current')])assert.ok(fs.existsSync(path.join(directory,'build-result.json')));
  for(const j of [macOld,previews[0]])assert.ok(fs.existsSync(path.join(history(root,j),'build-result.json')));
  const neededForResume='mac/artifacts/Pudding-0.12.1-arm64.zip';
  assert.ok(fs.existsSync(path.join(partial.directory,neededForResume)),'retry verifies the passed Mac unit');
  for(const artifact of plan.artifacts)assert.equal(sha256File(artifact.file),artifact.sha256);
  assert.ok(!fs.existsSync(path.join(old.directory,'mac/source')));
  job(root,'new-win','0.12.2',{platform:'windows'});
  apply(createPlan(root,idle));
  assert.ok(fs.existsSync(path.join(history(root,partial),'build-result.json')));
  assert.ok(!fs.existsSync(path.join(history(root,partial),neededForResume)));
});
test('foreign-version installers and all acceptance/submission records in an old artifact directory are retained',t=>{
  const root=temporary(t);retained(root);const old=job(root,'old','0.10.0');
  const files=['mac/artifacts/Pudding-0.11.2-arm64.zip','mac/artifacts/acceptance.zip','acceptance/current-report.json','store/submission-notes.json'];
  for(const file of files)write(path.join(old.directory,file),'preserved');
  apply(createPlan(root,idle));
  for(const file of files)assert.equal(fs.readFileSync(path.join(history(root,old),file),'utf8'),'preserved');
  assert.ok(!fs.existsSync(path.join(old.directory,'mac/artifacts/Pudding-0.10.0-arm64.zip')));
});
test('in-flight, unknown and failed Store submissions retain packages until confirmed finished',async t=>{
  for(const status of [undefined,'Certification','CertificationFailed','Published','Canceled'])await t.test(String(status),t=>{
    const root=temporary(t);retained(root);const old=job(root,'old','0.10.0',{platform:'windows'});
    write(path.join(old.directory,'store/submission.json'),{submissionId:'1'});
    write(path.join(old.directory,'store/packages.zip'),'upload');
    write(path.join(old.directory,'mac/go-cache/file'),'cache');
    if(status)write(path.join(old.directory,'store/status.json'),{submissionId:'1',status});
    apply(createPlan(root,idle));
    const keep=!['Published','Canceled'].includes(status);
    const remaining=keep?old.directory:history(root,old);
    assert.equal(fs.existsSync(path.join(remaining,'store/packages.zip')),keep);
    assert.equal(fs.existsSync(path.join(remaining,'windows/artifacts/x64/Pudding-0.10.0-windows-x64.appx')),keep);
    assert.ok(!fs.existsSync(path.join(remaining,'mac/go-cache')));
    assert.ok(fs.existsSync(path.join(remaining,'store/submission.json')));
  });
});
test('a stale Published receipt for another Store submission does not permit package deletion',t=>{
  const root=temporary(t);retained(root);const old=job(root,'old','0.10.0',{platform:'windows'});
  write(path.join(old.directory,'store/submission.json'),{submissionId:'2'});
  write(path.join(old.directory,'store/status.json'),{submissionId:'1',status:'Published'});
  write(path.join(old.directory,'store/packages.zip'),'pending package');
  write(path.join(old.directory,'mac/go-cache/file'),'disposable');
  apply(createPlan(root,idle));
  assert.ok(fs.existsSync(path.join(old.directory,'store/packages.zip')));
  assert.ok(!fs.existsSync(path.join(old.directory,'mac/go-cache')));
});
test('invalid retained artifacts prevent any cleanup',async t=>{
  for(const kind of ['checksum','missing','escape','symlink'])await t.test(kind,t=>{
    const root=temporary(t),[current]=retained(root),old=job(root,'old','0.10.0');
    write(path.join(old.directory,'mac/source/file'),'source');
    const entry=current.receipt.results[0].result.artifacts[0],file=path.join(current.directory,'mac/artifacts',entry.path);
    if(kind==='checksum')fs.writeFileSync(file,'x'.repeat(entry.size));
    if(kind==='missing')fs.unlinkSync(file);
    if(kind==='escape'){entry.path='../../outside';write(path.join(current.directory,'build-result.json'),current.receipt);}
    if(kind==='symlink') {
      const folder=path.dirname(file),outside=path.join(root,'outside');fs.renameSync(folder,outside);fs.symlinkSync(outside,folder,'junction');
    }
    assert.throws(()=>createPlan(root,idle));assert.ok(fs.existsSync(path.join(old.directory,'mac/source/file')));
  });
});
test('active jobs are skipped without blocking unrelated idle cleanup',async t=>{
  for(const kind of ['coordinator','worker','launch','windows','archive','acquiring','open-file','other-host'])await t.test(kind,t=>{
    const root=temporary(t);retained(root);
    const active=job(root,'active','0.10.0'),other=job(root,'idle','0.9.0');
    for(const j of [active,other])write(path.join(j.directory,'mac/go-cache/file'),'cache');
    const attempt=path.join(active.directory,'attempts',kind==='windows'?'windows-x64':'mac','attempt');
    if(kind==='coordinator'||kind==='other-host')write(path.join(active.directory,'build.lock'),{pid:123,host:kind==='other-host'?'other.invalid':os.hostname()});
    if(kind==='archive')write(path.join(active.directory,'archive/mac/build.lock'),{pid:123,host:os.hostname()});
    if(kind==='worker')write(path.join(attempt,'worker.json'),{pid:123});
    if(kind==='launch')write(path.join(attempt,'launch.json'),{});
    if(kind==='windows')write(path.join(attempt,'windows-start-intent.json'),{});
    if(kind==='acquiring')fs.mkdirSync(path.join(active.directory,'build.lock.acquiring'));
    const options={isAlive:()=>true,inUse:dir=>kind==='open-file'&&dir===active.directory};
    const plan=createPlan(root,options);
    assert.ok(plan.skipped.some(s=>s.directory===active.directory));
    applyPlan(plan,{...options,log:()=>{}});
    assert.ok(fs.existsSync(path.join(active.directory,'mac/go-cache/file')));
    assert.ok(!fs.existsSync(path.join(other.directory,'mac/go-cache/file')));
  });
});
test('apply rechecks activity, receipts, artifacts, Store state and symlink replacement',async t=>{
  for(const kind of ['active','receipt','retained-receipt','artifact','store','symlink'])await t.test(kind,t=>{
    const root=temporary(t),[current]=retained(root),old=job(root,'old','0.10.0');
    const source=path.join(old.directory,'mac/source');write(path.join(source,'file'),'source');
    const plan=createPlan(root,idle);
    if(kind==='receipt'){old.receipt.published=true;write(path.join(old.directory,'build-result.json'),old.receipt);}
    if(kind==='retained-receipt'){current.receipt.results[0].status='failed';write(path.join(current.directory,'build-result.json'),current.receipt);}
    if(kind==='artifact')fs.writeFileSync(plan.artifacts[0].file,'changed');
    if(kind==='store')write(path.join(old.directory,'store/submission.json'),{submissionId:'1'});
    if(kind==='symlink') {const outside=path.join(root,'outside');fs.renameSync(source,outside);fs.symlinkSync(outside,source,'junction');}
    if(kind==='artifact'||kind==='retained-receipt')assert.throws(()=>apply(plan),/retained.*changed/);
    else applyPlan(plan,{...idle,inUse:dir=>kind==='active'&&dir===old.directory,log:()=>{}});
    assert.ok(fs.existsSync(path.join(source,'file')));
    assert.ok(fs.existsSync(current.directory));
  });
});
test('old Windows launch intentions need a matching terminal receipt, not just elapsed time',t=>{
  const root=temporary(t);retained(root);const old=job(root,'old','0.10.0',{platform:'windows'});
  const cache=path.join(old.directory,'mac/go-cache/file');write(cache,'cache');
  const attempt=path.join(old.directory,'attempts/windows-x64/attempt');
  const intent=path.join(attempt,'windows-start-intent.json'),request={id:'original'};
  write(intent,{request});fs.utimesSync(intent,new Date(0),new Date(0));
  for(const result of [undefined,{status:'running',request},{status:'passed',request:{id:'different'}}]) {
    if(result)write(path.join(attempt,'windows/result.json'),result);
    const plan=createPlan(root,idle);assert.ok(plan.skipped.some(s=>s.directory===old.directory));apply(plan);
    assert.ok(fs.existsSync(cache));
  }
  write(path.join(attempt,'windows/result.json'),{status:'failed',request});
  apply(createPlan(root,idle));assert.ok(!fs.existsSync(cache));
});
test('explicit completion confirmation is scoped, audited and never overrides live processes',t=>{
  const root=temporary(t);retained(root);
  const confirmed=job(root,'confirmed','0.10.0',{status:'running'}),unconfirmed=job(root,'unconfirmed','0.10.0',{status:'running'});
  for(const j of [confirmed,unconfirmed]) {
    write(path.join(j.directory,'mac/source/file'),'generated');
    write(path.join(j.directory,'attempts/windows-x64/a/windows-start-intent.json'),{});
  }
  const opts={...idle,confirmFinished:['confirmed']};
  const plan=createPlan(root,opts);assert.ok(plan.remove.some(r=>r.owner===confirmed.directory));
  assert.ok(!plan.remove.some(r=>r.owner===unconfirmed.directory));
  write(path.join(confirmed.directory,'build.lock'),{host:os.hostname(),pid:123});
  const skipped=applyPlan(plan,{...idle,isAlive:pid=>pid===123,log:()=>{}});
  assert.ok(skipped.skipped.some(s=>s.directory===confirmed.directory));
  assert.ok(fs.existsSync(path.join(confirmed.directory,'mac/source/file')));
  fs.unlinkSync(path.join(confirmed.directory,'build.lock'));
  const result=apply(createPlan(root,opts));assert.deepEqual(result.confirmFinished,['confirmed']);
  assert.ok(fs.existsSync(path.join(history(root,confirmed),'build-result.json')));
  assert.ok(fs.existsSync(path.join(unconfirmed.directory,'mac/source/file')));
  assert.throws(()=>createPlan(root,{...idle,confirmFinished:['missing']}),/unknown confirmed/);
  const {spawnSync}=require('node:child_process');
  const auto=spawnSync(process.execPath,[path.resolve(__dirname,'../../scripts/clean-builds.cjs'),'--auto','--confirm-finished','confirmed'],{encoding:'utf8'});
  assert.match(auto.stderr,/auto cleanup cannot override/);
});
test('manual completion confirmation expires when a new attempt appears after planning',t=>{
  const root=temporary(t);retained(root);const old=job(root,'old','0.10.0',{status:'running'});
  const file=path.join(old.directory,'mac/source/file');write(file,'generated');
  const plan=createPlan(root,{...idle,confirmFinished:['old']});
  write(path.join(old.directory,'attempts/windows-x64/new/windows-start-intent.json'),{request:{id:'new'}});
  const result=apply(plan);
  assert.ok(result.skipped.some(s=>/activity changed/.test(s.reason)));
  assert.ok(fs.existsSync(file));assert.ok(!fs.existsSync(history(root,old)));
});
test('detached workers and changed receipts are rechecked after acquiring the build lock',async t=>{
  for(const change of ['worker','receipt'])await t.test(change,t=>{
    const root=temporary(t);retained(root);const old=job(root,'old','0.10.0');
    const cache=path.join(old.directory,'mac/go-cache/file');write(cache,'cache');
    const plan=createPlan(root,idle);
    const acquireLock=directory=>{
      const unlock=lock(directory);
      if(directory===old.directory) {
        if(change==='worker')write(path.join(old.directory,'attempts/mac/late/worker.json'),{pid:123});
        else {old.receipt.results[0].status='running';write(path.join(old.directory,'build-result.json'),old.receipt);}
      }
      return unlock;
    };
    const result=applyPlan(plan,{inUse:()=>false,isAlive:pid=>pid===123,acquireLock,log:()=>{}});
    assert.ok(result.skipped.some(s=>s.directory===old.directory));assert.ok(fs.existsSync(cache));
    assert.ok(!fs.existsSync(path.join(old.directory,'build.lock')),'cleanup releases its own lock');
  });
});
test('occupancy is refreshed before each removal, including a job that becomes active during cleanup',t=>{
  const root=temporary(t);retained(root);const old=job(root,'old','0.10.0');
  const source=path.join(old.directory,'mac/source/file'),cache=path.join(old.directory,'mac/go-cache/file');
  write(source,'source');write(cache,'cache');const plan=createPlan(root,idle);
  let snapshots=0;
  const result=applyPlan(plan,{isAlive:()=>false,snapshotUsage:()=>{
    snapshots++;const busy=snapshots>1;return dir=>busy&&dir===old.directory;
  },log:()=>{}});
  assert.ok(snapshots>=2);assert.ok(!fs.existsSync(source));assert.ok(fs.existsSync(cache));
  assert.ok(result.skipped.some(s=>s.directory===old.directory));
  assert.ok(!fs.existsSync(history(root,old)),'busy remainder is not archived');
});
test('retained candidates with unfinished units, workers or open files are not trimmed',async t=>{
  for(const kind of ['unit','upgrade','worker','open'])await t.test(kind,t=>{
    const root=temporary(t),[current]=retained(root);
    const file=path.join(current.directory,'mac/source/keep');write(file,'in use');
    if(kind==='unit'||kind==='upgrade')write(path.join(current.directory,'build-state.json'),{
      request:current.receipt.request,units:{mac:{status:kind==='unit'?'running':'passed'}},
      upgradeCheck:{status:kind==='upgrade'?'running':'passed'},
    });
    if(kind==='worker')write(path.join(current.directory,'attempts/mac/live/worker.json'),{pid:123});
    const options={isAlive:pid=>pid===123,inUse:dir=>kind==='open'&&dir===current.directory};
    const plan=createPlan(root,options);applyPlan(plan,{...options,log:()=>{}});
    assert.equal(fs.readFileSync(file,'utf8'),'in use');
  });
});
test('history consolidation handles logs-only directories and preserves nested evidence byte for byte',t=>{
  const root=temporary(t);retained(root);const old=job(root,'logs-only','0.10.0',{status:'failed'});
  const files=['acceptance/screenshot.png','attempts/mac/attempt/stdout.log','archive/mac/publication.json','store/submission-notes.json'];
  for(const file of files)write(path.join(old.directory,file),'evidence '+file);
  const plan=createPlan(root,idle);assert.equal(plan.remove.length,0);assert.equal(plan.archive.length,1);
  apply(plan);
  for(const file of files)assert.equal(fs.readFileSync(path.join(history(root,old),file),'utf8'),'evidence '+file);
  for(const file of ['build.lock','store/build.lock','archive/mac/build.lock'])assert.ok(!fs.existsSync(path.join(history(root,old),file)));
});
test('archive conflicts and symlink destinations never overwrite history',async t=>{
  for(const kind of ['conflict','symlink','late-conflict'])await t.test(kind,t=>{
    const root=temporary(t);retained(root);const old=job(root,'old','0.10.0',{status:'failed'});
    const log=path.join(old.directory,'log.txt');write(log,'original');
    const plan=createPlan(root,idle),destination=history(root,old);
    if(kind==='symlink') {
      const outside=path.join(root,'outside');fs.mkdirSync(outside);
      fs.symlinkSync(outside,path.join(root,'dist/build-history'),'junction');
    }else write(path.join(destination,'log.txt'),'earlier archive');
    assert.throws(()=>kind==='late-conflict'?apply(plan):createPlan(root,idle),/history destination|symlink/);
    assert.equal(fs.readFileSync(log,'utf8'),'original');
    if(kind!=='symlink')assert.equal(fs.readFileSync(path.join(destination,'log.txt'),'utf8'),'earlier archive');
  });
});
test('a logs-only directory becoming active before relocation stays in place',t=>{
  const root=temporary(t);retained(root);const old=job(root,'old','0.10.0',{status:'failed'});
  const plan=createPlan(root,idle);
  const result=applyPlan(plan,{...idle,inUse:dir=>dir===old.directory,log:()=>{}});
  assert.ok(result.skipped.some(s=>s.directory===old.directory));
  assert.ok(fs.existsSync(old.directory));assert.ok(!fs.existsSync(history(root,old)));
});
test('a real coordinator lock protects its files and cleanup excludes a competing coordinator', {timeout:15000},async t=>{
  const root=temporary(t);retained(root);const old=job(root,'old','0.10.0');
  const cache=path.join(old.directory,'mac/go-cache/file');write(cache,'cache');
  const {spawn,spawnSync}=require('node:child_process'),{once}=require('node:events');
  const modulePath=path.resolve(__dirname,'../../scripts/build-session.cjs');
  const holder=spawn(process.execPath,['-e','const release=require(process.argv[1]).lock(process.argv[2]);process.send("ready");process.on("message",()=>{release();process.exit(0);});',modulePath,old.directory],{stdio:['ignore','ignore','pipe','ipc']});
  t.after(()=>{if(holder.exitCode===null)holder.kill();});
  await once(holder,'message');
  try {
    const plan=createPlan(root,{inUse:()=>false});
    assert.ok(plan.skipped.some(s=>s.directory===old.directory));
    applyPlan(plan,{inUse:()=>false,log:()=>{}});assert.ok(fs.existsSync(cache));
  }finally{const exited=once(holder,'exit');holder.send('stop');await exited;}
  let checked=false;
  applyPlan(createPlan(root,idle),{...idle,log:()=>{
    if(checked)return;checked=true;
    const competitor=spawnSync(process.execPath,['-e','require(process.argv[1]).lock(process.argv[2]);',modulePath,old.directory],{encoding:'utf8'});
    assert.notEqual(competitor.status,0);assert.match(competitor.stderr,/still running/);
  }});
  assert.ok(checked);assert.ok(!fs.existsSync(cache));
});
test('process inspection fails closed and recognizes macOS temporary-path aliases', {skip:process.platform!=='darwin'},()=>{
  assert.throws(()=>usageSnapshot({run:()=>({status:1,stdout:''})}),/cannot inspect/);
  const busy=usageSnapshot({run:command=>({status:0,stdout:command==='lsof'?'p123\nn/tmp/pudding-open/file\n':'123 1 node test.js /var/folders/example/pudding-delayed\n'})});
  assert.ok(busy('/private/tmp/pudding-open'));
  assert.ok(busy('/private/var/folders/example/pudding-delayed'));
  assert.equal(busy('/private/tmp/pudding-idle'),false);
});
test('only registered, older, idle temporary workspaces are removed; mixed retained versions survive',t=>{
  const root=temporary(t);retained(root);
  const old=temporary(t),latest=temporary(t),mixed=temporary(t),active=temporary(t),unknown=temporary(t);
  for(const dir of [old,latest,mixed,active,unknown])write(path.join(dir,'test-update-cache/archive.zip'),'test-only');
  registerTemporary(root,old,['0.10.0']);
  registerTemporary(root,latest,['0.11.2']);
  registerTemporary(root,mixed,['0.10.0','0.11.2']);
  registerTemporary(root,active,['0.9.0']);
  const opts={...idle,inUse:dir=>dir===active};
  const plan=createPlan(root,opts);
  assert.ok(fs.existsSync(old));
  applyPlan(plan,{...opts,log:()=>{}});
  assert.ok(!fs.existsSync(old));
  for(const dir of [latest,mixed,active,unknown])assert.ok(fs.existsSync(dir));
});
test('temporary registration rejects broad roots, project roots, symlinks and mismatched identities',t=>{
  const root=temporary(t);retained(root);
  assert.throws(()=>registerTemporary(root,os.tmpdir(),['0.10.0']));
  assert.throws(()=>registerTemporary(root,root,['0.10.0']));
  assert.throws(()=>registerTemporary(root,path.join(root,'dist'),['0.10.0']));
  const workspace=temporary(t),link=workspace+'-link';fs.symlinkSync(workspace,link,'junction');t.after(()=>fs.unlinkSync(link));
  assert.throws(()=>registerTemporary(root,link,['0.10.0']));
  const file=registerTemporary(root,workspace,['0.10.0']),entry=JSON.parse(fs.readFileSync(file));
  // Large NTFS file IDs can round to the same Number after incrementing.
  entry.inode=entry.inode===0?1:0;
  write(file,entry);
  const plan=createPlan(root,idle);assert.ok(plan.skipped.some(s=>s.directory===workspace));
  apply(plan);assert.ok(fs.existsSync(workspace));
});
test('a live temporary owner and a newly started process protect the temporary workspace',t=>{
  const root=temporary(t);retained(root);const workspace=temporary(t);
  registerTemporary(root,workspace,['0.10.0']);
  assert.ok(createPlan(root,{...idle,isAlive:()=>true}).skipped.some(s=>s.directory===workspace));
  const plan=createPlan(root,idle);
  applyPlan(plan,{...idle,inUse:dir=>dir===workspace,log:()=>{}});
  assert.ok(fs.existsSync(workspace));
});
test('an overridden temporary root cannot opt application update caches into cleanup', {skip:process.platform==='win32'},t=>{
  const root=temporary(t),home=path.join(root,'home'),caches=path.join(home,'Library/Caches');
  for(const name of ['pudding-desktop-updater','pudding-updater','com.teatak.pudding.ShipIt']) {
    const directory=path.join(caches,name);write(path.join(directory,'update.zip'),'retained update');
    assert.throws(()=>temporaryPath(directory,{home,temporaryRoots:[caches]}),/application data/);
    assert.equal(fs.readFileSync(path.join(directory,'update.zip'),'utf8'),'retained update');
  }
});
test('Make auto-cleans only after successful real builds; preview, failures and queries never clean', {skip:process.platform!=='darwin'},t=>{
  const root=temporary(t),{spawnSync}=require('node:child_process');
  fs.copyFileSync(path.resolve(__dirname,'../../Makefile'),path.join(root,'Makefile'));
  write(path.join(root,'scripts/release-toolchain.cjs'),'console.log(process.env.PATH);');
  const stub="const fs=require('fs');fs.appendFileSync('events',require('path').basename(__filename)+' '+process.argv.slice(2).join(' ')+'\\n');if(process.env.FAIL_BUILD==='1'&&!__filename.includes('clean-builds'))process.exitCode=1;";
  for(const script of ['desktop-build','release-run','clean-builds'])write(path.join(root,'scripts',script+'.cjs'),stub);
  const run=(args,extra={})=>{
    write(path.join(root,'events'),'');
    // Exercise the fixture's defaults independently of the enclosing release Make invocation.
    const result=spawnSync('make',['--no-print-directory',...args],{cwd:root,env:{PATH:process.env.PATH,...extra},encoding:'utf8'});
    return {...result,events:fs.readFileSync(path.join(root,'events'),'utf8')};
  };
  for(const target of ['desktop-build-all','desktop-build-mac','desktop-build-windows']) {
    const success=run([target]);assert.equal(success.status,0,success.stderr);assert.match(success.events,/clean-builds.cjs --auto/);
    assert.doesNotMatch(run([target,'BUILD_ARGS=--plan']).events,/clean-builds/);
    assert.doesNotMatch(run([target,'CLEAN_AFTER_BUILD=0']).events,/clean-builds/);
    const failed=run([target],{FAIL_BUILD:'1'});assert.notEqual(failed.status,0);assert.doesNotMatch(failed.events,/clean-builds/);
  }
  assert.match(run(['desktop-release-run','RELEASE_ARGS=prepare']).events,/clean-builds.cjs --auto/);
  for(const args of ['prepare --plan','status','store-status','publish'])assert.doesNotMatch(run(['desktop-release-run','RELEASE_ARGS='+args]).events,/clean-builds/);
  assert.match(run(['clean-preview']).events,/clean-builds.cjs --dry-run/);
});
