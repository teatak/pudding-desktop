// Store uploads and certification are explicit commands, separate from Mac publication.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {readWindowsCandidate}=require('./release-candidate.cjs');
const {sha256File}=require('./release-metadata.cjs');
const {lock,writeJSON}=require('./build-session.cjs');
const {createZip}=require('./store-zip.cjs');
const {cleanupPublishedWindows}=require('./windows-build-cleanup.cjs');
const {managedDirectory}=require('./cleanup-workspaces.cjs');
const apiModule=require('./store-api.cjs');
const {applicationId,identityName,publisher,safeText}=apiModule;
const appRoute=`/applications/${applicationId}`;
const root=path.resolve(__dirname,'..');
const progressed=new Set(['CommitStarted','PreProcessing','Certification','PendingPublication','Publishing','Published','Release']);
const failed=new Set(['CommitFailed','PreProcessingFailed','CertificationFailed','PublishFailed','ReleaseFailed','Canceled']);
function digest(value) {
  const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
  return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}
function submissionRoute(id){assert.match(id||'',/^\d+$/,'invalid submission ID');return `${appRoute}/submissions/${id}`;}
function metadata(submission) {
  const data=structuredClone(submission);
  for(const key of ['id','status','statusDetails','fileUploadUrl','friendlyName']) delete data[key];
  assert.ok(data.listings&&Object.keys(data.listings).length&&data.pricing&&Array.isArray(data.applicationPackages),'incomplete Store submission metadata');
  return data;
}
function metadataHash(data) {
  const normalized=structuredClone(data);
  // Microsoft owns this read-only capability flag; actual pricing stays compared.
  delete normalized.pricing.isAdvancedPricingModel;
  normalized.applicationPackages=normalized.applicationPackages.map(pkg=>Object.fromEntries(
    ['fileName','fileStatus','minimumDirectXVersion','minimumSystemRam'].map(key=>[key,pkg[key]])));
  return digest(normalized);
}
function checkApp(app) {
  assert.equal(app.id,applicationId,'wrong Store application');
  assert.equal(app.packageIdentityName,identityName,'Store package identity mismatch');
  assert.equal(app.publisherName.toUpperCase(),publisher,'Store publisher mismatch');
  assert.match(app.lastPublishedApplicationSubmission?.id||'',/^\d+$/,'a published Store baseline is required');
}
function makePayload(baseline,candidate,notes,mode) {
  const data=metadata(baseline);
  assert.ok(['Manual','Immediate'].includes(mode),'publish mode must be Manual or Immediate');
  assert.deepEqual(Object.keys(notes).sort(),Object.keys(data.listings).sort(),'notes must cover exactly the existing Store listing languages');
  assert.ok(!data.packageDeliveryOptions?.isMandatoryUpdate,'mandatory updates are unsupported by the Store API');
  assert.ok(!data.packageDeliveryOptions?.packageRollout?.isPackageRollout,'finish or review the existing gradual rollout before this workflow');
  const next=candidate.source.version.split('.').map(Number).concat(0);
  assert.equal(next.length,4);assert.ok(next.every(n=>Number.isInteger(n)&&n>=0&&n<=65535));
  for(const pkg of data.applicationPackages) {
    assert.equal(pkg.fileStatus,'Uploaded','baseline packages must be uploaded');
    assert.ok(['x64','arm64'].includes(String(pkg.architecture).toLowerCase()),'unexpected baseline architecture; review Store package retention');
    assert.match(pkg.version||'',/^\d+\.\d+\.\d+\.\d+$/,'invalid baseline package version');
    const prior=pkg.version.split('.').map(Number),different=next.findIndex((n,i)=>n!==prior[i]);
    assert.ok(different>=0&&next[different]>prior[different],'Store candidate must be newer than every published package');
    pkg.fileStatus='PendingDelete';
  }
  for(const [locale,listing] of Object.entries(data.listings)) {
    assert.ok(typeof notes[locale]==='string'&&notes[locale].trim()&&notes[locale].length<=1500,'Store release notes must be 1–1500 characters per language');
    assert.ok(listing.baseListing,'missing base listing');listing.baseListing.releaseNotes=notes[locale];
    for(const override of Object.values(listing.platformOverrides||{})) override.releaseNotes=notes[locale];
  }
  data.targetPublishMode=mode;
  data.applicationPackages.push(...candidate.assets.map(asset=>({fileName:asset.name,fileStatus:'PendingUpload',minimumDirectXVersion:'None',minimumSystemRam:'None'})));
  return data;
}
function summarize(id,result) {
  const details=result.statusDetails||{};
  return {applicationId,submissionId:id,status:result.status,published:result.status==='Published',
    errors:(details.errors||[]).map(e=>({code:safeText(e.code),details:safeText(e.details)})),
    warnings:(details.warnings||[]).map(e=>({code:safeText(e.code),details:safeText(e.details)})),
    certificationReportCount:(details.certificationReports||[]).length};
}
function verifyState(state,identity,candidate) {
  assert.equal(state.formatVersion,1,'unsupported Store receipt');
  assert.deepEqual(state.identity,identity,'Store receipt/source/account changed');
  assert.equal(metadataHash(state.payload),metadataHash(makePayload(state.baseline,candidate,state.notes,state.publishMode)),
    'saved Store payload differs from the accepted release plan');
}
function verifyBaseline(app,state) {
  assert.ok(app.lastPublishedApplicationSubmission.id===state.baselineId||
    (state.commitIntent&&app.lastPublishedApplicationSubmission.id===state.submissionId),
    'published Store baseline changed; review the existing submission');
}
function verifyAssets(candidate) {
  for (const asset of candidate.assets) {
    assert.equal(fs.statSync(asset.filePath).size,asset.size,'Store package size changed');
    assert.equal(sha256File(asset.filePath),asset.sha256,'Store package checksum changed');
  }
}
async function prepare({candidate,directory,config,notes,publishMode,recoverCreated,api,onPublishedBaseline}) {
  const stateFile=path.join(directory,'submission.json');
  const identity={applicationId,config,source:candidate.source,assets:candidate.assets.map(({name,size,sha256})=>({name,size,sha256}))};
  let state=fs.existsSync(stateFile)?JSON.parse(fs.readFileSync(stateFile)):undefined;
  if(state) {
    verifyState(state,identity,candidate);
    if(notes) assert.deepEqual(notes,state.notes,'release notes changed; preserve the existing submission');
    if(publishMode) assert.equal(publishMode,state.publishMode,'publication policy changed');
  }
  const app=await api.request('GET',appRoute);checkApp(app);
  const pending=app.pendingApplicationSubmission?.id;
  if(state?.submissionId) {
    assert.ok(!pending||pending===state.submissionId,'another Store submission is active');
    assert.ok(!recoverCreated||recoverCreated===state.submissionId,'recovery ID differs from the saved submission');
    verifyBaseline(app,state);
  } else if(state?.createIntent) {
    assert.ok(recoverCreated&&recoverCreated===pending,'creation outcome unknown; inspect the pending submission, then explicitly use --recover-created <id>');
    assert.equal(app.lastPublishedApplicationSubmission.id,state.baselineId,'published baseline changed');
    const recovered=await api.request('GET',submissionRoute(recoverCreated));
    assert.equal(recovered.status,'PendingCommit');
    assert.equal(metadataHash(metadata(recovered)),metadataHash(state.baseline),'pending submission does not match the saved baseline');
    state.submissionId=recoverCreated;writeJSON(stateFile,state);
  } else {
    assert.ok(!pending,'Partner Center already has a pending submission; do not overwrite or delete it');
    assert.ok(!recoverCreated,'there is no recorded creation to recover');
    assert.ok(notes,'--notes <JSON file> is required for a new Store submission');
    const baselineId=app.lastPublishedApplicationSubmission.id;
    const baseline=await api.request('GET',submissionRoute(baselineId));
    assert.equal(baseline.status,'Published','latest Store baseline is not published');
    const payload=makePayload(baseline,candidate,notes,publishMode||'Manual');
    verifyAssets(candidate);
    onPublishedBaseline?.(summarize(baselineId,baseline));
    state={formatVersion:1,identity,baselineId,baseline:metadata(baseline),notes,publishMode:publishMode||'Manual',payload,createIntent:true};
    writeJSON(stateFile,state);
    const created=await api.request('POST',`${appRoute}/submissions`);
    submissionRoute(created.id);state.submissionId=created.id;writeJSON(stateFile,state);
  }
  const route=submissionRoute(state.submissionId);
  let current=await api.request('GET',route);
  if(progressed.has(current.status)||failed.has(current.status)) {
    assert.ok(state.commitIntent,'submission was changed outside this workflow');
    return summarize(state.submissionId,current);
  }
  assert.equal(current.status,'PendingCommit','Store draft is not editable');
  const currentHash=metadataHash(metadata(current)),expected=metadataHash(state.payload),baselineHash=metadataHash(state.baseline);
  assert.ok(currentHash===expected||(!state.metadataApplied&&currentHash===baselineHash),'Store metadata changed outside this workflow; no automatic overwrite');
  if(currentHash!==expected) {
    await api.request('PUT',route,state.payload);
    current=await api.request('GET',route);
    assert.equal(metadataHash(metadata(current)),expected,'Store did not preserve the requested metadata');
  }
  state.metadataApplied=true;writeJSON(stateFile,state);
  const zip=path.join(directory,'packages.zip');
  if(!state.zip||!fs.existsSync(zip)) {
    const generated=createZip(zip,candidate.assets);
    if(state.zip) assert.deepEqual(generated,state.zip,'rebuilt upload archive differs');
    state.zip=generated;writeJSON(stateFile,state);
  }
  assert.deepEqual({size:fs.statSync(zip).size,sha256:sha256File(zip)},state.zip,'upload archive changed');
  assert.equal(typeof current.fileUploadUrl,'string','Store did not provide an upload URL');
  const uploaded=await api.upload(current.fileUploadUrl,zip);
  assert.deepEqual(uploaded,state.zip,'uploaded ZIP differs');
  state.uploaded=true;writeJSON(stateFile,state);
  return {...summarize(state.submissionId,current),prepared:true,publishMode:state.publishMode};
}
async function submit({candidate,directory,config,api,retryCommit}) {
  const stateFile=path.join(directory,'submission.json'),state=JSON.parse(fs.readFileSync(stateFile));
  verifyState(state,{applicationId,config,source:candidate.source,assets:candidate.assets.map(({name,size,sha256})=>({name,size,sha256}))},candidate);
  assert.ok(state.uploaded&&state.metadataApplied,'run store-prepare before store-submit');
  const route=submissionRoute(state.submissionId),app=await api.request('GET',appRoute);checkApp(app);
  assert.ok(!app.pendingApplicationSubmission?.id||app.pendingApplicationSubmission.id===state.submissionId,'another Store submission is active');
  verifyBaseline(app,state);
  const current=await api.request('GET',route);
  if(progressed.has(current.status)||(failed.has(current.status)&&!(current.status==='CommitFailed'&&retryCommit))) {
    assert.ok(state.commitIntent,'submission was changed outside this workflow');
    return summarize(state.submissionId,current);
  }
  assert.ok(current.status==='PendingCommit'||(current.status==='CommitFailed'&&retryCommit),'Store submission cannot be committed');
  assert.equal(metadataHash(metadata(current)),metadataHash(state.payload),'Store metadata changed; do not commit');
  assert.ok(!state.commitIntent||retryCommit,'commit outcome unknown and still PendingCommit; query store-status, then explicitly use --retry-commit if needed');
  verifyAssets(candidate);
  const zip=path.join(directory,'packages.zip');
  assert.deepEqual({size:fs.statSync(zip).size,sha256:sha256File(zip)},state.zip,'upload archive changed');
  assert.deepEqual(await api.upload(current.fileUploadUrl,zip),state.zip,'Store upload no longer matches');
  state.commitIntent=true;writeJSON(stateFile,state);
  await api.request('POST',route+'/commit');
  return summarize(state.submissionId,await api.request('GET',route+'/status'));
}
function options(argv) {
  const [command,...rest]=argv;
  assert.ok(['store-check','store-prepare','store-submit','store-status'].includes(command));
  const result={command};
  for(let i=0;i<rest.length;i+=2) {
    if(rest[i]==='--retry-commit') {assert.ok(!result.retryCommit,'duplicate retry flag');result.retryCommit=true;i--;continue;}
    const key={'--config':'config','--notes':'notes','--publish-mode':'publishMode','--recover-created':'recoverCreated','--submission':'submission'}[rest[i]];
    assert.ok(key&&rest[i+1]&&!rest[i+1].startsWith('--')&&!result[key],'invalid/duplicate Store option');result[key]=rest[i+1];
  }
  assert.ok(!result.notes&&!result.publishMode&&!result.recoverCreated||command==='store-prepare','draft options require store-prepare');
  assert.ok(!result.retryCommit||command==='store-submit','--retry-commit requires store-submit');
  assert.ok(!result.submission||command==='store-status','--submission requires store-status');
  return result;
}
async function main(argv,env=process.env,projectRoot=root,deps={}) {
  const opt=options(argv),config=apiModule.readConfig(path.resolve(projectRoot,opt.config||'dist/store-config.json'));
  const api=deps.api||apiModule.client(config,{env});
  function recordStatus(directory,result) {
    writeJSON(path.join(directory,'status.json'),result);
    if(!result.published)return;
    try {
      const done=cleanupPublishedWindows(path.dirname(directory),projectRoot,{env,run:deps.runCleanup});
      if(done)console.error('Cleaned published Windows build jobs: '+done.jobs.join(', '));
    }catch(error) {
      console.warn('Store published. Windows VM cleanup incomplete, retry with make clean: '+error.message);
    }
  }
  function refreshMatchingStatus(directory,result) {
    const file=path.join(directory,'submission.json');
    const matches=()=>fs.existsSync(file)&&JSON.parse(fs.readFileSync(file)).submissionId===result.submissionId;
    if(!matches())return false;
    const unlock=lock(directory);
    try {
      if(!matches())return false;
      recordStatus(directory,result);
      return true;
    } finally {unlock();}
  }
  // The last release may have gone live without a final store-status call.
  // Reuse Microsoft's already verified baseline, never guess by version.
  function onPublishedBaseline(result) {
    try {
      const builds=managedDirectory(projectRoot,'dist/builds');
      if(!fs.existsSync(builds))return;
      for(const entry of fs.readdirSync(builds,{withFileTypes:true})) {
        if(!entry.isDirectory()||!/^[a-f0-9]{8}-[a-f0-9]{12}$/.test(entry.name))continue;
        if(refreshMatchingStatus(managedDirectory(builds,entry.name+'/store'),result))return;
      }
    }catch(error) {
      console.warn('Could not refresh previous Store release. Retry its store-status: '+error.message);
    }
  }
  if(opt.command==='store-check') {
    const app=await api.request('GET',appRoute);checkApp(app);
    const baseline=await api.request('GET',submissionRoute(app.lastPublishedApplicationSubmission.id));
    const result={applicationId,identityName,authenticated:true,baselineSubmissionId:baseline.id,
      pendingSubmissionId:app.pendingApplicationSubmission?.id||null,languages:Object.keys(baseline.listings||{}),
      apiCompatibility:'Authentication and reads passed; write permissions and current feature support require first draft validation'};
    console.log(JSON.stringify(result,null,2));return result;
  }
  if(opt.command==='store-status') {
    let id=opt.submission;
    if(!id&&env.BUILD_RESULT) id=JSON.parse(fs.readFileSync(path.join(path.dirname(path.resolve(env.BUILD_RESULT)),'store/submission.json'))).submissionId;
    if(!id) {const app=await api.request('GET',appRoute);checkApp(app);id=app.pendingApplicationSubmission?.id||app.lastPublishedApplicationSubmission.id;}
    const result=summarize(id,await api.request('GET',submissionRoute(id)+'/status'));
    // Retention needs the latest confirmed state, not the original CommitStarted receipt.
    if(env.BUILD_RESULT)refreshMatchingStatus(path.join(path.dirname(path.resolve(env.BUILD_RESULT)),'store'),result);
    console.log(JSON.stringify(result,null,2));if(failed.has(result.status)) process.exitCode=1;return result;
  }
  assert.ok(!env.PUDDING_APP_VERSION,'version overrides are unsupported');
  const candidate=readWindowsCandidate(env.BUILD_RESULT,projectRoot),directory=path.join(path.dirname(candidate.receiptPath),'store');
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const unlock=lock(directory);
  try {
    const params={candidate,directory,config,api,onPublishedBaseline,
      notes:opt.notes?JSON.parse(fs.readFileSync(path.resolve(projectRoot,opt.notes))):undefined,publishMode:opt.publishMode,recoverCreated:opt.recoverCreated,retryCommit:opt.retryCommit};
    const result=await (opt.command==='store-prepare'?prepare:submit)(params);
    recordStatus(directory,result);console.log(JSON.stringify(result,null,2));
    if(failed.has(result.status)) process.exitCode=1;return result;
  } finally {unlock();}
}
module.exports={main,options,metadata,metadataHash,makePayload,summarize,digest,prepare,submit,checkApp};
