const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {EventEmitter} = require('node:events');
const {WidgetDevelopment,readSources} = require('../widget-development.cjs');
const policy = require('../core-contracts.cjs').loadCoreContract('widget.json');

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-widget-development-'));
  const directory=path.join(root,'widget'),source=path.join(directory,'source');
  fs.mkdirSync(path.join(source,'src'),{recursive:true});
  fs.writeFileSync(path.join(source,'widget.json'),'{}');
  fs.writeFileSync(path.join(source,'src/App.tsx'),'export default ()=>null');
  const owner=Object.assign(new EventEmitter(),{isDestroyed:()=>false});
  const other=Object.assign(new EventEmitter(),{isDestroyed:()=>false});
  const events=[],watchers=[];
  const options={filePath:path.join(root,'preferences.json'),chooseDirectory:async()=>directory,delay:5,
    emit:(target,event)=>events.push({target,event}),
    watch:(directory,options,changed)=>{const watcher=new EventEmitter();watcher.changed=changed;watcher.closed=false;watcher.close=()=>{watcher.closed=true};watchers.push(watcher);return watcher}};
  const service=new WidgetDevelopment(options);
  t.after(()=>{service.setEnabled(false);fs.rmSync(root,{recursive:true,force:true})});
  return {root,directory,source,owner,other,events,watchers,options,service};
}

test('local development is opt-in, reuses its independent copy and preserves bindings when stopped or disabled',async t=>{
  const f=fixture(t);
  assert.deepEqual(f.service.state(),{enabled:false});
  await assert.rejects(f.service.choose(f.owner),/disabled/);
  f.service.setEnabled(true);
  const first=await f.service.choose(f.owner);
  assert.deepEqual(Object.keys(first.files),['src/App.tsx','widget.json']);
  f.service.bind(f.owner,first.id,'widget_development');
  assert.equal((await f.service.choose(f.owner)).id,first.id);
  assert.throws(()=>f.service.bind(f.other,first.id,'widget_other'),/unavailable/);
  await assert.rejects(f.service.choose(f.other),/another window/);
  f.service.stop(f.owner,first.id);
  assert.equal(f.watchers[0].closed,true);
  const second=await f.service.choose(f.owner);
  assert.notEqual(second.id,first.id);
  assert.equal(second.itemID,'widget_development');
  assert.equal(second.clientRequestID,first.clientRequestID);
  f.service.setEnabled(false);
  assert.equal(f.watchers[1].closed,true);
  assert.equal(new WidgetDevelopment(f.options).state().enabled,false);
  f.service.setEnabled(true);
  const third=await f.service.choose(f.owner);
  assert.equal(third.itemID,'widget_development');
  const next=f.service.bind(f.owner,third.id,null);
  assert.notEqual(next,third.clientRequestID,'deleted development items get a fresh creation intent');
  assert.equal((await f.service.snapshot(f.owner,third.id)).itemID,undefined);
});

test('watch coalesces saves, ignores unchanged snapshots and recovers after a temporary source error',async t=>{
  const f=fixture(t);f.service.setEnabled(true);
  const snapshot=await f.service.choose(f.owner);
  const watcher=f.watchers[0];
  const reads=t.mock.method(f.service,'snapshot');
  t.mock.timers.enable({apis:['setTimeout']});
  // Advance the debounce deterministically, then drain the actual filesystem
  // read. A fixed sleep can finish before Windows has read the snapshot.
  const settle=async()=>{
    const count=reads.mock.callCount();
    t.mock.timers.tick(f.options.delay);
    await Promise.allSettled(reads.mock.calls.slice(count).map(call=>call.result));
  };
  watcher.changed();await settle();assert.equal(f.events.length,0);
  fs.writeFileSync(path.join(f.source,'src/App.tsx'),'export default ()=>1');watcher.changed();
  fs.writeFileSync(path.join(f.source,'src/App.tsx'),'export default ()=>2');watcher.changed();
  await settle();
  assert.equal(reads.mock.callCount(),2,'two saves coalesce into one snapshot read');
  assert.equal(f.events.length,1);assert.equal(f.events[0].event.snapshot.files['src/App.tsx'],'export default ()=>2');
  fs.writeFileSync(path.join(f.source,'bad.txt'),'not source');watcher.changed();await settle();
  assert.equal(f.events.at(-1).event.kind,'error');
  fs.unlinkSync(path.join(f.source,'bad.txt'));watcher.changed();await settle();
  assert.equal(f.events.at(-1).event.kind,'source','repair is reported even when valid contents match the last snapshot');
  fs.unlinkSync(path.join(f.source,'src/App.tsx'));watcher.changed();await settle();
  assert.equal(Object.hasOwn(f.events.at(-1).event.snapshot.files,'src/App.tsx'),false);
  const count=f.events.length;
  const readCount=reads.mock.callCount();
  watcher.changed();f.service.stop(f.owner,snapshot.id);await settle();
  assert.equal(f.events.length,count+1,'only the stopped event remains; scheduled reads are cancelled');
  assert.equal(reads.mock.callCount(),readCount,'stopping cancels the queued filesystem read');
});

test('renderer destruction stops its watches and handles are restricted to their original owner',async t=>{
  const f=fixture(t);f.service.setEnabled(true);const snapshot=await f.service.choose(f.owner);
  await assert.rejects(f.service.snapshot(f.other,snapshot.id),/unavailable/);
  f.service.stop(f.other,snapshot.id);assert.equal(f.watchers[0].closed,false);
  f.owner.emit('destroyed');assert.equal(f.watchers[0].closed,true);
  await assert.rejects(f.service.snapshot(f.owner,snapshot.id),/unavailable/);
});

test('source reading enforces the sandbox file policy before any source crosses IPC',async t=>{
  const f=fixture(t);
  fs.writeFileSync(path.join(f.source,'misplaced.ts'),'export const invalid=1');
  await assert.rejects(readSources(f.source),/Unsupported source file/);fs.unlinkSync(path.join(f.source,'misplaced.ts'));
  fs.writeFileSync(path.join(f.source,'.env'),'secret');
  assert.equal(Object.hasOwn(await readSources(f.source),'.env'),false);
  fs.symlinkSync(path.join(f.source,'widget.json'),path.join(f.source,'linked.json'));
  await assert.rejects(readSources(f.source),/Symbolic links/);fs.unlinkSync(path.join(f.source,'linked.json'));
  fs.writeFileSync(path.join(f.source,'src/large.ts'),'x'.repeat(policy.maxFileBytes+1));
  await assert.rejects(readSources(f.source),/size limit/);fs.unlinkSync(path.join(f.source,'src/large.ts'));
  fs.mkdirSync(path.join(f.source,'node_modules'));
  await assert.rejects(readSources(f.source),/node_modules/);fs.rmdirSync(path.join(f.source,'node_modules'));
  fs.writeFileSync(path.join(f.source,'src/invalid.ts'),Buffer.from([0xff]));
  await assert.rejects(readSources(f.source),/encoded data/);fs.unlinkSync(path.join(f.source,'src/invalid.ts'));
  for(let i=0;i<policy.maxFiles;i++)fs.writeFileSync(path.join(f.source,`src/extra${i}.ts`),'');
  await assert.rejects(readSources(f.source),/source files/);
});

test('invalid folders and cancelled choices never start a watcher or persist a development item',async t=>{
  const f=fixture(t);f.service.setEnabled(true);
  f.service.chooseDirectory=async()=>null;
  assert.equal(await f.service.choose(f.owner),null);assert.equal(f.watchers.length,0);
  f.service.chooseDirectory=async()=>f.root;
  await assert.rejects(f.service.choose(f.owner));assert.equal(f.watchers.length,0);
  assert.deepEqual(f.service.preferences().directories,{});
});
