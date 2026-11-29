const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {stages}=require('../../scripts/build-stages.cjs');
const session=require('../../scripts/build-session.cjs');
const {verifyResults,requiredTests}=require('../../scripts/release-upgrade-check.cjs');
function temp(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-stages-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
test('x64 failure reuses dependencies/tests and signed ARM64; verification failure does not resign',async t=>{
  const dir=temp(t),file=path.join(dir,'stages.json'),events=[];let fail='signed-x64';
  async function build(){
    const step=stages(file,{source:'fixture',toolchain:'fixture'});
    for(const [name,deps] of [['dependencies',[]],['tests',['dependencies']],['signed-arm64',['tests']],['signed-x64',['tests']],['verify',['signed-arm64','signed-x64']]]) {
      await step(name,deps,()=>{events.push(name);if(fail===name)throw Error('injected');fs.writeFileSync(path.join(dir,name),name);},[path.join(dir,name)]);
    }
  }
  await assert.rejects(build(),/injected/);
  events.length=0;fail='verify';await assert.rejects(build(),/injected/);
  assert.deepEqual(events,['signed-x64','verify']);
  events.length=0;fail='';await build();assert.deepEqual(events,['verify']);
  events.length=0;await build();assert.deepEqual(events,[]);
  fs.writeFileSync(path.join(dir,'signed-x64'),'damaged');await build();
  assert.deepEqual(events,['signed-x64','verify']);
});
test('interrupted stages are rerun and source/toolchain changes are rejected',async t=>{
  const dir=temp(t),file=path.join(dir,'stages.json');
  fs.writeFileSync(file,JSON.stringify({formatVersion:1,identity:{source:'a'},steps:{test:{status:'running',generation:1,inputs:[]}}}));
  let runs=0;await stages(file,{source:'a'})('test',[],()=>runs++);assert.equal(runs,1);
  assert.throws(()=>stages(file,{source:'b'}),/changed/);
});
test('upgrade failure prevents every platform and archival; successful retry starts platforms',async()=>{
  const source={desktop:'a'.repeat(40),core:'b'.repeat(40),version:'1.2.3',channel:'stable'};
  const state=session.createState({id:'aaaaaaaa-012345abcdef',source,architectures:['x64','arm64']},'all',{}),events=[];
  const options={upgradeCheck:async()=>{events.push('upgrade');throw Error('backup lost');},runUnit:async name=>{events.push(name);return {artifacts:[]};},verifyUnit:()=>{},saveState:()=>{},onPlatformReady:async p=>events.push(`archive-${p}`)};
  await assert.rejects(session.coordinate(state,options),/backup lost/);assert.deepEqual(events,['upgrade']);
  assert.equal(state.upgradeCheck.status,'failed');
  options.upgradeCheck=async()=>{events.push('upgrade');return {status:'passed'};};
  await session.coordinate(state,options);assert.equal(events[1],'upgrade');assert.equal(events[2],'mac');
});
test('upgrade log must prove backup/retry coverage actually ran, not merely exit zero',t=>{
  const file=path.join(temp(t),'tests.jsonl');
  const events=requiredTests.map(Test=>({Action:'pass',Test})).concat({Action:'pass'});
  fs.writeFileSync(file,events.map(JSON.stringify).join('\n'));assert.equal(verifyResults(file),requiredTests.length);
  fs.writeFileSync(file,events.slice(1).map(JSON.stringify).join('\n'));assert.throws(()=>verifyResults(file),/missing upgrade coverage/);
  fs.writeFileSync(file,events.concat({Action:'fail',Test:'other'}).map(JSON.stringify).join('\n'));assert.throws(()=>verifyResults(file),/failed/);
});
test('Mac architecture feeds merge exact assets and reject stale or damaged archives',t=>{
  const crypto=require('node:crypto'),yaml=require('js-yaml');
  const {mergeMacParts}=require('../../scripts/mac-release-parts.cjs');
  for(const [version,channel,feedName] of [['1.2.3','stable','latest-mac.yml'],['1.2.4-beta.1','preview','beta-mac.yml']]) {
    const dir=temp(t),parts=path.join(dir,'parts'),output=path.join(dir,'release');
    for(const arch of ['arm64','x64']) {
      const part=path.join(parts,arch);fs.mkdirSync(path.join(part,arch==='arm64'?'mac-arm64':'mac','Pudding.app'),{recursive:true});
      const files=['zip','dmg'].map(ext=>{
        const url=`Pudding-${version}-${arch}.${ext}`,bytes=Buffer.from(url);
        fs.writeFileSync(path.join(part,url),bytes);fs.writeFileSync(path.join(part,url+'.blockmap'),'map');
        return {url,size:bytes.length,sha512:crypto.createHash('sha512').update(bytes).digest('base64')};
      });
      fs.writeFileSync(path.join(part,feedName),yaml.dump({version,files,path:files[0].url,sha512:files[0].sha512,releaseDate:'2026-10-24T00:00:00Z'}));
    }
    const copyApp=(from,to)=>fs.cpSync(from,to,{recursive:true});
    mergeMacParts(parts,output,{version,channel},{copyApp});
    const feed=yaml.load(fs.readFileSync(path.join(output,feedName),'utf8'));
    assert.equal(feed.files.length,4);assert.equal(feed.path,`Pudding-${version}-x64.zip`);
    fs.writeFileSync(path.join(parts,'x64',`Pudding-${version}-x64.zip`),'damaged');
    assert.throws(()=>mergeMacParts(parts,output,{version,channel},{copyApp}));
    assert.equal(yaml.load(fs.readFileSync(path.join(output,feedName),'utf8')).files.length,4);
  }
});
