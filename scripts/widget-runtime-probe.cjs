// Exercise the staged fixed dependency closure, including native esbuild/oxide.
// This is not an installer/ASAR smoke; use widget-compile-probe for packaged QA.
const assert = require('node:assert/strict');
const path = require('node:path');
const {Worker} = require('node:worker_threads');
assert.equal(process.argv.length, 3, 'usage: widget-runtime-probe.cjs <staged-runtime-web>');
const runtimeRoot = path.resolve(process.argv[2]);
const worker = new Worker(path.join(__dirname, '../electron/widget-build.cjs'), {
  workerData: {runtimeRoot, revisionHash:'0'.repeat(64), files:{
    'widget.json':JSON.stringify({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),
    'src/App.tsx':"import {Card,Button} from '@pudding/ui';export default ()=> <Card className='grid grid-cols-2 p-4'><Button>Native staged runtime</Button></Card>",
  }},
});
const timer = setTimeout(()=>finish(new Error('Staged runtime compiler timed out')),120000);
function finish(error) {
  clearTimeout(timer);
  void worker.terminate();
  if (error) {console.error(error);process.exitCode=1;}
}
worker.once('error',finish);
worker.once('message',({result,error})=>{
  try {
    if(error) throw new Error(error);
    assert.equal(result.ok,true,JSON.stringify(result.diagnostics));
    assert.match(result.html,/grid-template-columns/);
    assert.match(result.html,/Native staged runtime/);
    const tsVersion = require(path.join(runtimeRoot, 'node_modules/typescript/package.json')).version;
    console.log(`PASS staged runtime: ${process.platform}/${process.arch}, TypeScript ${tsVersion}, esbuild ${result.compilerVersion}, Tailwind native bindings`);
    finish();
  } catch(error) {finish(error);}
});
