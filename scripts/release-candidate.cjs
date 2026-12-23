// The build receipt is the sole source of artifact identity. Publishing never
// rebuilds, signs, notarizes or infers the source from the current checkout.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {expectedAssetNames,sha256File} = require('./release-metadata.cjs');
const {validateManifestVersions} = require('./release-gate.cjs');
const {resolveReleaseChannel} = require('../packaging/release-channel.cjs');

function readCandidate(file, projectRoot = path.resolve(__dirname, '..')) {
  assert.ok(file, 'BUILD_RESULT is required: build once with make desktop-build-all or desktop-build-mac, then pass its build-result.json');
  const receiptPath = path.resolve(file);
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  return {...validateMacReceipt(receipt,path.join(path.dirname(receiptPath),'mac','artifacts'),projectRoot),receiptPath};
}

function receiptSource(receipt,projectRoot) {
  assert.equal(receipt.formatVersion, 1, 'unsupported build receipt');
  const source = receipt.request?.source;
  assert.match(source?.desktop || '', /^[a-f0-9]{40}$/, 'missing exact desktop commit');
  assert.match(source?.core || '', /^[a-f0-9]{40}$/, 'missing exact core commit');
  assert.ok(['stable','preview'].includes(source.channel), 'invalid channel');
  resolveReleaseChannel(source.channel, source.version);
  const fromSource = name => JSON.parse(execFileSync('git', ['show', `${source.desktop}:${name}`], {cwd:projectRoot,encoding:'utf8'}));
  assert.equal(validateManifestVersions(fromSource('package.json'), fromSource('package-lock.json')), source.version, 'receipt version differs from built source');
  assert.equal(fromSource('core.lock.json').commit, source.core, 'receipt core differs from built source');
  assert.ok(Array.isArray(receipt.results), 'missing build results');
  return source;
}

function validateMacReceipt(receipt,directory,projectRoot) {
  const source=receiptSource(receipt,projectRoot);
  const mac = receipt.results.filter(result => result.platform === 'mac');
  assert.equal(mac.length, 1, 'exactly one Mac result is required');
  assert.equal(mac[0].status, 'passed', 'Mac candidate did not pass');
  assert.equal(mac[0].result?.status, 'passed', 'Mac verification did not pass');
  assert.equal(mac[0].result.formatVersion, 1, 'unsupported Mac receipt');
  assert.deepEqual(mac[0].result.request, receipt.request, 'Mac receipt source/job mismatch');
  const tag = `v${source.version}`, entries = mac[0].result.artifacts;
  const expected = expectedAssetNames(tag, source.channel);
  assert.ok(Array.isArray(entries), 'missing Mac artifacts');
  assert.deepEqual(entries.map(asset => asset.path).sort(), [...expected].sort(), 'incomplete/duplicate/unexpected Mac artifact set');
  assert.ok(fs.lstatSync(directory).isDirectory(), 'artifact directory must not be a symlink');
  const assets = entries.map(asset => {
    const filePath = path.join(directory, asset.path);
    assert.ok(fs.lstatSync(filePath).isFile(), 'artifact must be a regular file');
    assert.ok(Number.isSafeInteger(asset.size) && asset.size > 0, 'invalid artifact size');
    assert.equal(fs.statSync(filePath).size, asset.size, 'artifact size mismatch');
    assert.match(asset.sha256 || '', /^[a-f0-9]{64}$/, 'invalid artifact checksum');
    assert.equal(sha256File(filePath), asset.sha256, 'artifact checksum mismatch; rebuild a changed candidate');
    return {name:asset.path,filePath,size:asset.size,sha256:asset.sha256};
  });
  return {source,tag,channel:source.channel,assets};
}

function readCandidateFromEnv(env, projectRoot) {
  assert.ok(!env.PUDDING_APP_VERSION, 'version overrides are not supported; use the build receipt');
  const candidate = readCandidate(env.BUILD_RESULT, projectRoot);
  assert.ok(!env.PUDDING_RELEASE_CHANNEL || env.PUDDING_RELEASE_CHANNEL === candidate.channel,
    'requested channel differs from the candidate');
  return candidate;
}

function readWindowsCandidate(file, projectRoot = path.resolve(__dirname,'..')) {
  assert.ok(file,'BUILD_RESULT is required');
  const receiptPath=path.resolve(file), receipt=JSON.parse(fs.readFileSync(receiptPath));
  const source=receiptSource(receipt,projectRoot);
  assert.equal(source.channel,'stable','Windows Store requires a stable version');
  const results=receipt.results.filter(r=>r.platform==='windows');
  assert.equal(results.length,1,'exactly one Windows result is required');
  const result=results[0].result;
  assert.equal(results[0].status,'passed','Windows candidate did not pass');
  assert.equal(result?.status,'passed','Windows verification did not pass');
  assert.equal(result.formatVersion,1);
  assert.deepEqual(result.request,receipt.request,'Windows receipt source/job mismatch');
  assert.deepEqual([...result.completedArchitectures].sort(),['arm64','x64'],'both Store architectures must pass');
  const expected=['x64','arm64'].map(arch=>`${arch}/Pudding-${source.version}-windows-${arch}.appx`);
  assert.deepEqual(result.artifacts.map(a=>a.path).sort(),expected.sort(),'invalid Windows artifact set');
  if(result.jobs) {
    assert.equal(result.jobs.length,2,'missing architecture provenance');
    for(const arch of ['x64','arm64']) {
      const jobs=result.jobs.filter(job=>job.request?.architectures?.length===1 && job.request.architectures[0]===arch);
      assert.equal(jobs.length,1,'invalid architecture provenance');
      assert.deepEqual(jobs[0].request.source,source,'architecture source mismatch');
      assert.equal(jobs[0].status,'passed');
      assert.deepEqual(jobs[0].completedArchitectures,[arch]);
      assert.deepEqual(jobs[0].artifacts,result.artifacts.filter(a=>a.path.startsWith(`${arch}/`)),'architecture artifacts mismatch');
    }
  }
  const directory=path.join(path.dirname(receiptPath),'windows','artifacts');
  assert.ok(fs.lstatSync(directory).isDirectory(),'artifact directory must not be a symlink');
  const assets=result.artifacts.map(asset=>{
    const filePath=path.join(directory,asset.path);
    assert.ok(fs.lstatSync(path.dirname(filePath)).isDirectory() && fs.lstatSync(filePath).isFile(),'artifact must be a regular file');
    assert.ok(Number.isSafeInteger(asset.size) && asset.size>0);
    assert.equal(fs.statSync(filePath).size,asset.size,'artifact size mismatch');
    assert.match(asset.sha256||'',/^[a-f0-9]{64}$/);
    assert.equal(sha256File(filePath),asset.sha256,'artifact checksum mismatch');
    return {name:path.basename(asset.path),filePath,size:asset.size,sha256:asset.sha256};
  });
  return {receiptPath,source,tag:`v${source.version}`,channel:'windows-store',assets,jobs:result.jobs};
}
module.exports = {readCandidate,readCandidateFromEnv,validateMacReceipt,readWindowsCandidate};
