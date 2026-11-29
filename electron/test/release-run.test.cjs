const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {expectedAssetNames,sha256File}=require('../../scripts/release-metadata.cjs');
const {readWindowsCandidate}=require('../../scripts/release-candidate.cjs');
const {main,parse,inspect}=require('../../scripts/release-run.cjs');
function fixture(t) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-release-run-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const repo=path.join(directory,'repo'),build=path.join(directory,'build');fs.mkdirSync(repo);
  const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  git('init');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');git('config','commit.gpgsign','false');
  const version='1.2.3',core='b'.repeat(40);
  for(const [name,value] of Object.entries({'package.json':{version},'package-lock.json':{version,packages:{'':{version}}},'core.lock.json':{commit:core}})) fs.writeFileSync(path.join(repo,name),JSON.stringify(value));
  git('add','.');git('commit','-m','fixture');
  const source={desktop:git('rev-parse','HEAD'),core,version,channel:'stable'};
  const request={id:source.desktop.slice(0,8)+'-123456abcdef',source,architectures:['x64','arm64']};
  function asset(platform,relative) {
    const file=path.join(build,platform,'artifacts',relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'fixture bytes '+relative);
    return {path:relative,size:fs.statSync(file).size,sha256:sha256File(file)};
  }
  const mac={formatVersion:1,request,status:'passed',artifacts:expectedAssetNames('v1.2.3','stable').map(name=>asset('mac',name))};
  const jobs=['x64','arm64'].map(arch=>({formatVersion:1,request:{id:request.id+'-'+arch,source,architectures:[arch]},status:'passed',completedArchitectures:[arch],artifacts:[asset('windows',`${arch}/Pudding-1.2.3-windows-${arch}.appx`)]}));
  const windows={formatVersion:1,request,status:'passed',completedArchitectures:['x64','arm64'],artifacts:jobs.flatMap(job=>job.artifacts),jobs};
  const receipt={formatVersion:1,request,results:[{platform:'mac',status:'passed',result:mac},{platform:'windows',status:'passed',result:windows}]};
  const file=path.join(build,'build-result.json'),save=()=>fs.writeFileSync(file,JSON.stringify(receipt));save();
  return {repo,build,file,receipt,save};
}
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
