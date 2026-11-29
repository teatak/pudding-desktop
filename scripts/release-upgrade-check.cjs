// Run storage upgrade/rollback coverage before any platform installs dependencies or packages.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {stages}=require('./build-stages.cjs');
const {writeJSON}=require('./build-session.cjs');
const requiredTests=[
  'TestSchemaReleaseContract','TestOpenRejectsNewerSchema',
  'TestSchemaMigrationRollsBackVersionAndChanges','TestBackupDatabaseBeforeMigrationPreservesData',
  'TestRetryMigrationPreservesDataAndRollsBack','TestMigrationRetryPreservesPublishedRollbackBackup',
];
function verifyResults(log) {
  const events=fs.readFileSync(log,'utf8').trim().split(/\r?\n/).filter(line=>line.startsWith('{')).map(line=>JSON.parse(line));
  for(const name of requiredTests) assert.ok(events.some(e=>e.Test===name&&e.Action==='pass'),`missing upgrade coverage: ${name}`);
  assert.ok(events.some(e=>!e.Test&&e.Action==='pass'),'storage suite did not pass');
  assert.ok(!events.some(e=>e.Action==='fail'),'storage suite failed');
  return events.filter(e=>e.Test&&!e.Test.includes('/')&&e.Action==='pass').length;
}
async function upgradeCheck(request,output,bundle,{run,env=process.env}={}) {
  const directory=path.join(output,'upgrade-check'),checkout=path.join(directory,'core');
  fs.mkdirSync(directory,{recursive:true});
  const identity={source:request.source.core,go:execFileSync('go',['version'],{env,encoding:'utf8'}).trim(),arch:process.arch};
  const step=stages(path.join(directory,'stages.json'),identity,{onStage:(name,reused)=>console.log(`Upgrade: ${name}${reused?' (reused)':''}`)});
  const log=path.join(directory,'storage-tests.jsonl');
  await step('storage-upgrade-and-rollback',[],async()=>{
    if(!fs.existsSync(path.join(checkout,'.git'))) {
      fs.rmSync(checkout,{recursive:true,force:true});
      await run('git',['clone','--no-checkout',bundle,checkout],{cwd:directory});
    }
    await run('git',['checkout','--detach',request.source.core],{cwd:checkout});
    assert.equal(execFileSync('git',['status','--porcelain'],{cwd:checkout,encoding:'utf8'}).trim(),'','upgrade checkout changed');
    const testEnv={...env,GOWORK:'off',GOFLAGS:'',PUDDING_HOME:path.join(directory,'home'),TMPDIR:path.join(directory,'tmp')};
    fs.mkdirSync(testEnv.TMPDIR,{recursive:true});
    if(fs.existsSync(log))fs.renameSync(log,path.join(directory,`storage-tests-previous-${Date.now()}.jsonl`));
    fs.writeFileSync(log,'');
    await run('go',['test','-tags=sqlite_fts5','-count=1','-json','./internal/store/sqlitestore'],{cwd:checkout,env:testEnv,log});
    const tests=verifyResults(log);
    writeJSON(path.join(directory,'result.json'),{status:'passed',identity,tests,requiredTests,
      scope:'isolated Core storage tests with frozen historical schemas, migration failure/retry and backup recovery; not installed-app upgrade'});
  },[log,path.join(directory,'result.json')]);
  verifyResults(log);
  return JSON.parse(fs.readFileSync(path.join(directory,'result.json')));
}
module.exports={upgradeCheck,verifyResults,requiredTests};
