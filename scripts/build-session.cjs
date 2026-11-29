// Durable build bookkeeping. Completed units are immutable and verified before reuse.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

function writeJSON(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(temporary, file);
}
function alive(pid, group = false) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(group ? -pid : pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}
function lock(directory) {
  const file = path.join(directory, 'build.lock');
  const value = {pid:process.pid, host:os.hostname(), nonce:crypto.randomUUID()};
  // Serialize stale-lock replacement: two resumptions must not both unlink an
  // old lock after one of them has already installed its new live owner.
  const acquisition = path.join(directory, 'build.lock.acquiring');
  try { fs.mkdirSync(acquisition); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw Error('lock acquisition is busy; retry after the other command finishes. If acquisition was interrupted, confirm no command is running before removing build.lock.acquiring');
  }
  try {
    if (fs.existsSync(file)) {
      const previous = JSON.parse(fs.readFileSync(file));
      assert.equal(previous.host, value.host, 'build is owned by another host');
      assert.ok(!alive(previous.pid), `build coordinator ${previous.pid} is still running`);
      fs.unlinkSync(file);
    }
    fs.writeFileSync(file, JSON.stringify(value), {flag:'wx'});
  } finally {
    fs.rmdirSync(acquisition);
  }
  return () => {
    if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file)).nonce === value.nonce) fs.unlinkSync(file);
  };
}
function unitNames(platform, architectures) {
  return [...(platform !== 'windows' ? ['mac'] : []), ...(platform !== 'mac' ? architectures.map(arch => `windows-${arch}`) : [])];
}
function createState(request, platform, executor) {
  return {formatVersion:1, request, platform, executor, units:Object.fromEntries(unitNames(platform, request.architectures)
    .map(name => [name, {status:'pending', attempts:[]}]))};
}
function validateState(state, source, executor) {
  assert.equal(state.formatVersion, 1, 'unsupported build session');
  assert.deepEqual(state.request.source, source, 'source changed; start a new candidate instead of resuming');
  assert.deepEqual(state.executor, executor, 'build coordinator/toolchain changed; start a new candidate');
  assert.match(state.request.id, /^[a-f0-9]{8}-[a-f0-9]{12}$/);
  assert.ok(['all','mac','windows'].includes(state.platform));
  assert.ok(Array.isArray(state.request.architectures) && state.request.architectures.length > 0);
  assert.ok(state.request.architectures.every(a => ['x64','arm64'].includes(a)));
  assert.equal(new Set(state.request.architectures).size, state.request.architectures.length);
  assert.deepEqual(Object.keys(state.units).sort(), unitNames(state.platform, state.request.architectures).sort());
  for (const [name, unit] of Object.entries(state.units)) {
    assert.ok(['pending','running','passed','failed'].includes(unit.status), `invalid ${name} status`);
    assert.ok(Array.isArray(unit.attempts));
    for (const attempt of unit.attempts) {
      assert.match(attempt.id, /^[a-f0-9]{8}-[a-f0-9]{12}$/);
      assert.equal(attempt.directory, `attempts/${name}/${attempt.id}`);
      assert.deepEqual(attempt.request.source, source);
      if (name !== 'mac') {
        assert.equal(attempt.request.id,attempt.id,'Windows attempt/job mismatch');
        assert.deepEqual(attempt.request.architectures, [name.slice(8)]);
      }
      else assert.deepEqual(attempt.request, state.request);
    }
    if (['passed','running'].includes(unit.status)) assert.ok(unit.attempts.length, 'missing build attempt');
  }
  return state;
}
function aggregate(state) {
  const results = [];
  if (state.units.mac) {
    const unit = state.units.mac;
    results.push({platform:'mac',status:unit.status,...(unit.result ? {result:unit.result} : {}),...(unit.error ? {error:unit.error} : {})});
  }
  const windows = Object.entries(state.units).filter(([name]) => name.startsWith('windows-'));
  if (windows.length) {
    const passed = windows.filter(([,u]) => u.status === 'passed');
    const status = passed.length === windows.length ? 'passed' : windows.some(([,u]) => u.status === 'failed') ? 'failed' : 'running';
    const result = {formatVersion:1,request:state.request,status,
      completedArchitectures:passed.map(([name]) => name.slice(8)),
      artifacts:passed.flatMap(([,u]) => u.result.artifacts),
      jobs:passed.map(([,u]) => u.result),
      validation:'unit tests, package resource/architecture checks and isolated unpacked GUI smoke; not Store-installed upgrade or certification'};
    results.push({platform:'windows',status,result,units:Object.fromEntries(windows.map(([name,u])=>[name.slice(8),{status:u.status,...(u.error?{error:u.error}:{})}]))});
  }
  return {formatVersion:1,request:state.request,published:false,...(state.upgradeCheck?{upgradeCheck:state.upgradeCheck}:{}),results};
}
function save(directory, state) {
  writeJSON(path.join(directory, 'build-state.json'), state);
  const summary = aggregate(state);
  writeJSON(path.join(directory, 'build-result.json'), summary);
  const lines = [`# Pudding ${state.request.source.version} candidate`, '',
    `Desktop: \`${state.request.source.desktop}\``, `Core: \`${state.request.source.core}\``,
    `Build: \`${state.request.id}\``, '', '| Unit | Status | Attempts |', '| --- | --- | --- |',
    ...Object.entries(state.units).map(([name,u])=>`| ${name} | ${u.status} | ${u.attempts.length} |`), '',
    `Storage upgrade preflight: ${state.upgradeCheck?.status||'not run'}. Evidence: upgrade-check/result.json and storage-tests.jsonl.`,
    'Storage preflight covers isolated Core fixtures, failure/retry and rollback backup preservation. It does not replace packaged-daemon or installed-app upgrade acceptance.',
    'Build checks do not cover live Store upgrades or native automatic relaunch.',
    'Additional acceptance follows the release impact review. This report is not publication approval.', ''];
  fs.writeFileSync(path.join(directory,'acceptance-summary.md'), lines.join('\n'));
  return summary;
}
async function coordinate(state, {upgradeCheck, runUnit, verifyUnit, saveState, onPlatformReady = async()=>{}}) {
  if(upgradeCheck) {
    state.upgradeCheck={status:'running'};saveState();
    try {state.upgradeCheck=await upgradeCheck();}
    catch(error){state.upgradeCheck={status:'failed',error:error.message};saveState();throw error;}
    assert.equal(state.upgradeCheck.status,'passed','upgrade preflight must pass before packaging');saveState();
  }
  const announced = new Set();
  const notify = async () => {
    for (const result of aggregate(state).results) {
      if (result.status === 'passed' && !announced.has(result.platform)) {
        announced.add(result.platform);
        await onPlatformReady(result.platform);
      }
    }
  };
  // Check all reusable evidence before starting any new work.
  for (const [name,unit] of Object.entries(state.units)) if (unit.status === 'passed') await verifyUnit(name,unit);
  const initialNotification=notify();
  const run = async name => {
    const unit = state.units[name];
    if (unit.status === 'passed') return;
    try {
      const result = await runUnit(name, unit);
      unit.result = result; unit.status = 'passed'; delete unit.error;
      await verifyUnit(name, unit);
    } catch (error) { unit.status='failed'; delete unit.result; unit.error=error.message; }
    saveState();
    await notify();
  };
  // Windows stays serial: the x64 compiler runs under ARM emulation in the VM.
  const settled = await Promise.allSettled([
    initialNotification,
    state.units.mac ? run('mac') : Promise.resolve(),
    (async()=>{for (const name of Object.keys(state.units).filter(name=>name.startsWith('windows-'))) await run(name);})(),
  ]);
  const rejected=settled.find(result=>result.status==='rejected');
  if(rejected) throw rejected.reason;
  return aggregate(state);
}
module.exports = {writeJSON,alive,lock,createState,validateState,aggregate,save,coordinate};
