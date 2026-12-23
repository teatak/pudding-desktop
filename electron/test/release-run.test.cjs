const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {expectedAssetNames,sha256File}=require('../../scripts/release-metadata.cjs');
const {readWindowsCandidate}=require('../../scripts/release-candidate.cjs');
const {createPlan,applyPlan}=require('../../scripts/clean-builds.cjs');
const {applicationId,identityName,publisher}=require('../../scripts/store-api.cjs');
const {main,parse,inspect}=require('../../scripts/release-run.cjs');
function fixture(t) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-release-run-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const repo=path.join(directory,'repo');fs.mkdirSync(repo);
  const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  git('init');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');git('config','commit.gpgsign','false');
  return candidateFixture(repo,git,'1.2.3');
}
function candidateFixture(repo,git,version) {
  const core='b'.repeat(40);
  for(const [name,value] of Object.entries({'package.json':{version},'package-lock.json':{version,packages:{'':{version}}},'core.lock.json':{commit:core}})) fs.writeFileSync(path.join(repo,name),JSON.stringify(value));
  git('add','package.json','package-lock.json','core.lock.json');git('commit','-m','fixture');
  const source={desktop:git('rev-parse','HEAD'),core,version,channel:'stable'};
  const request={id:source.desktop.slice(0,8)+'-123456abcdef',source,architectures:['x64','arm64']};
  const build=path.join(repo,'dist','builds',request.id);
  function asset(platform,relative) {
    const file=path.join(build,platform,'artifacts',relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'fixture bytes '+relative);
    return {path:relative,size:fs.statSync(file).size,sha256:sha256File(file)};
  }
  const mac={formatVersion:1,request,status:'passed',artifacts:expectedAssetNames('v'+version,'stable').map(name=>asset('mac',name))};
  const jobs=['x64','arm64'].map((arch,i)=>({formatVersion:1,request:{id:source.desktop.slice(0,8)+'-'+String(i+1).repeat(12),source,architectures:[arch]},status:'passed',completedArchitectures:[arch],artifacts:[asset('windows',`${arch}/Pudding-${version}-windows-${arch}.appx`)]}));
  const windows={formatVersion:1,request,status:'passed',completedArchitectures:['x64','arm64'],artifacts:jobs.flatMap(job=>job.artifacts),jobs};
  const receipt={formatVersion:1,request,results:[{platform:'mac',status:'passed',result:mac},{platform:'windows',status:'passed',result:windows}]};
  const file=path.join(build,'build-result.json'),save=()=>fs.writeFileSync(file,JSON.stringify(receipt));save();
  return {repo,build,file,receipt,save,git};
}
function storeFixture(t) {
  const f=fixture(t),{source,assets,jobs}=readWindowsCandidate(f.file,f.repo);
  const write=(file,data)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(data));};
  const key=path.join(f.repo,'package.json');
  const vm={host:'builder@vm',buildRoot:'C:/dev/builds',environmentScript:'C:/dev/env.ps1',powershell:'C:/tools/pwsh.exe',identityFile:key,knownHostsFile:key};
  write(path.join(f.repo,'dist/windows-vm.json'),vm);
  write(path.join(f.repo,'dist/store-config.json'),{clientId:'11111111-1111-1111-1111-111111111111',tenantId:'22222222-2222-2222-2222-222222222222'});
  const store=path.join(f.build,'store');
  write(path.join(store,'submission.json'),{submissionId:'11',uploaded:true,commitIntent:true,
    identity:{applicationId,source,assets:assets.map(({name,size,sha256})=>({name,size,sha256}))}});
  for(const job of jobs) {
    const {id,architectures:[arch]}=job.request,attempt=path.join(f.build,'attempts','windows-'+arch,id);
    write(path.join(attempt,'windows-job.json'),{request:job.request,host:vm.host,job:vm.buildRoot+'/'+id});
    write(path.join(attempt,'request.json'),{...job.request,environmentScript:vm.environmentScript});
    write(path.join(attempt,'windows/result.json'),job);
  }
  const status=(value,runCleanup,...args)=>main(['store-status',...args],{BUILD_RESULT:f.file},f.repo,
    {store:{api:{request:async()=>({status:value})},runCleanup}});
  return {...f,vm,store,status,jobs,assets};
}
test('only confirmed publication of this submission cleans both exact VM jobs once',async t=>{
  const f=storeFixture(t),calls=[];
  const run=(vm,jobs)=>calls.push({vm,jobs});
  for(const value of ['CommitStarted','Certification','Publishing'])await f.status(value,run);
  await f.status('Published',run,'--submission','12');
  assert.equal(calls.length,0);
  await f.status('Published',run);await f.status('Published',run);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].vm,f.vm);
  assert.deepEqual(calls[0].jobs.map(job=>[job.id,job.arch,job.packageHash]),
    f.jobs.map(job=>[job.request.id,job.completedArchitectures[0],job.artifacts[0].sha256]));
  for(const asset of f.assets)assert.equal(sha256File(asset.filePath),asset.sha256);
});
test('unreachable VM leaves publication intact and make clean retries without publishing',async t=>{
  const f=storeFixture(t),idle={inUse:()=>false,isAlive:()=>false,log:()=>{}};
  let calls=0;
  const result=await f.status('Published',()=>{calls++;throw Error('offline');});
  assert.equal(result.published,true);
  const plan=createPlan(f.repo,idle);
  assert.equal(calls,1,'preview must not access the VM');
  const record=applyPlan(plan,{...idle,runCleanup:()=>{calls++;}});
  assert.equal(calls,2);
  assert.deepEqual(record.windows[0].jobs,f.jobs.map(job=>job.request.id));
  assert.equal(applyPlan(createPlan(f.repo,idle),{...idle,runCleanup:()=>{calls++;}}),undefined);
  assert.equal(calls,2);
});
test('offline retry preserves the published Windows files while old Mac packages can be removed',async t=>{
  const f=storeFixture(t),idle={inUse:()=>false,isAlive:()=>false,log:()=>{}};
  const offline=()=>{throw Error('offline');};
  await f.status('Published',offline);
  const zip=path.join(f.store,'packages.zip');fs.writeFileSync(zip,'upload');
  const next=candidateFixture(f.repo,f.git,'1.2.4');
  const windows=next.receipt.results.pop();next.save();
  applyPlan(createPlan(f.repo,idle),{...idle,runCleanup:offline});
  assert.ok(!fs.existsSync(path.join(f.build,'mac/artifacts/Pudding-1.2.3-x64.dmg')));
  assert.ok(fs.existsSync(zip));
  assert.ok(createPlan(f.repo,idle).retention['stable/windows'].includes('1.2.3'));
  next.receipt.results.push(windows);next.save();
  const pending=applyPlan(createPlan(f.repo,idle),{...idle,runCleanup:offline});
  assert.equal(pending.windows[0].error,'offline');
  assert.ok(fs.existsSync(zip));
  for(const asset of f.assets)assert.equal(sha256File(asset.filePath),asset.sha256);
  const done=applyPlan(createPlan(f.repo,idle),{...idle,runCleanup:()=>{}});
  assert.equal(done.archived.length,1);
  assert.ok(fs.existsSync(path.join(done.archived[0].to,'store/windows-cleanup.json')));
  assert.ok(!fs.existsSync(path.join(done.archived[0].to,'store/packages.zip')));
});
test('preparing the next Store version catches missed publication and releases only the previous jobs',async t=>{
  const f=storeFixture(t),calls=[];
  await f.status('CommitStarted',()=>calls.push('too soon'));
  const next=candidateFixture(f.repo,f.git,'1.2.4');
  const notes=path.join(f.repo,'notes.json');fs.writeFileSync(notes,JSON.stringify({'en-us':'New version'}));
  const baseline={id:'11',status:'Published',listings:{'en-us':{baseListing:{releaseNotes:'Old'}}},
    pricing:{priceId:'Free'},applicationPackages:f.assets.map((asset,i)=>({fileStatus:'Uploaded',fileName:asset.name,
      version:'1.2.3.0',architecture:f.jobs[i].completedArchitectures[0]}))};
  let current={...baseline,id:'12',status:'PendingCommit'};
  const api={request:async(method,route,payload)=>{
    if(route.endsWith('/'+applicationId))return {id:applicationId,packageIdentityName:identityName,publisherName:publisher,lastPublishedApplicationSubmission:{id:'11'}};
    if(route.endsWith('/11'))return baseline;
    if(method==='PUT')current={...payload,id:'12',status:'PendingCommit',fileUploadUrl:'fixture'};
    return current;
  },upload:async(_,file)=>({size:fs.statSync(file).size,sha256:sha256File(file)})};
  const result=await main(['store-prepare','--notes',notes],{BUILD_RESULT:next.file},f.repo,
    {store:{api,runCleanup:(_,jobs)=>calls.push(...jobs.map(job=>job.id))}});
  assert.equal(result.prepared,true);
  assert.deepEqual(calls,f.jobs.map(job=>job.request.id));
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.store,'status.json'))).status,'Published');
});
test('a changed VM, package or job identity prevents remote cleanup',async t=>{
  for(const change of ['host','package','id','receipt'])await t.test(change,async t=>{
    const f=storeFixture(t);
    if(change==='host')fs.writeFileSync(path.join(f.repo,'dist/windows-vm.json'),JSON.stringify({...f.vm,host:'builder@other'}));
    if(change==='package')fs.appendFileSync(f.assets[0].filePath,'changed');
    if(change==='id'){f.receipt.results[1].result.jobs[0].request.id='../other';f.save();}
    if(change==='receipt')fs.writeFileSync(path.join(f.build,'attempts/windows-arm64',f.jobs[1].request.id,'windows/result.json'),'{}');
    let called=false;
    await f.status('Published',()=>{called=true;});
    assert.equal(called,false);
    assert.ok(!fs.existsSync(path.join(f.store,'windows-cleanup.json')));
  });
});
test('Windows candidate requires both accepted architectures with identical source provenance',t=>{
  const f=fixture(t);assert.equal(readWindowsCandidate(f.file,f.repo).assets.length,2);
  const original=structuredClone(f.receipt);
  for(const mutate of [r=>r.results[1].result.jobs[0].request.source.core='c'.repeat(40),r=>r.results[1].result.completedArchitectures.pop(),
    r=>r.results[1].result.artifacts[0].sha256='0'.repeat(64),r=>r.results[1].result.jobs[0].status='failed',r=>r.results[1].result.artifacts[0].path='../secret']) {
    f.receipt=structuredClone(original);mutate(f.receipt);fs.writeFileSync(f.file,JSON.stringify(f.receipt));assert.throws(()=>readWindowsCandidate(f.file,f.repo));
  }
});
test('prepare only builds local candidates and never uploads or publishes',async()=>{
  const events=[];
  const deps={
    build:async(args,options)=>{events.push(args);assert.equal(options,undefined);return {receiptFile:'fixture'};},
    request:()=>assert.fail('prepare must not access GitHub'),
    get archive(){assert.fail('private archives are retired');},
    createDraft:()=>assert.fail('prepare must not create public drafts'),finalize:()=>assert.fail('prepare must not publish'),
  };
  for(const args of [['--platform','mac'],['--platform','all'],['--plan']]) {
    assert.deepEqual(await main(['prepare',...args],{},undefined,deps),{receiptFile:'fixture'});
  }
  assert.deepEqual(events,[['--platform','mac'],['--platform','all'],['--plan']]);
  await assert.rejects(main(['prepare','--arch','x64'],{},undefined,{build:()=>assert.fail('partial Store candidate')}),/both Windows architectures/);
  assert.throws(()=>parse(['archive'],{BUILD_RESULT:'fixture'}),/usage/);
});
test('status validates local bytes without requiring GitHub access or another platform to pass',async t=>{
  const f=fixture(t);
  f.receipt.results[1]={platform:'windows',status:'failed',error:'fixture'};f.save();
  const deps={request:()=>assert.fail('status is local'),get archive(){assert.fail('private archives are retired');}};
  assert.equal((await main(['status'],{BUILD_RESULT:f.file},f.repo,deps)).platforms[0].status,'passed');
  fs.appendFileSync(path.join(f.build,'mac/artifacts',f.receipt.results[0].result.artifacts[0].path),'changed');
  await assert.rejects(main(['status'],{BUILD_RESULT:f.file},f.repo,deps),/size mismatch/);
});
test('explicit publish targets the public release and retains draft recovery and final verification',async t=>{
  const f=fixture(t),events=[];
  const deps={get archive(){assert.fail('private archives are retired');},request:async(method,route)=>{
    assert.equal(method,'GET');assert.equal(route,'/repos/teatak/pudding/releases?per_page=100');return [];
  },createDraft:async()=>events.push('draft'),finalize:async args=>events.push(args[0])};
  await main(['publish'],{BUILD_RESULT:f.file,GH_TOKEN:'fixture'},f.repo,deps);
  assert.deepEqual(events,['draft','publish']);
  events.length=0;deps.request=async()=>[{tag_name:'v1.2.3',draft:false}];
  await main(['publish'],{BUILD_RESULT:f.file,GH_TOKEN:'fixture'},f.repo,deps);
  assert.deepEqual(events,['publish']);
  assert.equal(inspect(f.file,f.repo).storeSubmission.includes('store-submit'),true);
  assert.throws(()=>parse(['publish'],{}),/BUILD_RESULT/);
  assert.throws(()=>parse(['unknown'],{}),/usage/);
});
test('invalid local Mac artifacts cannot reach public draft or publication',async t=>{
  const f=fixture(t);f.receipt.results[0].result.artifacts[0].sha256='0'.repeat(64);f.save();
  await assert.rejects(main(['publish'],{BUILD_RESULT:f.file,GH_TOKEN:'fixture'},f.repo,{
    request:()=>assert.fail('invalid candidate cannot access publication'),
    createDraft:()=>assert.fail('invalid candidate cannot create a draft'),finalize:()=>assert.fail('invalid candidate cannot publish'),
  }),/checksum mismatch/);
});

for (const command of ['draft','publish']) for (const damage of ['missing','changed']) {
  test(`Mac ${command} ignores unrelated ${damage} Windows artifacts`,async t=>{
    const f=fixture(t),events=[];
    const windowsFile=path.join(f.build,'windows/artifacts',f.receipt.results[1].result.artifacts[0].path);
    if(damage==='missing') fs.unlinkSync(windowsFile); else fs.appendFileSync(windowsFile,'changed');
    await main([command],{BUILD_RESULT:f.file,GH_TOKEN:'fixture'},f.repo,{
      request:async()=>[],createDraft:async()=>events.push('draft'),finalize:async args=>events.push(args[0]),
    });
    assert.deepEqual(events,['draft',command==='publish'?'publish':'status']);
    assert.throws(()=>inspect(f.file,f.repo),'the all-platform status check must still detect damaged Windows artifacts');
  });
}

test('Windows candidate validation does not depend on Mac artifacts',t=>{
  const f=fixture(t);
  fs.unlinkSync(path.join(f.build,'mac/artifacts',f.receipt.results[0].result.artifacts[0].path));
  assert.equal(readWindowsCandidate(f.file,f.repo).assets.length,2);
});
