// Keep the latest successful version per platform/channel; prune only owned, idle workspaces.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {alive,lock,writeJSON} = require('./build-session.cjs');
const {sha256File,expectedAssetNames} = require('./release-metadata.cjs');
const {resolveReleaseChannel} = require('../packaging/release-channel.cjs');
const {usageSnapshot,registerTemporary,temporaryPath,temporaryEntries,managedDirectory} = require('./cleanup-workspaces.cjs');
const {storeRetention,cleanupPublishedWindows} = require('./windows-build-cleanup.cjs');
const readJSON = file => JSON.parse(fs.readFileSync(file,'utf8'));
const exists = file => !!fs.lstatSync(file,{throwIfNoEntry:false});
function directories(directory) {
  return exists(directory) ? fs.readdirSync(directory,{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>path.join(directory,e.name)) : [];
}
function regularPath(root, relative) {
  const target=path.resolve(root,relative);
  assert.ok(target.startsWith(root+path.sep),'path escapes build directory: '+relative);
  let current=root;
  for(const part of [null,...path.relative(root,target).split(path.sep)]) {
    if(part!==null)current=path.join(current,part);
    assert.ok(!fs.lstatSync(current).isSymbolicLink(),'build path is a symlink: '+current);
  }
  return target;
}
function completionSnapshot(job) {
  const files=['build-result.json','build-state.json'];
  for(const unit of directories(path.join(job.directory,'attempts')))for(const attempt of directories(unit)) {
    for(const name of ['request.json','launch.json','worker.json','worker-result.json','windows-start-intent.json','windows-job.json','windows/result.json']) {
      files.push(path.relative(job.directory,path.join(attempt,name)));
    }
  }
  return files.sort().map(relative=>{
    const file=path.join(job.directory,relative);
    return {relative,sha256:exists(file)?sha256File(regularPath(job.directory,relative)):null};
  });
}
function assertIdle(job, isAlive=alive, ownedLocks=new Set()) {
  if(job.confirmation)assert.deepEqual(completionSnapshot(job),job.confirmation,'confirmed build activity changed after planning');
  assert.ok(job.confirmedFinished||(job.receipt.results.length>0&&job.receipt.results.every(r=>['passed','failed'].includes(r.status))),
    'build has nonterminal results');
  const stateFile=path.join(job.directory,'build-state.json');
  if(exists(stateFile)) {
    const state=readJSON(stateFile);
    assert.deepEqual(state.request,job.receipt.request,'build state belongs to another candidate');
    assert.ok(job.confirmedFinished||Object.values(state.units).every(u=>['passed','failed'].includes(u.status)),'build has unfinished units');
    assert.ok(job.confirmedFinished||!state.upgradeCheck||['passed','failed'].includes(state.upgradeCheck.status),'upgrade check is unfinished');
  }
  const lockDirs=[job.directory,...directories(path.join(job.directory,'archive')),path.join(job.directory,'store')];
  for(const directory of lockDirs) {
    assert.ok(!exists(path.join(directory,'build.lock.acquiring')),'lock acquisition in progress: '+directory);
    const file=path.join(directory,'build.lock');
    if(!exists(file)||ownedLocks.has(directory))continue;
    const value=readJSON(file);
    assert.equal(value.host.split('.')[0],os.hostname().split('.')[0],'build lock belongs to another host: '+file);
    assert.ok(!isAlive(value.pid),'build/release process '+value.pid+' is still running: '+file);
  }
  for(const unit of directories(path.join(job.directory,'attempts'))) {
    for(const attempt of directories(unit)) {
      const worker=path.join(attempt,'worker.json');
      if(exists(worker))assert.ok(!isAlive(readJSON(worker).pid,true),'Mac worker is still running: '+attempt);
      assert.ok(job.confirmedFinished||!exists(path.join(attempt,'launch.json')) || exists(worker) || exists(path.join(attempt,'worker-result.json')),
        'Mac worker launch outcome is unknown: '+attempt);
      const intent=path.join(attempt,'windows-start-intent.json');
      if(exists(intent)) {
        const file=path.join(attempt,'windows/result.json');
        if(!exists(file)&&job.confirmedFinished)continue;
        assert.ok(exists(file),'Windows task has no terminal receipt; resume/query it before cleanup: '+attempt);
        const result=readJSON(file);
        assert.ok(job.confirmedFinished||['passed','failed'].includes(result.status),'Windows task has no terminal receipt: '+attempt);
        assert.deepEqual(result.request,readJSON(intent).request,'Windows task receipt belongs to another attempt: '+attempt);
      }
    }
  }
}
function compareVersions(a,b) {
  const parts=version=>{const [base,beta]=version.split('-beta.');return [...base.split('.').map(Number),beta===undefined?Infinity:Number(beta)];};
  const x=parts(a),y=parts(b);
  for(let i=0;i<x.length;i++)if(x[i]!==y[i])return x[i]>y[i]?1:-1;
  return 0;
}
function retentionGroups(jobs) {
  const groups={};
  for(const job of jobs)for(const result of job.receipt.results) {
    assert.ok(['mac','windows'].includes(result.platform),'unsupported build platform');
    const key=job.receipt.request.source.channel+'/'+result.platform;
    groups[key]||=[];
    if(result.status==='passed'&&['x64','arm64'].every(a=>job.receipt.request.architectures?.includes(a)))groups[key].push(job.version);
  }
  return Object.fromEntries(Object.entries(groups).map(([key,versions])=>
    [key,versions.sort((a,b)=>compareVersions(b,a)).slice(0,1)]));
}
function olderThanGroups(version,groups) {
  return groups.length>0&&groups.every(versions=>versions.length>0&&compareVersions(version,versions[0])<0);
}
function retainedVersions(job,plan,platform) {
  return plan.retention[job.receipt.request.source.channel+'/'+platform]||[];
}
function canPruneTemporary(version,plan) {
  const channel=version.includes('-')?'preview':'stable';
  return olderThanGroups(version,Object.entries(plan.retention).filter(([key])=>key.startsWith(channel+'/')).map(([,versions])=>versions));
}
function verifyArtifacts(job,plan) {
  for(const result of job.receipt.results.filter(r=>r.status==='passed')) {
    if(!retainedVersions(job,plan,result.platform).includes(job.version))continue;
    assert.ok(['mac','windows'].includes(result.platform),'unsupported build platform');
    assert.equal(result.result?.status,'passed','inconsistent passed receipt');
    assert.deepEqual(result.result.request,job.receipt.request,'artifact source mismatch');
    const entries=result.result.artifacts;
    const expected=result.platform==='mac'?expectedAssetNames('v'+job.version,job.receipt.request.source.channel)
      : job.receipt.request.architectures.map(arch=>arch+'/Pudding-'+job.version+'-windows-'+arch+'.appx');
    assert.deepEqual(entries.map(a=>a.path).sort(),expected.sort(),'incomplete or unexpected final artifacts');
    for(const entry of entries) {
      const file=regularPath(job.directory,result.platform+'/artifacts/'+entry.path);
      assert.ok(fs.statSync(file).isFile()&&fs.statSync(file).size===entry.size,'artifact size mismatch: '+file);
      assert.equal(sha256File(file),entry.sha256,'artifact checksum mismatch: '+file);
      plan.artifacts.push({file,sha256:entry.sha256});
    }
  }
}
function createPlan(projectRoot,{isAlive=alive,inUse,confirmFinished=[]}={}) {
  const root=fs.realpathSync(projectRoot),builds=path.join(root,'dist/builds');
  assert.ok(Array.isArray(confirmFinished)&&confirmFinished.every(id=>typeof id==='string'&&/^[a-zA-Z0-9-]+$/.test(id)),
    'confirm-finished requires explicit candidate directory names');
  const plan={root,versions:[],jobs:[],remove:[],archive:[],artifacts:[],skipped:[],confirmFinished};
  const skip=(directory,reason)=>plan.skipped.push({directory,reason});
  if(exists(builds)) {
    regularPath(root,'dist/builds');
    for(const directory of directories(builds)) {
      const file=path.join(directory,'build-result.json');
      if(!exists(file)){skip(directory,'no build receipt');continue;}
      regularPath(root,path.relative(root,file));
      const receipt=readJSON(file),source=receipt.request?.source;
      assert.equal(receipt.formatVersion,1,'unsupported build receipt: '+file);
      resolveReleaseChannel(source?.channel,source?.version);
      assert.ok(Array.isArray(receipt.results),'missing build results: '+file);
      plan.jobs.push({directory,receipt,version:source.version,kind:'build',confirmedFinished:confirmFinished.includes(path.basename(directory))});
    }
  }
  assert.ok(confirmFinished.every(id=>plan.jobs.some(j=>path.basename(j.directory)===id)),'unknown confirmed candidate');
  plan.retention=retentionGroups(plan.jobs);
  plan.versions=[...new Set(Object.values(plan.retention).flat())].sort((a,b)=>compareVersions(b,a));
  for(const job of plan.jobs.filter(j=>plan.versions.includes(j.version)))verifyArtifacts(job,plan);
  const add=(job,relative,storePackage=false)=>{
    if(!exists(path.join(job.directory,relative)))return;
    const target=regularPath(job.directory,relative),stat=fs.lstatSync(target);
    plan.remove.push({path:target,owner:job.directory,device:stat.dev,inode:stat.ino,storePackage});
  };
  const addInstallers=(job,folders,names,storePackage=false)=>{
    for(const folder of folders) {
      const directory=path.join(job.directory,folder);
      if(!exists(directory))continue;
      regularPath(job.directory,folder);
      for(const entry of fs.readdirSync(directory,{withFileTypes:true})) {
        if(entry.isFile()&&names.includes(entry.name))add(job,path.join(folder,entry.name),storePackage);
      }
    }
  };
  inUse ||= usageSnapshot();
  for(const job of plan.jobs) {
    try {assertIdle(job,isAlive);assert.ok(!inUse(job.directory),'workspace has open files or running processes');}
    catch(error){skip(job.directory,error.message);continue;}
    if(job.confirmedFinished)job.confirmation=completionSnapshot(job);
    for(const relative of ['mac/source','mac/go-cache','mac/apps','upgrade-check/core','upgrade-check/tmp','core.bundle','desktop.bundle'])add(job,relative);
    const macFolders=['mac/artifacts'];
    for(const attempt of directories(path.join(job.directory,'attempts/mac'))) {
      for(const relative of ['mac/source','mac/go-cache'])add(job,path.relative(job.directory,path.join(attempt,relative)));
      macFolders.push(path.relative(job.directory,path.join(attempt,'mac/artifacts')));
    }
    job.store=storeRetention(job.directory);
    const {pending}=job.store;
    // Final assets follow version retention; disposable workspaces do not.
    const prune=olderThanGroups(job.version,job.receipt.results.map(r=>retainedVersions(job,plan,r.platform)));
    const supersededFailure=plan.versions.includes(job.version)&&job.receipt.results.every(r=>r.status==='failed');
    if((prune||supersededFailure)&&!pending) {
      const destination=managedDirectory(root,path.join('dist/build-history',job.version,path.basename(job.directory)));
      assert.ok(!exists(destination),'build history destination already exists: '+destination);
      const stat=fs.lstatSync(job.directory);
      plan.archive.push({path:job.directory,destination,device:stat.dev,inode:stat.ino});
    }
    // Resume verifies every passed unit before retrying any failed unit.
    if(!prune&&job.receipt.results.some(r=>r.status==='failed'))continue;
    // One platform can advance while the other still needs this candidate.
    if(olderThanGroups(job.version,[retainedVersions(job,plan,'mac')])) {
      addInstallers(job,macFolders,expectedAssetNames('v'+job.version,job.receipt.request.source.channel).filter(n=>!n.endsWith('.yml')));
    }
    if(!olderThanGroups(job.version,[retainedVersions(job,plan,'windows')]))continue;
    if(pending) {
      skip(path.join(job.directory,'store'),'Store submission not confirmed Published/Canceled; keep Store packages and Windows artifacts');
      continue;
    }
    add(job,'store/packages.zip',true);
    addInstallers(job,['windows/artifacts','windows/artifacts/x64','windows/artifacts/arm64'],
      ['x64','arm64'].map(arch=>'Pudding-'+job.version+'-windows-'+arch+'.appx'),true);
  }
  for(const entry of temporaryEntries(root)) {
    if(!entry.versions.every(v=>canPruneTemporary(v,plan))||!exists(entry.directory))continue;
    try {
      assert.equal(temporaryPath(entry.directory),entry.directory);
      assert.equal(entry.host,os.hostname(),'temporary workspace belongs to another host');
      assert.ok(!isAlive(entry.pid),'temporary workspace owner is still running');
      assert.ok(!inUse(entry.directory),'temporary workspace has open files or running processes');
      const stat=fs.lstatSync(entry.directory);
      assert.ok(stat.dev===entry.device&&stat.ino===entry.inode,'temporary workspace identity changed');
    }catch(error){skip(entry.directory,error.message);continue;}
    plan.jobs.push({...entry,kind:'temporary'});
    plan.remove.push({path:entry.directory,owner:entry.directory,device:entry.device,inode:entry.inode});
  }
  return plan;
}
function applyPlan(plan,{isAlive=alive,inUse,snapshotUsage=usageSnapshot,acquireLock=lock,log=console.log,runCleanup}={}) {
  if(!plan.remove.length&&!plan.archive.length&&!plan.jobs.some(job=>job.store?.cleanupId))return;
  const audit=managedDirectory(plan.root,'dist/cleanup-records');
  fs.mkdirSync(audit,{recursive:true});regularPath(plan.root,'dist/cleanup-records');
  const release=acquireLock(audit);
  const record={versions:plan.versions,retention:plan.retention,confirmFinished:plan.confirmFinished,startedAt:new Date().toISOString(),removed:[],archived:[],windows:[],skipped:[...plan.skipped]};
  const receipt=path.join(audit,Date.now()+'-'+process.pid+'.json');
  try {
    for(const job of plan.jobs.filter(j=>j.kind==='build'&&plan.versions.includes(j.version))) {
      regularPath(plan.root,path.relative(plan.root,path.join(job.directory,'build-result.json')));
      assert.deepEqual(readJSON(path.join(job.directory,'build-result.json')),job.receipt,'retained build receipt changed after planning');
    }
    for(const artifact of plan.artifacts)assert.equal(sha256File(artifact.file),artifact.sha256,'retained artifact changed after planning');
    for(const job of plan.jobs) {
      const targets=plan.remove.filter(t=>t.owner===job.directory),archive=plan.archive.find(a=>a.path===job.directory);
      if(!targets.length&&!archive&&!job.store?.cleanupId)continue;
      const locks=[],movedLocks=[];let moved=false;
      const takeLock=directory=>{
        locks.push(acquireLock(directory));
        movedLocks.push({relative:path.relative(job.directory,directory),owner:readJSON(path.join(directory,'build.lock'))});
      };
      const unlock=()=>{
        if(moved)for(const item of movedLocks.reverse()) {
          const file=path.join(archive.destination,item.relative,'build.lock');
          if(exists(file)&&readJSON(file).nonce===item.owner.nonce)fs.unlinkSync(file);
        }
        for(const release of locks.reverse())release();
      };
      try {
        if(job.kind==='build') {
          regularPath(plan.root,path.relative(plan.root,job.directory));
          assertIdle(job,isAlive);
          takeLock(job.directory);
          const store=managedDirectory(job.directory,'store');fs.mkdirSync(store,{recursive:true});
          takeLock(store);
          const ownedLocks=new Set([job.directory,store]);
          for(const archive of directories(path.join(job.directory,'archive'))) {
            regularPath(job.directory,path.relative(job.directory,archive));
            takeLock(archive);ownedLocks.add(archive);
          }
          // A coordinator may have exited or launched detached workers while we waited for locks.
          assertIdle(job,isAlive,ownedLocks);
          assert.deepEqual(readJSON(path.join(job.directory,'build-result.json')),job.receipt,'build receipt changed');
          assert.deepEqual(storeRetention(job.directory),job.store,'Store submission changed after planning');
        }else {
          assert.ok(!isAlive(job.pid),'temporary workspace owner is still running');
          assert.equal(temporaryPath(job.directory),job.directory);
          assert.deepEqual(readJSON(job.registryFile),job.registration,'temporary registration changed');
        }
        for(const target of targets) {
          if(job.kind==='build')regularPath(job.directory,path.relative(job.directory,target.path));
          const stat=fs.lstatSync(target.path);
          assert.ok(!stat.isSymbolicLink()&&stat.dev===target.device&&stat.ino===target.inode,'cleanup target identity changed');
        }
      }catch(error){unlock();record.skipped.push({directory:job.directory,reason:error.message});log('Skipped '+job.directory+': '+error.message);continue;}
      try {
        let completed=true;
        if(job.store?.cleanupId) {
          try {
            const done=cleanupPublishedWindows(job.directory,plan.root,{run:runCleanup});
            log('Cleaned published Windows build jobs: '+done.jobs.join(', '));
            record.windows.push(done);
          }catch(error) {
            // A retry needs the original Windows packages and receipts in place.
            completed=false;
            record.windows.push({submissionId:job.store.cleanupId,error:error.message});
            const reason='Windows VM cleanup incomplete: '+error.message;
            record.skipped.push({directory:job.directory,reason});log(reason);
          }
        }
        for(const target of targets) {
          if(!completed&&target.storePackage)continue;
          // Earlier removals can take minutes. Never reuse a phase-wide process snapshot here.
          if((inUse||snapshotUsage())(job.directory)) {
            const reason='workspace became active before deletion';
            record.skipped.push({directory:job.directory,reason});log('Skipped '+job.directory+': '+reason);
            completed=false;break;
          }
          if(job.kind==='build')regularPath(job.directory,path.relative(job.directory,target.path));
          const stat=fs.lstatSync(target.path);
          assert.ok(!stat.isSymbolicLink()&&stat.dev===target.device&&stat.ino===target.inode,'cleanup target identity changed before deletion');
          fs.rmSync(target.path,{recursive:true});record.removed.push(target.path);
          writeJSON(receipt,record);log('Removed '+target.path);
        }
        if(archive&&completed) {
          // Relocate the remaining records atomically with every candidate lock still held.
          // No records are deleted or flattened; relative log/receipt paths remain usable.
          assertIdle(job,isAlive,new Set(movedLocks.map(l=>path.join(job.directory,l.relative))));
          if((inUse||snapshotUsage())(job.directory)) {
            const reason='workspace became active before archival';
            record.skipped.push({directory:job.directory,reason});log('Skipped '+job.directory+': '+reason);
          }else {
            regularPath(plan.root,path.relative(plan.root,job.directory));
            const stat=fs.lstatSync(job.directory);
            assert.ok(stat.dev===archive.device&&stat.ino===archive.inode,'archive source identity changed');
            const destination=managedDirectory(plan.root,path.relative(plan.root,archive.destination));
            assert.ok(!exists(destination),'build history destination already exists: '+destination);
            fs.mkdirSync(path.dirname(destination),{recursive:true});
            record.archiveIntent=archive;writeJSON(receipt,record);
            fs.renameSync(job.directory,destination);moved=true;
            record.archived.push({from:job.directory,to:destination});delete record.archiveIntent;
            writeJSON(receipt,record);log('Archived '+job.directory+' -> '+destination);
          }
        }
        if(job.kind==='temporary'&&completed)fs.unlinkSync(job.registryFile);
      }finally{unlock();}
    }
  }catch(error){record.error=error.message;throw error;}
  finally{record.finishedAt=new Date().toISOString();try{writeJSON(receipt,record);}finally{release();}}
  return record;
}
function main(argv,projectRoot=path.resolve(__dirname,'..')) {
  if(argv[0]==='--register-temp') {
    assert.ok(argv.length===4&&argv[2]==='--versions','use make clean-register-temp TEMP_DIR=/path TEMP_VERSIONS=0.11.1,0.11.2');
    console.log(registerTemporary(projectRoot,argv[1],argv[3].split(',')));return;
  }
  let confirmFinished=[];
  const confirmation=argv.indexOf('--confirm-finished');
  if(confirmation>=0) {
    assert.ok(!argv.includes('--auto'),'auto cleanup cannot override missing completion receipts');
    assert.ok(argv[confirmation+1],'confirm-finished requires candidate directory names');
    confirmFinished=argv[confirmation+1].split(',');argv=[...argv.slice(0,confirmation),...argv.slice(confirmation+2)];
  }
  assert.ok(argv.every(arg=>['--dry-run','--auto'].includes(arg)),'usage: make clean [CLEAN_ARGS="--dry-run [--confirm-finished id,id]"]');
  const plan=createPlan(projectRoot,{confirmFinished});
  if(confirmFinished.length)console.log('Explicitly confirmed finished for this invocation only: '+confirmFinished.join(', '));
  console.log('Keep release files for versions: '+(plan.versions.join(', ')||'(none)'));
  for(const [group,versions] of Object.entries(plan.retention))console.log('Keep '+group+': '+(versions.join(', ')||'(no successful version; skip pruning)'));
  for(const {directory,reason} of plan.skipped)console.log('Skipped '+directory+': '+reason);
  if(argv.includes('--dry-run')) {
    for(const job of plan.jobs)if(job.store?.cleanupId)console.log('Would verify and clean Windows VM jobs for published submission '+job.store.cleanupId+' in '+job.directory);
    for(const target of plan.remove)console.log('Would remove '+target.path);
    for(const entry of plan.archive)console.log('Would archive '+entry.path+' -> '+entry.destination);
  }else {
    const record=applyPlan(plan);
    if(record?.windows.some(entry=>entry.error))throw Error('Windows VM cleanup pending. Retry with make clean.');
  }
  console.log((argv.includes('--dry-run')?'Planned':'Processed')+' '+plan.remove.length+' cleanup targets, '+plan.archive.length+' history moves; '+plan.artifacts.length+' verified retained artifacts.');
}
if(require.main===module) {
  try {main(process.argv.slice(2));} catch(error) {
    console.error('Cleanup incomplete: '+error.message);
    if(!process.argv.includes('--auto'))process.exitCode=1;
  }
}
module.exports={createPlan,applyPlan,compareVersions,registerTemporary};
