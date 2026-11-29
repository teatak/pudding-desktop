import test from 'node:test';
import assert from 'node:assert/strict';
import {synchronizeLocalWidget} from '../src/studio/widgetDevelopmentSync.ts';

const source={id:'local',directory:'/fixture',name:'fixture',clientRequestID:'create',files:{'widget.json':'{}','App.tsx':'new'}};
function fixture(){
 const calls=[];
 const item={id:'widget_dev',revision:1,headRevision:'new',activeRevision:'old'};
 const draft={draftHash:'draft',files:['widget.json','App.tsx','removed.ts']};
 const built={ok:true,revisionHash:'new',diagnostics:[]};
 const api={
  prepare:async snapshot=>{calls.push(['prepare',snapshot]);return item},
  draft:async id=>{calls.push(['draft',id]);return draft},
  write:async(...args)=>{calls.push(['write',...args]);return {...draft,draftHash:draft.draftHash+='x'}},
  commit:async(...args)=>{calls.push(['commit',...args]);return item},
  build:async(...args)=>{calls.push(['build',...args]);return built},
  activate:async item=>{calls.push(['activate',item.id]);return {...item,activeRevision:'new'}},
  select:async(...args)=>{calls.push(['select',...args]);return {revisionHash:'new'}},
  applied:(...args)=>{calls.push(['applied',...args])},
 };
 return {api,calls,item,built};
}
test('one source snapshot removes stale files, commits once, and selects only a successfully compiled development copy',async()=>{
 const f=fixture();await synchronizeLocalWidget(source,f.api,()=>true);
 assert.deepEqual(f.calls.filter(c=>c[0]==='write').map(c=>c.slice(1,4)),[
  ['widget_dev','removed.ts',null],['widget_dev','App.tsx','new'],['widget_dev','widget.json','{}']]);
 assert.deepEqual(f.calls.map(c=>c[0]),['prepare','draft','write','write','write','commit','build','activate','select','applied']);
 assert.deepEqual(f.calls.find(c=>c[0]==='select'),['select','widget_dev','new']);
 assert.equal(f.calls.at(-1)[1].activeRevision,'new');
});
test('compile failures preserve the last working activation and report file/line diagnostics',async()=>{
 const f=fixture();f.api.build=async()=>({ok:false,diagnostics:[{file:'App.tsx',line:12,message:'Invalid component'}]});
 await assert.rejects(synchronizeLocalWidget(source,f.api,()=>true),/App.tsx:12 Invalid component/);
 assert.equal(f.calls.some(c=>['activate','select','applied'].includes(c[0])),false);
 assert.equal(f.item.activeRevision,'old');
});
test('stopping or superseding a source batch before commit prevents activation, including builds already in flight',async()=>{
 for(const boundary of ['prepare','write','commit','build']){
  const f=fixture();let current=true;const operation=f.api[boundary];
  f.api[boundary]=async(...args)=>{const result=await operation(...args);current=false;return result};
  await synchronizeLocalWidget(source,f.api,()=>current);
  assert.equal(f.calls.some(c=>['activate','select','applied'].includes(c[0])),false,boundary);
 }
});
test('a started activation finishes selecting its working revision; already active sources avoid reactivation',async()=>{
 const f=fixture();let current=true;
 f.api.activate=async item=>{current=false;return {...item,activeRevision:'new'}};
 await synchronizeLocalWidget(source,f.api,()=>current);
 assert.ok(f.calls.some(c=>c[0]==='applied'));
 const ready=fixture();ready.item.activeRevision='new';await synchronizeLocalWidget(source,ready.api,()=>true);
 assert.equal(ready.calls.some(c=>c[0]==='activate'),false);
 assert.ok(ready.calls.some(c=>c[0]==='select'));
});
test('a draft conflict is reported without silently overwriting or committing a partial batch',async()=>{
 const f=fixture();f.api.write=async()=>{throw Error('draft_conflict')};
 await assert.rejects(synchronizeLocalWidget(source,f.api,()=>true),/draft_conflict/);
 assert.equal(f.calls.some(c=>['commit','build','activate','select'].includes(c[0])),false);
});
