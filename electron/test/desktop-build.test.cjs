const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const test = require('node:test');
const {options,readConfig,sourceIdentity,artifactNames,verifyReceipt,buildEnvironment,collectMacArtifacts} = require('../../scripts/desktop-build.cjs');
const {windowsPath,sshArgs,quotePS,psCommand} = require('../../scripts/windows-vm.cjs');
const {sha256File} = require('../../scripts/release-metadata.cjs');
const {releaseToolchain} = require('../../scripts/release-toolchain.cjs');
function temporary(t) { const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-build-test-')); t.after(()=>fs.rmSync(dir,{recursive:true,force:true})); return dir; }
const source = {desktop:'a'.repeat(40),core:'b'.repeat(40),version:'1.2.3',channel:'stable'};
const request = {id:'aaaaaaaa-012345abcdef',source,architectures:['x64','arm64']};
test('release toolchain preserves Node 24 or selects an installed Homebrew Node 24',()=>{
  const executable='/tools/current/bin/node',homebrew='/opt/homebrew/opt/node@24/bin/node';
  const env={PATH:'/usr/bin:/bin'};
  assert.deepEqual(releaseToolchain({env,platform:'darwin',executable,versionOf:()=> '24.11.0'}),
    {node:executable,PATH:['/tools/current/bin',env.PATH].join(path.delimiter)});
  const selected=releaseToolchain({env,platform:'darwin',executable,versionOf:file=>file===homebrew?'24.11.0':'20.11.0'});
  assert.equal(selected.node,homebrew);
  assert.equal(selected.PATH,[path.dirname(homebrew),env.PATH].join(path.delimiter));
  assert.equal(env.PATH,'/usr/bin:/bin','runtime selection must not mutate the caller environment');
});
test('explicit release Node must be usable version 24, without a silent fallback',()=>{
  const selected=path.resolve('/custom/node-24/bin/node'),env={PUDDING_RELEASE_NODE:selected,PATH:'/usr/bin'};
  assert.equal(releaseToolchain({env,versionOf:()=> '24.11.0'}).node,selected);
  const probes=[];
  assert.throws(()=>releaseToolchain({env,versionOf:file=>{probes.push(file);return '20.11.0';}}),/Node.js 24/);
  assert.deepEqual(probes,[selected]);
  assert.throws(()=>releaseToolchain({env:{},versionOf:()=> ''}),/PUDDING_RELEASE_NODE/);
});
test('release Make targets pass the selected Node to prerequisites and child commands', {skip: process.platform !== 'darwin'}, t=>{
  const directory=temporary(t),makefile=path.join(directory,'Makefile');
  const root=path.resolve(__dirname,'../..');
  fs.writeFileSync(makefile,`include ${path.join(root,'Makefile')}\n`+
    'desktop-build-mac: toolchain-fixture\n\t@node -p "process.versions.node"\n'+
    'toolchain-fixture:\n\t@node -p "process.versions.node"\n');
  const output=execFileSync('make',['--no-print-directory','-f',makefile,'desktop-build-mac'],{
    cwd:root,env:{...process.env,PUDDING_RELEASE_NODE:process.execPath},encoding:'utf8',stdio:['ignore','pipe','pipe'],
  }).trim().split(/\r?\n/);
  assert.deepEqual(output,[process.versions.node,process.versions.node]);
  assert.equal(output[0].split('.')[0],'24');
});
test('defaults build both platforms and Store architectures, never publish',()=>{
  assert.equal(options([]).platform,'all');
  assert.equal(options([]).arch,'all');
  assert.equal(options(['--platform','windows','--arch','arm64','--plan']).plan,true);
  for(const args of [['--publish'],['--platform','linux'],['--arch','ia32'],['--windows-format','zip'],['--platform','mac','--arch','arm64'],['--platform','all','--platform','windows'],['--config'],['--plan','--plan']]) assert.throws(()=>options(args));
});
test('VM paths and host must not smuggle shell commands or broad roots',t=>{
  for(const item of ['C:/','C:/dev','C:/dev/../Windows','C:/dev/foo;bar','C:/dev/foo"','C:\\dev\\foo','C:/dev/foo.','C:/dev/foo ']) assert.throws(()=>windowsPath(item));
  assert.equal(windowsPath('C:/dev/build jobs'),'C:/dev/build jobs');
  const dir=temporary(t), key=path.join(dir,'key'), known=path.join(dir,'known');
  fs.writeFileSync(key,'not a real key');fs.writeFileSync(known,'not a real known_hosts');
  const file=path.join(dir,'config.json');
  const config={host:'user@192.168.2.130',identityFile:key,knownHostsFile:known,powershell:'C:/tools/pwsh/pwsh.exe',environmentScript:'C:/dev/env.ps1',buildRoot:'C:/dev/builds'};
  fs.writeFileSync(file,JSON.stringify(config));assert.deepEqual(readConfig(file),config);
  assert.ok(sshArgs(config).includes('StrictHostKeyChecking=yes'));
  assert.ok(sshArgs(config).includes('BatchMode=yes'));
  for(const extra of [{host:'user@host & evil'},{password:'secret'},{knownHostsFile:'/missing/known-hosts'}]) {
    fs.writeFileSync(file,JSON.stringify({...config,...extra}));assert.throws(()=>readConfig(file));
  }
});
test('PowerShell transport uses encoded script and quotes literals',()=>{
  assert.equal(quotePS("x'y"),"'x''y'");
  const command=psCommand({powershell:'C:/tools/pwsh.exe'},"Write-Output '中文 & ok'");
  assert.ok(!command.includes('中文'));
  assert.match(Buffer.from(command.split(' ').at(-1),'base64').toString('utf16le'),/中文 & ok/);
  assert.throws(()=>psCommand({powershell:'C:/tools/pwsh.exe'},'x'.repeat(4000)),/command limit/);
});
test('candidate identity rejects uncommitted files and pins desktop/core',t=>{
  const dir=temporary(t);
  const git=(...args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  git('init');git('config','user.name','Build Test');git('config','user.email','build@example.invalid');
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({version:'1.2.3'}));
  fs.writeFileSync(path.join(dir,'package-lock.json'),JSON.stringify({version:'1.2.3',packages:{'':{version:'1.2.3'}}}));
  fs.writeFileSync(path.join(dir,'core.lock.json'),JSON.stringify({repository:'https://github.com/teatak/pudding-core.git',commit:source.core}));
  git('add','.');git('commit','-m','fixture');
  assert.deepEqual(sourceIdentity(dir),{...source,desktop:git('rev-parse','HEAD')});
  fs.writeFileSync(path.join(dir,'local.txt'),'uncommitted');assert.throws(()=>sourceIdentity(dir),/commit changes/);
});
test('Windows artifact lists contain only the matching Store AppX',()=>{
  assert.deepEqual(artifactNames(request,'arm64'),['Pudding-1.2.3-windows-arm64.appx']);
  assert.deepEqual(artifactNames(request,'x64'),['Pudding-1.2.3-windows-x64.appx']);
  assert.throws(()=>options(['--windows-format','nsis']), /usage/);
});
test('retrieval verifies complete source identity, exact asset set, size and SHA-256',t=>{
  const dir=temporary(t);
  const receipt={formatVersion:1,request,status:'passed',completedArchitectures:request.architectures,artifacts:[]};
  for(const arch of request.architectures) {
    fs.mkdirSync(path.join(dir,'artifacts',arch),{recursive:true});
    const relative=`${arch}/${artifactNames(request,arch)[0]}`, file=path.join(dir,'artifacts',relative);
    fs.writeFileSync(file,arch);receipt.artifacts.push({path:relative,size:fs.statSync(file).size,sha256:sha256File(file)});
  }
  assert.equal(verifyReceipt(dir,request,receipt),receipt);
  for(const mutate of [r=>r.request.source.desktop='c'.repeat(40),r=>r.artifacts.pop(),r=>r.artifacts.push(r.artifacts[0]),r=>r.artifacts[0].path='../secret',r=>r.artifacts[0].size++,r=>r.artifacts[0].sha256='0'.repeat(64),r=>r.completedArchitectures.pop(),r=>r.status='uploaded']) {
    const copy=structuredClone(receipt);mutate(copy);assert.throws(()=>verifyReceipt(dir,request,copy));
  }
  const partial={...receipt,status:'failed',completedArchitectures:[],artifacts:[]};
  assert.equal(verifyReceipt(dir,request,partial).status,'failed');
  fs.writeFileSync(path.join(dir,'artifacts',receipt.artifacts[0].path),'tampered');
  assert.throws(()=>verifyReceipt(dir,request,receipt));
});
test('build environment discards real data/profile/version overrides',()=>{
  const env=buildEnvironment({PATH:'path',PUDDING_HOME:'real-data',PUDDING_CORE_DIR:'dirty-sibling',PUDDING_DAEMON_ADDR:'127.0.0.1:9669',PUDDING_APP_VERSION:'9.9.9',PUDDING_MAC_IDENTITY:'identity',PUDDING_MAC_TEAM_ID:'ABCDEFGHIJ',PUDDING_MAC_WEBAUTHN_PROFILE:'/profiles/release.provisionprofile',PUDDING_DEV_WEBAUTHN_PROFILE:'/profiles/dev.provisionprofile',APPLE_KEYCHAIN_PROFILE:'notary',ELECTRON_RUN_AS_NODE:'1'},source);
  assert.deepEqual(env,{PATH:'path',PUDDING_MAC_IDENTITY:'identity',PUDDING_MAC_TEAM_ID:'ABCDEFGHIJ',PUDDING_MAC_WEBAUTHN_PROFILE:'/profiles/release.provisionprofile',APPLE_KEYCHAIN_PROFILE:'notary',PUDDING_RELEASE_CHANNEL:'stable'});
});
test('Mac collection uses the release manifest and excludes Builder diagnostics and Windows feeds',t=>{
  const dir=temporary(t);
  for (const candidate of [source,{...source,version:'1.2.4-beta.1',channel:'preview'}]) {
    const input=path.join(dir,candidate.channel);fs.mkdirSync(input);
    const all=require('../../scripts/release-metadata.cjs').expectedAssetNames(`v${candidate.version}`,candidate.channel);
    for (const name of [...all,'builder-debug.yml','builder-effective-config.yaml','Pudding-0.0.1-arm64.zip']) fs.writeFileSync(path.join(input,name),name);
    const output=path.join(dir,candidate.channel+'-artifacts');
    const assets=collectMacArtifacts(input,output,candidate);
    assert.equal(assets.length,9);
    assert.equal(assets.at(-1).path,candidate.channel==='stable'?'latest-mac.yml':'beta-mac.yml');
    assert.deepEqual(fs.readdirSync(output).sort(),assets.map(asset=>asset.path).sort());
    for (const asset of assets) {
      assert.equal(asset.sha256,sha256File(path.join(input,asset.path)));
      assert.equal(asset.size,Buffer.byteLength(asset.path));
    }
    fs.unlinkSync(path.join(input,assets[0].path));
    const incomplete=path.join(dir,candidate.channel+'-incomplete');
    assert.throws(()=>collectMacArtifacts(input,incomplete,candidate));
    assert.equal(fs.existsSync(incomplete),false);
  }
});
test('Windows worker never installs a package or registers the real OAuth protocol',()=>{
  const script=fs.readFileSync(path.join(__dirname,'../../scripts/windows-build-job.ps1'),'utf8')+fs.readFileSync(path.join(__dirname,'../../scripts/windows-build-worker.cjs'),'utf8');
  assert.doesNotMatch(script,/Add-AppxPackage|Remove-AppxPackage|--register-protocol|Stop-Process|taskkill|git reset|git clean/i);
  assert.match(script,/scripts\/windows-packaged-smoke\.cjs/);
  assert.match(script,/Get-FileHash -Algorithm SHA256/);
  assert.match(script,/core\.lock\.json/);
  assert.match(script,/--unsigned/);
});
