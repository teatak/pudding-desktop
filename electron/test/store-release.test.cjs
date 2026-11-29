const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {sha256File}=require('../../scripts/release-metadata.cjs');
const {prepare,submit,makePayload,metadataHash,metadata,options,summarize,main}=require('../../scripts/store-release.cjs');
const {applicationId,identityName,publisher}=require('../../scripts/store-api.cjs');
const config={tenantId:'11111111-1111-1111-1111-111111111111',clientId:'22222222-2222-2222-2222-222222222222'};
test('Store status refreshes only the matching local submission receipt for retention',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-store-status-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const directory=path.join(root,'dist/builds/candidate/store');fs.mkdirSync(directory,{recursive:true});
  fs.writeFileSync(path.join(root,'dist/store-config.json'),JSON.stringify(config));
  fs.writeFileSync(path.join(directory,'submission.json'),JSON.stringify({submissionId:'11'}));
  const env={BUILD_RESULT:path.join(path.dirname(directory),'build-result.json')};
  const api={request:async method=>{assert.equal(method,'GET');return {status:'Published'};}};
  await main(['store-status'],env,root,{api});
  const status=path.join(directory,'status.json'),saved=fs.readFileSync(status,'utf8');
  assert.equal(JSON.parse(saved).status,'Published');assert.equal(JSON.parse(saved).submissionId,'11');
  await main(['store-status','--submission','12'],env,root,{api});
  assert.equal(fs.readFileSync(status,'utf8'),saved,'querying another submission must not overwrite retention state');
});
function fixture(t) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-store-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const candidate={source:{desktop:'a'.repeat(40),core:'b'.repeat(40),version:'1.2.3',channel:'stable'},assets:['x64','arm64'].map(arch=>{
    const name=`Pudding-1.2.3-windows-${arch}.appx`,filePath=path.join(directory,name);
    fs.writeFileSync(filePath,'accepted bytes '+arch);
    return {name,filePath,size:fs.statSync(filePath).size,sha256:sha256File(filePath)};
  })};
  const notes={'en-us':'Changes in English','zh-cn':'本次改进'};
  const baseline={id:'10',status:'Published',friendlyName:'Old submission',fileUploadUrl:'https://never-persist.invalid/?sig=old',
    listings:Object.fromEntries(Object.keys(notes).map(locale=>[locale,{baseListing:{title:'Pudding',releaseNotes:'Old notes',description:'Preserve this',images:[{fileName:'shot.png',fileStatus:'Uploaded'}]},platformOverrides:{Windows10:{releaseNotes:'Old platform notes',description:'Keep override'}}}])),
    pricing:{priceId:'Free',markets:{CN:{priceId:'Free'},US:{priceId:'Free'}}},targetPublishMode:'Immediate',
    applicationCategory:'Productivity',hardwarePreferences:[],allowTargetFutureDeviceFamilies:false,
    applicationPackages:['x64','arm64'].map(architecture=>({fileName:`old-${architecture}.appx`,fileStatus:'Uploaded',version:'1.2.2.0',architecture,minimumDirectXVersion:'None',minimumSystemRam:'None',id:architecture})),
    packageDeliveryOptions:{isMandatoryUpdate:false,packageRollout:{isPackageRollout:false}}};
  const remote={app:{id:applicationId,packageIdentityName:identityName,publisherName:publisher,lastPublishedApplicationSubmission:{id:'10'}},baseline,current:null,writes:[],uploads:0};
  const api={request:async(method,route,body)=>{
    if(method!=='GET') remote.writes.push({method,route});
    if(route===`/applications/${applicationId}`) return structuredClone(remote.app);
    if(method==='POST'&&route.endsWith('/submissions')) {
      remote.current={...structuredClone(baseline),id:'11',status:'PendingCommit',fileUploadUrl:'https://fixture.blob.core.windows.net/container/upload.zip?sig=secret-fixture'};
      remote.app.pendingApplicationSubmission={id:'11'};
      if(remote.loseCreate){remote.loseCreate=false;throw Error('lost creation response');}
      return structuredClone(remote.current);
    }
    if(method==='PUT') {
      remote.current={...structuredClone(body),id:'11',status:'PendingCommit',fileUploadUrl:remote.current.fileUploadUrl};
      if(remote.normalizePricingModel) remote.current.pricing.isAdvancedPricingModel=false;
      if(remote.losePut){remote.losePut=false;throw Error('lost metadata response');}
      return structuredClone(remote.current);
    }
    if(method==='POST'&&route.endsWith('/commit')) {
      remote.current.status=remote.holdCommit?'PendingCommit':'CommitStarted';
      if(remote.loseCommit) {remote.loseCommit=false;throw Error('lost commit response');}
      return {};
    }
    if(route.endsWith('/10')) return structuredClone(baseline);
    if(route.endsWith('/status')) return {status:remote.current.status,statusDetails:remote.current.statusDetails};
    return structuredClone(remote.current);
  },upload:async(sas,file)=>{
    remote.uploads++;if(remote.loseUpload){remote.loseUpload=false;throw Error('lost upload response');}
    return {size:fs.statSync(file).size,sha256:sha256File(file)};
  }};
  const params={directory,candidate,config,notes,api};
  const stateFile=path.join(directory,'submission.json');
  const read=()=>JSON.parse(fs.readFileSync(stateFile)),save=state=>fs.writeFileSync(stateFile,JSON.stringify(state));
  return {directory,candidate,notes,baseline,remote,api,params,read,save};
}
test('Store draft preserves listings/pricing/artwork and replaces both architectures; certification is explicit',async t=>{
  const f=fixture(t),result=await prepare(f.params);
  assert.equal(result.prepared,true);assert.equal(result.publishMode,'Manual');assert.equal(result.status,'PendingCommit');
  assert.deepEqual(f.remote.current.pricing,f.baseline.pricing);
  assert.deepEqual(f.remote.current.listings['en-us'].baseListing.images,f.baseline.listings['en-us'].baseListing.images);
  assert.equal(f.remote.current.listings['zh-cn'].platformOverrides.Windows10.releaseNotes,f.notes['zh-cn']);
  assert.deepEqual(f.remote.current.applicationPackages.map(p=>p.fileStatus),['PendingDelete','PendingDelete','PendingUpload','PendingUpload']);
  assert.ok(f.remote.writes.every(w=>!w.route.endsWith('/commit')));
  assert.ok(!JSON.stringify(f.read()).includes('sig='));
  const committed=await submit(f.params);assert.equal(committed.status,'CommitStarted');
  const count=f.remote.writes.length;await submit(f.params);assert.equal(f.remote.writes.length,count);
  f.remote.current.status='Published';f.remote.app.lastPublishedApplicationSubmission={id:'11'};delete f.remote.app.pendingApplicationSubmission;
  assert.equal((await submit(f.params)).published,true);
});
test('Store rejects changed local packages before draft creation or submission without private archival',async t=>{
  const f=fixture(t),asset=f.candidate.assets[0],original=fs.readFileSync(asset.filePath);
  fs.writeFileSync(asset.filePath,Buffer.alloc(asset.size));
  await assert.rejects(prepare(f.params),/package checksum changed/);
  assert.equal(f.remote.writes.length,0);assert.equal(f.remote.uploads,0);
  fs.writeFileSync(asset.filePath,original);
  await prepare({...f.params,publishMode:'Immediate'});
  assert.equal(f.remote.current.targetPublishMode,'Immediate');
  const writes=f.remote.writes.length,uploads=f.remote.uploads;
  fs.appendFileSync(asset.filePath,'changed');
  await assert.rejects(submit(f.params),/package size changed/);
  assert.equal(f.remote.writes.length,writes);assert.equal(f.remote.uploads,uploads);
});
test('Store upload failure resumes the same draft, notes, and bytes without repeating metadata writes',async t=>{
  const f=fixture(t);f.remote.loseUpload=true;
  await assert.rejects(prepare(f.params),/lost upload/);const before=f.read();
  await prepare({...f.params,notes:undefined});assert.deepEqual(f.read().zip,before.zip);
  assert.equal(f.remote.writes.length,2);assert.equal(f.remote.uploads,2);
  await assert.rejects(prepare({...f.params,notes:{...f.notes,'en-us':'Other'}}),/notes changed/);
});
test('lost metadata response is reconciled from the remote draft before any repeat PUT',async t=>{
  const f=fixture(t);f.remote.losePut=true;
  await assert.rejects(prepare(f.params),/lost metadata/);await prepare(f.params);
  assert.equal(f.remote.writes.filter(w=>w.method==='PUT').length,1);
});
test('lost draft creation requires explicit recovery and cannot create a duplicate',async t=>{
  const f=fixture(t);f.remote.loseCreate=true;
  await assert.rejects(prepare(f.params),/lost creation/);
  await assert.rejects(prepare(f.params),/creation outcome unknown/);
  await prepare({...f.params,recoverCreated:'11'});
  assert.equal(f.remote.writes.filter(w=>w.method==='POST').length,1);
  await assert.rejects(prepare({...f.params,recoverCreated:'12'}),/recovery ID differs/);
});
test('lost commit response is read-only reconciled; a still-pending result requires explicit retry',async t=>{
  const f=fixture(t);await prepare(f.params);f.remote.loseCommit=true;f.remote.holdCommit=true;
  await assert.rejects(submit(f.params),/lost commit/);
  await assert.rejects(submit(f.params),/commit outcome unknown/);
  assert.equal(f.remote.writes.filter(w=>w.route.endsWith('/commit')).length,1);
  f.remote.holdCommit=false;assert.equal((await submit({...f.params,retryCommit:true})).status,'CommitStarted');
});
test('foreign draft and changed published baseline are never overwritten',async t=>{
  const f=fixture(t);f.remote.app.pendingApplicationSubmission={id:'999'};
  await assert.rejects(prepare(f.params),/already has a pending/);assert.equal(f.remote.writes.length,0);
  delete f.remote.app.pendingApplicationSubmission;await prepare(f.params);
  f.remote.app.lastPublishedApplicationSubmission={id:'99'};
  await assert.rejects(prepare(f.params),/baseline changed/);await assert.rejects(submit(f.params),/baseline changed/);
});
test('remote edits and edited local payload block submission',async t=>{
  const f=fixture(t);await prepare(f.params);
  f.remote.current.listings['en-us'].baseListing.description='Human edit';
  await assert.rejects(prepare(f.params),/metadata changed/);await assert.rejects(submit(f.params),/metadata changed/);
  const state=f.read();state.payload.pricing.priceId='Paid';f.save(state);
  await assert.rejects(prepare(f.params),/saved Store payload/);await assert.rejects(submit(f.params),/saved Store payload/);
});
test('upload ZIP crash recovery regenerates unrecorded bytes but rejects recorded archive mutation',async t=>{
  const f=fixture(t);await prepare(f.params);const state=f.read();delete state.zip;f.save(state);
  fs.writeFileSync(path.join(f.directory,'packages.zip'),'interrupted/unrecorded archive');
  await prepare(f.params);assert.ok(f.read().zip.sha256);
  fs.appendFileSync(path.join(f.directory,'packages.zip'),'mutation');
  await assert.rejects(submit(f.params),/upload archive changed/);
});
test('incompatible baseline, missing locales, stale version and unsupported architecture fail before remote writes',t=>{
  const f=fixture(t);
  for(const change of [b=>b.packageDeliveryOptions.isMandatoryUpdate=true,b=>b.packageDeliveryOptions.packageRollout.isPackageRollout=true,
    b=>b.applicationPackages[0].version='1.2.3.0',b=>b.applicationPackages[0].architecture='x86']) {
    const b=structuredClone(f.baseline);change(b);assert.throws(()=>makePayload(b,f.candidate,f.notes,'Manual'));
  }
  assert.throws(()=>makePayload(f.baseline,f.candidate,{'en-us':'Only English'},'Manual'),/listing languages/);
  assert.equal(makePayload(f.baseline,f.candidate,f.notes,'Immediate').targetPublishMode,'Immediate');
});
test('API-populated package fields do not mask changes to writable submission metadata',t=>{
  const f=fixture(t),a=metadata(f.baseline),b=structuredClone(a);
  b.applicationPackages[0].id='new server id';assert.equal(metadataHash(a),metadataHash(b));
  b.applicationPackages[0].fileName='changed.appx';assert.notEqual(metadataHash(a),metadataHash(b));
});
test('read-only credential check needs no build and never creates a submission',async t=>{
  const f=fixture(t);fs.mkdirSync(path.join(f.directory,'dist'));fs.writeFileSync(path.join(f.directory,'dist/store-config.json'),JSON.stringify(config));
  const result=await main(['store-check'],{},f.directory,{api:f.api});
  assert.equal(result.authenticated,true);assert.deepEqual(result.languages,['en-us','zh-cn']);assert.equal(f.remote.writes.length,0);
});
test('command scope and safe summaries reject accidental operations and redact upload credentials',()=>{
  assert.throws(()=>options(['store-submit','--publish-mode','Immediate']));
  assert.throws(()=>options(['store-prepare','--retry-commit']));
  assert.equal(options(['store-submit','--retry-commit']).retryCommit,true);
  const summary=summarize('11',{status:'CertificationFailed',statusDetails:{errors:[{code:'Bad',details:'https://store.blob.core.windows.net/a?sig=secret Bearer token'}]}});
  assert.ok(!JSON.stringify(summary).includes('secret'));assert.ok(!JSON.stringify(summary).includes('Bearer token'));
});

test('read-only pricing model normalization permits preparation and reconciliation without another PUT',async t=>{
  for(const lostResponse of [false,true]) {
    const f=fixture(t);f.baseline.pricing.isAdvancedPricingModel=true;
    f.remote.normalizePricingModel=true;f.remote.losePut=lostResponse;
    if(lostResponse) await assert.rejects(prepare(f.params),/lost metadata/);
    assert.equal((await prepare(f.params)).prepared,true);
    assert.equal(f.remote.current.pricing.priceId,'Free');
    assert.equal(f.remote.current.pricing.isAdvancedPricingModel,false);
    assert.equal(f.remote.writes.filter(w=>w.method==='PUT').length,1);
    assert.equal((await submit(f.params)).status,'CommitStarted');
  }
});
test('pricing normalization still rejects changes to actual price, markets and trial settings',async t=>{
  for(const change of [p=>p.priceId='Tier2',p=>p.marketSpecificPricings.CN='NotAvailable',p=>p.trialPeriod='OneDay']) {
    const f=fixture(t);Object.assign(f.baseline.pricing,{isAdvancedPricingModel:true,marketSpecificPricings:{CN:'Free'},trialPeriod:'NoFreeTrial'});
    await prepare(f.params);f.remote.current.pricing.isAdvancedPricingModel=false;change(f.remote.current.pricing);
    const writes=f.remote.writes.length;
    await assert.rejects(prepare(f.params),/metadata changed/);
    await assert.rejects(submit(f.params),/metadata changed/);
    assert.equal(f.remote.writes.length,writes);
  }
});
