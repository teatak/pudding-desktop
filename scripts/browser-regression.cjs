const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');

// Source Electron, local fixtures, one fresh profile per scenario. Keep native
// processes serial: focus, media and authentication dialogs share a desktop.
const scenarios=['browser-main','browser-targeting','browser-background','browser-rows','browser-favicon',
  'browser-frames','browser-dialogs','browser-webauthn','browser-files','browser-permissions',
  'browser-recovery','browser-site-data','browser-site-info','browser-network-auth','browser-auth-reset','browser-client-certificate','browser-lifecycle','browser-screenshot'];
function parse(args) {
  const options={selected:[...scenarios],output:null};
  for(let i=0;i<args.length;i++) {
    const flag=args[i],value=args[++i];assert.ok(value,`Missing value for ${flag}`);
    if(flag==='--scenario') {assert.ok(scenarios.includes(value),`Unknown browser scenario: ${value}`);options.selected=[value];}
    else if(flag==='--output') options.output=path.resolve(value);
    else if(flag==='--cycles') {options.cycles=Number(value);assert.ok(Number.isInteger(options.cycles) && options.cycles>=20 && options.cycles<=1000,'cycles must be 20..1000');}
    else if(flag==='--duration-ms') {options.durationMS=Number(value);assert.ok(Number.isInteger(options.durationMS) && options.durationMS>=0 && options.durationMS<=3600000,'duration-ms must be 0..3600000');}
    else throw new Error(`Unknown option: ${flag}`);
  }
  if(options.cycles!==undefined || options.durationMS!==undefined) assert.deepEqual(options.selected,['browser-lifecycle'],'soak limits require --scenario browser-lifecycle');
  return options;
}
function execute(file,args,{cwd,env,log,signal,timeoutMS=150000}) {
  return new Promise(resolve=>{
    const stream=fs.openSync(log,'w'),started=Date.now();
    const child=spawn(file,args,{cwd,env,stdio:['ignore',stream,stream],detached:true});
    fs.closeSync(stream);let reason=null,killTimer;
    const stop=why=>{
      if(reason) return;reason=why;
      if(child.pid) {
        try {process.kill(-child.pid,'SIGTERM');} catch(error) {if(error.code!=='ESRCH') throw error;}
        killTimer=setTimeout(()=>{try {process.kill(-child.pid,'SIGKILL');} catch(error) {if(error.code!=='ESRCH') throw error;}},3000);
      }
    };
    const abort=()=>stop('cancelled');signal.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(()=>stop('timeout'),timeoutMS);
    if(signal.aborted) abort();
    child.once('error',error=>{reason=error.message;});
    child.once('close',(code,termination)=>{
      clearTimeout(timer);clearTimeout(killTimer);signal.removeEventListener('abort',abort);
      // Workspace and nested native fixtures may exit successfully after a
      // Node warning. Enforce the listener-leak contract for every scenario.
      if(!reason && fs.readFileSync(log,'utf8').includes('MaxListenersExceededWarning:')) reason='MaxListenersExceededWarning in native process log';
      resolve({status:code===0 && !reason?'passed':'failed',exitCode:code,signal:termination,durationMS:Date.now()-started,...(reason?{error:reason}:{})});
    });
  });
}
async function run(options,{root=path.resolve(__dirname,'..'),executeScenario=execute,platform=process.platform,majorOS,
  signal=new AbortController().signal,env=process.env,lockPath=path.join(os.tmpdir(),'pudding-browser-regression.lock')}={}) {
  assert.equal(platform,'darwin','The native browser regression suite currently requires a macOS desktop');
  if(options.selected.includes('browser-client-certificate')) {
    const major=majorOS ?? Number(execFileSync('/usr/bin/sw_vers',['-productVersion'],{encoding:'utf8'}).split('.')[0]);
    assert.ok(major>=15,'Full browser regression requires macOS 15+ for memory-only mTLS identities; no keychain fallback is allowed');
  }
  const output=options.output || fs.mkdtempSync(path.join(os.tmpdir(),'pudding-browser-regression-'));
  fs.mkdirSync(output,{recursive:true});
  const electron=path.join(root,'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
  const report={formatVersion:1,status:'running',startedAt:new Date().toISOString(),platform:process.platform,architecture:process.arch,
    electronVersion:require(path.join(root,'web/node_modules/electron/package.json')).version,
    scope:'source Electron and production browser UI/IPC; temporary profiles and local services; not packaged-app or hardware-keychain acceptance',
    selected:options.selected,results:[]};
  const save=()=>fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2)+'\n');
  // Different checkouts still share the same desktop and native dialogs.
  const fd=fs.openSync(lockPath,'wx');fs.closeSync(fd);
  let temporary;
  try {
    fs.writeFileSync(lockPath,String(process.pid));
    temporary=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-browser-suite-'));
    save();console.log('Browser regression reports: '+output);
    for(const name of options.selected) {
      if(signal.aborted) {report.status='cancelled';break;}
      const mtls=name==='browser-client-certificate',log=path.join(output,name+'.log');
      const timeoutMS=name==='browser-lifecycle'?Math.max(120000,(options.durationMS || 0)+60000,(options.cycles || 20)*2000):120000;
      const childEnv={...env,PUDDING_BROWSER_SMOKE_TEMP_ROOT:temporary,PUDDING_SMOKE_SCENARIO:name==='browser-main'?'':name,PUDDING_SMOKE_TIMEOUT_MS:String(timeoutMS),
        PUDDING_BROWSER_SOAK_CYCLES:String(options.cycles || 20),PUDDING_BROWSER_SOAK_DURATION_MS:String(options.durationMS || 0),PUDDING_BROWSER_SOAK_REPORT:path.join(output,'browser-lifecycle.metrics.json')};
      const workspace=name==='browser-screenshot';
      if(workspace) childEnv.PUDDING_SMOKE_OUTPUT=path.join(output,name);
      const script=mtls?'scripts/browser-mtls-smoke.cjs':workspace?'electron/smoke/workspace-dev-smoke.cjs':'electron/smoke/browser-dev-smoke.cjs';
      const result=await executeScenario(mtls?process.execPath:electron,[path.join(root,script)],{cwd:root,env:childEnv,log,signal,timeoutMS:timeoutMS+30000});
      report.results.push({name,log,...result});save();console.log(`${name}: ${result.status} (${Math.round(result.durationMS/1000)}s)`);
      if(result.status!=='passed') {report.status=signal.aborted?'cancelled':'failed';break;}
    }
    if(report.status==='running') report.status=report.results.length===options.selected.length?'passed':'failed';
    return report;
  } catch(error) {report.status='failed';report.error=error.message;throw error;}
  finally {
    report.finishedAt=new Date().toISOString();
    try {save();} finally {
      try {if(temporary)fs.rmSync(temporary,{recursive:true,force:true});} finally {fs.unlinkSync(lockPath);}
    }
  }
}
if(require.main===module) {
  const controller=new AbortController();
  process.once('SIGINT',()=>controller.abort());process.once('SIGTERM',()=>controller.abort());
  run(parse(process.argv.slice(2)),{signal:controller.signal}).then(report=>{if(report.status!=='passed') process.exitCode=1;}).catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={scenarios,parse,execute,run};
