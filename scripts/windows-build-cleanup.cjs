// Only the two VM attempts that supplied a published Store submission are disposable.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {writeJSON}=require('./build-session.cjs');
const {readConfig}=require('./desktop-build.cjs');
const {readWindowsCandidate}=require('./release-candidate.cjs');
const {sha256File}=require('./release-metadata.cjs');
const {applicationId}=require('./store-api.cjs');
const {sshArgs,psCommand,quotePS}=require('./windows-vm.cjs');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const exists=file=>!!fs.lstatSync(file,{throwIfNoEntry:false});

function storeRetention(directory) {
  const file=path.join(directory,'store/submission.json'),status=path.join(directory,'store/status.json');
  if(!exists(file))return {pending:false};
  if(!exists(status))return {pending:true};
  const state=read(file),confirmed=read(status);
  if(!state.submissionId||confirmed.submissionId!==state.submissionId||
    (confirmed.applicationId&&confirmed.applicationId!==applicationId))return {pending:true};
  if(confirmed.status==='Canceled')return {pending:false};
  if(confirmed.status!=='Published')return {pending:true};
  const done=path.join(directory,'store/windows-cleanup.json');
  if(state.commitIntent&&state.uploaded&&confirmed.applicationId===applicationId&&
    (!exists(done)||read(done).submissionId!==state.submissionId))return {pending:false,cleanupId:state.submissionId};
  return {pending:false};
}

function runCleanup(config,jobs) {
  // Keep the script on stdin, well below the Windows command-line length limit.
  const script=fs.readFileSync(path.join(__dirname,'windows-build-cleanup.ps1'),'utf8');
  const command=psCommand(config,`& ([scriptblock]::Create([Console]::In.ReadToEnd())) ${quotePS(config.buildRoot)} (ConvertFrom-Json ${quotePS(JSON.stringify(jobs))})`);
  const result=spawnSync('ssh',[...sshArgs(config),config.host,command],{input:script,encoding:'utf8',timeout:300000});
  if(result.error)throw result.error;
  if(result.status!==0)throw Error(result.stderr.trim()||'Windows cleanup SSH failed');
  assert.deepEqual(JSON.parse(result.stdout),jobs.map(job=>job.id),'Windows cleanup not acknowledged');
}

// The caller holds the candidate's Store lock. A failed SSH call leaves no success
// marker, so a later status refresh or make clean can retry the same jobs.
function cleanupPublishedWindows(directory,projectRoot,{env=process.env,run=runCleanup}={}) {
  const {cleanupId}=storeRetention(directory);
  if(!cleanupId)return;
  const state=read(path.join(directory,'store/submission.json'));
  const candidate=readWindowsCandidate(path.join(directory,'build-result.json'),projectRoot);
  assert.equal(state.identity.applicationId,applicationId);
  assert.deepEqual(state.identity.source,candidate.source,'published Windows source mismatch');
  assert.deepEqual(state.identity.assets,candidate.assets.map(({name,size,sha256})=>({name,size,sha256})),'published Windows packages mismatch');
  assert.ok(candidate.jobs,'missing Windows build provenance');
  const config=readConfig(path.resolve(projectRoot,env.WINDOWS_VM_CONFIG||'dist/windows-vm.json'));
  const jobs=candidate.jobs.map(job=>{
    const {id,architectures:[arch]}=job.request;
    assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{12}$/);
    assert.equal(id.slice(0,8),candidate.source.desktop.slice(0,8),'Windows job commit mismatch');
    const attempt=path.join(directory,'attempts','windows-'+arch,id);
    const pointer=read(path.join(attempt,'windows-job.json'));
    assert.equal(pointer.host,config.host,'Windows build host changed');
    assert.equal(pointer.job,config.buildRoot+'/'+id,'Windows build path changed');
    assert.deepEqual(pointer.request,job.request,'Windows build pointer mismatch');
    const request=path.join(attempt,'request.json'),result=path.join(attempt,'windows/result.json');
    assert.deepEqual(read(request),{...job.request,environmentScript:config.environmentScript},'Windows request changed');
    assert.deepEqual(read(result),job,'Windows result changed');
    return {id,arch,version:candidate.source.version,requestHash:sha256File(request),resultHash:sha256File(result),packageHash:job.artifacts[0].sha256};
  });
  run(config,jobs);
  const receipt={submissionId:cleanupId,jobs:jobs.map(job=>job.id),finishedAt:new Date().toISOString()};
  writeJSON(path.join(directory,'store/windows-cleanup.json'),receipt);
  return receipt;
}
module.exports={storeRetention,cleanupPublishedWindows,runCleanup};
