// Checkpoints belong to one immutable candidate/workspace, never to a global cache.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {writeJSON}=require('./build-session.cjs');
const {sha256File}=require('./release-metadata.cjs');
function digest(value){return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function snapshot(paths) {
  function entry(file) {
    const stat=fs.lstatSync(file);
    if(stat.isSymbolicLink()) return ['link',fs.readlinkSync(file)];
    if(stat.isDirectory()) return ['dir',fs.readdirSync(file).sort().map(name=>[name,entry(path.join(file,name))])];
    assert.ok(stat.isFile(),`unsupported checkpoint output: ${file}`);
    return ['file',stat.mode&0o777,stat.size,sha256File(file)];
  }
  return paths.map(file=>[file,digest(entry(file))]);
}
function stages(file,identity,{onStage=()=>{}}={}) {
  const state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{formatVersion:1,identity,steps:{}};
  assert.equal(state.formatVersion,1);assert.deepEqual(state.identity,identity,'checkpoint source/toolchain changed; start a new candidate');
  const current=new Set();
  return async function step(name,dependencies,action,outputs=[]) {
    const inputs=dependencies.map(dep=>{
      assert.ok(current.has(dep)&&state.steps[dep]?.status==='passed',`stage ${name} requires ${dep}`);
      return [dep,state.steps[dep].generation];
    });
    let prior=state.steps[name],valid=false;
    if(prior?.status==='passed'&&digest(prior.inputs)===digest(inputs)) {
      try {valid=digest(snapshot(outputs))===digest(prior.outputs);} catch(error){if(error.code!=='ENOENT')throw error;}
    }
    if(valid){onStage(name,true);current.add(name);return;}
    const record={status:'running',inputs,generation:(prior?.generation||0)+1,startedAt:new Date().toISOString()};
    state.steps[name]=record;writeJSON(file,state);onStage(name,false);
    try {
      await action(record.generation);
      record.outputs=snapshot(outputs);record.status='passed';record.finishedAt=new Date().toISOString();
      current.add(name);
    } catch(error){record.status='failed';record.error=error.message;throw error;}
    finally{writeJSON(file,state);}
  };
}
module.exports={stages,snapshot,digest};
