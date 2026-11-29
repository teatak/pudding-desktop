const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

// Worker teardown must not unload native code while its process-wide Rayon
// threads can still run. Check the DLL lifetime even when no crash occurs.
test('Windows keeps the Widget scanner mapped after its build worker exits', {
  skip: process.platform !== 'win32', timeout: 60000,
}, () => {
  const modulePath = path.resolve(__dirname, '../widget-build.cjs');
  const child = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const threads = require('node:worker_threads');
    const NativeWorker = threads.Worker, exits = [];
    threads.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        exits.push(new Promise(resolve => this.once('exit', resolve)));
      }
    };
    (async () => {
      const {compileWidget} = require(process.argv[1]);
      const result = await compileWidget({revisionHash:'a'.repeat(64), files:{
        'widget.json':JSON.stringify({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),
        'src/App.tsx':'export default ()=> <div className="flex gap-4">Native lifetime probe</div>',
      }});
      assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
      assert.ok(exits.length > 0, 'probe must observe a real build worker');
      await Promise.all(exits);
      assert.ok(process.report.getReport().sharedObjects.some(file =>
        /tailwindcss-oxide[.]win32-.*[.]node$/i.test(file)),
        'Widget scanner native library was unloaded after worker exit');
      await new Promise(resolve => setTimeout(resolve, 500));
      console.log('scanner retained after worker exit');
    })().catch(error => {console.error(error);process.exitCode=1;});
  `, modulePath], {encoding:'utf8', timeout:55000});
  assert.equal(child.status, 0, child.stderr || child.error?.message || `signal=${child.signal}`);
  assert.match(child.stdout, /scanner retained after worker exit/);
});
