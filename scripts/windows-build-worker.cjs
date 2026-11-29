// Runs inside one immutable VM checkout after the architecture toolchain is selected.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync,execFileSync}=require('node:child_process');
const {stages}=require('./build-stages.cjs');
const {sha256File}=require('./release-metadata.cjs');
const {packageWindows}=require('./windows-package.cjs');
const {windowsBuildTarget}=require('./windows-build-target.cjs');
const root=path.resolve(__dirname,'..');
async function main(job,arch) {
  const request=JSON.parse(fs.readFileSync(path.join(job,'request.json'))),out=path.join(job,'output');
  const target=windowsBuildTarget(arch);
  const capture=(cmd,args)=>execFileSync(cmd,args,{cwd:root,encoding:'utf8'}).trim();
  assert.equal(capture('git',['rev-parse','HEAD']),request.source.desktop);
  assert.equal(capture('git',['-C','.core/source','rev-parse','HEAD']),request.source.core);
  assert.equal(capture('git',['status','--porcelain']),'','private Desktop checkout changed');
  assert.equal(capture('git',['-C','.core/source','status','--porcelain']),'','private Core checkout changed');
  assert.equal(require('../core.lock.json').commit,request.source.core);
  assert.equal(require('../package.json').version,request.source.version);
  const identity={source:request.source,arch,hostArch:process.arch,node:process.version,environmentScript:sha256File(request.environmentScript),
    testCompiler:execFileSync(target.testEnv.CC||'gcc',['--version'],{cwd:root,env:target.testEnv,encoding:'utf8'}).trim(),
    npm:capture(process.execPath,[path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js'),'--version']),go:capture('go',['version']),
    goenv:capture('go',['env','GOOS','GOARCH','CGO_ENABLED','CC','CXX']),compiler:capture(capture('go',['env','CC']),['--version'])};
  const logs=path.join(out,'logs',arch);fs.mkdirSync(logs,{recursive:true});
  const step=stages(path.join(out,`stages-${arch}.json`),identity,{onStage:(name,reused)=>{
    const label=`${arch} ${name}${reused?' (reused)':''}`;fs.writeFileSync(path.join(out,'stage.txt'),label);console.log(label);
  }});
  const command=(name,deps,cmd,args,outputs=[])=>step(name,deps,generation=>{
    const fd=fs.openSync(path.join(logs,`${name}-${generation}.log`),'w');
    try {
      const result=spawnSync(cmd,args,{cwd:root,env:target.testEnv,stdio:['ignore',fd,fd],shell:cmd.endsWith('.cmd')});
      if(result.error)throw result.error;
      assert.equal(result.status,0,`${name} failed; see ${name}-${generation}.log`);
    } finally {fs.closeSync(fd);}
  },outputs.map(p=>path.join(root,p)));
  await command('dependencies',[],'npm.cmd',['ci','--no-audit','--no-fund'],['node_modules/.package-lock.json','node_modules/electron-builder/package.json']);
  await command('web-dependencies',[],'npm.cmd',['--prefix','web','ci','--no-audit','--no-fund'],['web/node_modules/.package-lock.json','web/node_modules/electron/dist/electron.exe']);
  await command('contracts',[],'node.exe',['scripts/core-dependency.cjs','prepare','--release'],['web/contracts']);
  await command('electron-test-prerequisites',['dependencies','web-dependencies','contracts'],'npm.cmd',['run','pretest:electron']);
  await command('electron-tests',['electron-test-prerequisites'],'node.exe',['--test','--test-reporter=tap','--test-concurrency=1','--test-timeout=180000','electron/test/*.test.cjs']);
  await command('web-tests',['web-dependencies','contracts'],'npm.cmd',['--prefix','web','test']);
  await command('types',['web-dependencies','contracts'],'node.exe',['web/node_modules/typescript/bin/tsc','-b','web/tsconfig.json']);
  await packageWindows(['--unsigned',`--${arch}`,'--release','--store'],process.env,{step:(name,deps,action,outputs)=>
    step(`package-${name}`,['electron-tests','web-tests','types',...deps.map(dep=>`package-${dep}`)],action,outputs)});
  const appDir=arch==='x64'?'dist/windows/win-unpacked':'dist/windows/win-arm64-unpacked';
  if(!target.crossCompile) await command('packaged-smoke',['package-verification'],'node.exe',['scripts/windows-packaged-smoke.cjs',appDir]);
  else console.log('ARM64 runtime probes and GUI smoke not run: x64 host cannot execute ARM64 binaries');
  fs.writeFileSync(path.join(out,`validation-${arch}.json`),JSON.stringify({hostArch:target.hostArch,targetArch:arch,
    mode:target.crossCompile?'cross-compiled':'native',unitTests:'passed-on-host',packageChecks:'passed',
    runtimeProbes:target.crossCompile?'not-run':'passed',packagedSmoke:target.crossCompile?'not-run':'passed'},null,2));
  assert.equal(capture('git',['status','--porcelain']),'','build modified Desktop sources');
  assert.equal(capture('git',['-C','.core/source','status','--porcelain']),'','build modified Core sources');
}
if(require.main===module)main(...process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={main};
