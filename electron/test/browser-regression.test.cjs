const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {parse,run,execute,scenarios}=require('../../scripts/browser-regression.cjs');
function temporary(t) {const directory=fs.mkdtempSync(path.join(os.tmpdir(),'browser-regression-test-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return directory;}
function fixtureRoot(t) {
  const root=temporary(t),modulePath=path.join(root,'web/node_modules/electron');
  fs.mkdirSync(modulePath,{recursive:true});fs.writeFileSync(path.join(modulePath,'package.json'),JSON.stringify({version:'fixture'}));return root;
}
test('full suite includes authentication reset, real mTLS and lifecycle stability; unknown scenarios never fall through to a passing default',()=>{
  assert.deepEqual(parse([]).selected,scenarios);assert.ok(scenarios.includes('browser-auth-reset'));assert.ok(scenarios.includes('browser-client-certificate'));
  assert.deepEqual(parse(['--scenario','browser-frames']).selected,['browser-frames']);
  assert.ok(scenarios.includes('browser-lifecycle'));
  assert.ok(scenarios.includes('browser-screenshot'));
  assert.deepEqual(parse(['--scenario','browser-lifecycle','--cycles','200','--duration-ms','300000']),{selected:['browser-lifecycle'],output:null,cycles:200,durationMS:300000});
  for(const args of [['--cycles','19'],['--scenario','browser-lifecycle','--cycles','NaN'],['--duration-ms','300000'],['--scenario','browser-lifecycle','--duration-ms','-1']]) assert.throws(()=>parse(args));
  for(const args of [['--scenario','typo'],['--output'],['--skip-mtls','yes']]) assert.throws(()=>parse(args));
});
test('extended lifecycle run forwards bounded duration, cycle count and persistent metrics location',async t=>{
  const root=fixtureRoot(t),output=temporary(t),lockPath=path.join(root,'suite.lock');
  const report=await run({selected:['browser-lifecycle'],output,cycles:200,durationMS:300000},{root,lockPath,platform:'darwin',executeScenario:async(_file,_args,{env,timeoutMS})=>{
    assert.equal(env.PUDDING_BROWSER_SOAK_CYCLES,'200');assert.equal(env.PUDDING_BROWSER_SOAK_DURATION_MS,'300000');
    assert.equal(env.PUDDING_BROWSER_SOAK_REPORT,path.join(output,'browser-lifecycle.metrics.json'));assert.ok(timeoutMS>=360000);
    return {status:'passed',exitCode:0,durationMS:1};
  }});
  assert.equal(report.status,'passed');
});
test('regression executes in sequence, writes evidence and stops on failure',async t=>{
  const output=temporary(t),root=fixtureRoot(t),started=[],signal=new AbortController().signal;let active=false;
  const lockPath=path.join(root,'suite.lock');
  const report=await run({output,selected:scenarios.slice(0,3)},{root,lockPath,platform:'darwin',majorOS:15,signal,executeScenario:async(file,args,options)=>{
    assert.equal(active,false);active=true;assert.equal(path.basename(file),'Electron');assert.ok(args[0].endsWith('browser-dev-smoke.cjs'));
    await assert.rejects(run({output:temporary(t),selected:['browser-main']},{root:fixtureRoot(t),lockPath,platform:'darwin',executeScenario:()=>assert.fail('another checkout must not start while the desktop is locked')}),{code:'EEXIST'});
    started.push(options.env.PUDDING_SMOKE_SCENARIO);assert.ok(fs.existsSync(options.env.PUDDING_BROWSER_SMOKE_TEMP_ROOT));
    await new Promise(resolve=>setImmediate(resolve));fs.writeFileSync(options.log,'fixture evidence');active=false;
    return {status:started.length===2?'failed':'passed',exitCode:started.length===2?1:0,durationMS:1};
  }});
  assert.equal(report.status,'failed');assert.deepEqual(started,['','browser-targeting']);assert.equal(report.results.length,2);
  assert.equal(JSON.parse(fs.readFileSync(path.join(output,'result.json'))).status,'failed');
  for(const result of report.results) assert.equal(fs.readFileSync(result.log,'utf8'),'fixture evidence');
  // Failure releases the lock; a subsequent invocation can run normally.
  const retry=await run({output,selected:['browser-main']},{root,lockPath,platform:'darwin',executeScenario:async()=>({status:'passed',exitCode:0,durationMS:1})});assert.equal(retry.status,'passed');
});
test('cancelled and exceptional runs preserve failure evidence, stop later cases and remove temporary profiles',async t=>{
  const output=temporary(t),root=fixtureRoot(t),lockPath=path.join(root,'suite.lock'),controller=new AbortController();let temporaryProfile;
  const report=await run({output,selected:scenarios.slice(0,2)},{root,lockPath,platform:'darwin',signal:controller.signal,executeScenario:async(_file,_args,{env})=>{
    temporaryProfile=env.PUDDING_BROWSER_SMOKE_TEMP_ROOT;controller.abort();return {status:'failed',error:'cancelled',exitCode:null,durationMS:1};
  }});
  assert.equal(report.status,'cancelled');assert.equal(report.results.length,1);assert.equal(fs.existsSync(temporaryProfile),false);
  await assert.rejects(run({output,selected:['browser-main']},{root,lockPath,platform:'darwin',executeScenario:async(_file,_args,{env})=>{
    temporaryProfile=env.PUDDING_BROWSER_SMOKE_TEMP_ROOT;throw new Error('launch failed');
  }}),/launch failed/);
  assert.equal(fs.existsSync(temporaryProfile),false);
  const saved=JSON.parse(fs.readFileSync(path.join(output,'result.json')));assert.equal(saved.status,'failed');assert.equal(saved.error,'launch failed');
});
test('unsupported mTLS environments fail explicitly instead of skipping certificate verification',async t=>{
  await assert.rejects(run({output:temporary(t),selected:scenarios},{platform:'darwin',majorOS:14}),/macOS 15/);
});
test('native process failure, listener warnings and timeout remain failures with log output',{skip:process.platform==='win32'?'The macOS native runner uses POSIX process groups; Windows has separate browser acceptance':false},async t=>{
  const root=temporary(t),options={cwd:root,env:process.env,signal:new AbortController().signal,log:path.join(root,'case.log')};
  const failure=await execute(process.execPath,['-e','console.log("fixture failure");process.exit(7)'],options);
  assert.equal(failure.status,'failed');assert.equal(failure.exitCode,7);assert.match(fs.readFileSync(options.log,'utf8'),/fixture failure/);
  const warning=await execute(process.execPath,['-e','process.emitWarning("fixture listener leak",{type:"MaxListenersExceededWarning"})'],options);
  assert.equal(warning.exitCode,0);assert.equal(warning.status,'failed');assert.match(warning.error,/MaxListenersExceededWarning/);
  assert.match(fs.readFileSync(options.log,'utf8'),/fixture listener leak/);
  const clean=await execute(process.execPath,['-e','console.log("fixture completed")'],options);
  assert.equal(clean.status,'passed');assert.equal(clean.exitCode,0);
  const timeout=await execute(process.execPath,['-e','setInterval(()=>{},1000)'],{...options,timeoutMS:50});
  assert.equal(timeout.status,'failed');assert.equal(timeout.error,'timeout');
  const controller=new AbortController();controller.abort();
  const cancelled=await execute(process.execPath,['-e','setInterval(()=>{},1000)'],{...options,signal:controller.signal});
  assert.equal(cancelled.status,'failed');assert.equal(cancelled.error,'cancelled');
});
