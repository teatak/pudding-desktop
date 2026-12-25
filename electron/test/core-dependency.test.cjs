const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { resolveCore, prepareContracts } = require('../../scripts/core-dependency.cjs');

test('local desktop targets use the sibling Core and desktop-local launches without a dev server', t => {
  const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-local-dev-')));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const desktop = path.join(workspace, 'desktop with spaces');
  fs.mkdirSync(path.join(desktop, 'scripts'), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, '../../Makefile'), path.join(desktop, 'Makefile'));
  // Run the actual Make graph with harmless stubs, never restart a dev daemon.
  fs.writeFileSync(path.join(desktop, 'scripts/core-dependency.cjs'), `
    const step = process.argv.slice(2, 5).join(' ');
    if (step === 'launch' && process.env.PUDDING_DEV_URL) throw new Error('Unexpected Vite URL');
    console.log('selected:' + process.env.PUDDING_CORE_DIR + ':' + step);
  `);
  fs.writeFileSync(path.join(desktop, 'scripts/desktop-dev.cjs'), 'console.log("selected:" + (process.env.PUDDING_CORE_DIR || "locked"));\n');
  fs.mkdirSync(path.join(desktop, 'web'));
  fs.writeFileSync(path.join(desktop, 'web/package.json'), JSON.stringify({
    private: true,
    scripts: { build: 'node ../scripts/core-dependency.cjs build', 'desktop:dev': 'node ../scripts/core-dependency.cjs launch' },
  }));
  // Stub the native sub-make so the fixture never builds or signs an app.
  const run = (target, core) => execFileSync('make', ['-C', desktop, target,
    ...(target === 'desktop-local' ? ['MAKE=node scripts/core-dependency.cjs'] : []),
  ], {
    encoding: 'utf8',
    env: { ...process.env, SDKROOT: '', PUDDING_CORE_DIR: core, PUDDING_DEV_URL: 'http://127.0.0.1:5174', MAKEFLAGS: '', MFLAGS: '' },
  }).split('\n').filter(line => line.startsWith('selected:'));
  // GNU make's abspath uses forward slashes on Windows as well.
  const selected = 'selected:' + path.join(workspace, 'pudding-core').replaceAll('\\', '/');
  assert.deepEqual(run('desktop-dev-local', '/ignored-core'), [selected]);
  assert.deepEqual(run('desktop-local', '/ignored-core'), [
    selected + ':prepare', selected + ':build', selected + ':run make daemon',
    ...(process.platform === 'darwin' ? [selected + ':computer-use-helper-dev'] : []),
    selected + ':launch',
  ]);
  assert.deepEqual(run('desktop-dev', ''), ['selected:locked']);
  const customCore = path.join(workspace, 'custom core').replaceAll('\\', '/');
  assert.deepEqual(run('desktop-dev', customCore), ['selected:' + customCore]);
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-split-contract-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const core = path.join(root, 'core'); fs.mkdirSync(core);
  const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: core, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  fs.writeFileSync(path.join(core, 'go.mod'), 'module github.com/teatak/pudding-core\n');
  fs.mkdirSync(path.join(core, 'contracts'));
  for (const name of ['icon.ts', 'api.ts', 'events.ts', 'runtime.json', 'studio.ts', 'studio.json', 'widget.json', 'widget.ts', 'plugin.json', 'compatibility.mjs', 'compatibility.d.mts', 'hub.mjs', 'hub.d.mts']) fs.writeFileSync(path.join(core, 'contracts', name), name.endsWith('.json') ? '{"protocolVersion":2}' : 'export {};\n');
  git('add', '.'); git('commit', '-m', 'fixture');
  const lock = { repository: 'https://github.com/teatak/pudding-core.git', commit: git('rev-parse', 'HEAD') };
  fs.writeFileSync(path.join(root, 'core.lock.json'), JSON.stringify(lock));
  return { root, core, git, lock, options: { root, env: { PUDDING_CORE_DIR: core } } };
}

test('local development exports the selected core contract, not a desktop-owned copy', t => {
  const { root, core, options } = fixture(t);
  const source = path.join(core, 'contracts', 'api.ts');
  fs.writeFileSync(source, 'export type Revision = "local-change";\n');
  assert.equal(prepareContracts(options), core);
  assert.equal(fs.readFileSync(path.join(root, 'web', 'contracts', 'api.ts'), 'utf8'), fs.readFileSync(source, 'utf8'));
});

test('release rejects dirty and mismatched core revisions', t => {
  const { root, core, git, options, lock } = fixture(t);
  assert.equal(resolveCore({ ...options, release: true }), core);
  fs.writeFileSync(path.join(core, 'go.mod'), 'module github.com/teatak/pudding-core\n\ngo 1.25\n');
  assert.throws(() => resolveCore({ ...options, release: true }), /must be clean/);
  git('add', '.'); git('commit', '-m', 'next');
  assert.throws(() => resolveCore({ ...options, release: true }), /does not match/);
  fs.writeFileSync(path.join(root, 'core.lock.json'), JSON.stringify({ ...lock, commit: 'main' }));
  assert.throws(() => resolveCore(options), /full commit SHA/);
});

test('missing source contract never overwrites the previous complete generated contract', t => {
  const { root, core, options } = fixture(t);
  prepareContracts(options);
  fs.writeFileSync(path.join(core, 'contracts', 'api.ts'), 'changed');
  fs.unlinkSync(path.join(core, 'contracts', 'events.ts'));
  assert.throws(() => prepareContracts(options), /ENOENT/);
  assert.equal(fs.readFileSync(path.join(root, 'web', 'contracts', 'api.ts'), 'utf8'), 'export {};\n');
});

test('managed checkout follows the pinned commit and refuses to discard local changes', t => {
  const { root, core, git, lock } = fixture(t);
  fs.writeFileSync(path.join(core, 'contracts', 'api.ts'), 'export type Later = true;\n');
  git('add', '.'); git('commit', '-m', 'later');
  const later = git('rev-parse', 'HEAD');
  const managed = path.join(root, '.core', 'source');
  execFileSync('git', ['clone', '--quiet', core, managed], { stdio: 'pipe' });
  const options = { root, env: {} };
  assert.equal(resolveCore(options), managed);
  const revision = () => execFileSync('git', ['-C', managed, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.equal(revision(), lock.commit);
  fs.writeFileSync(path.join(root, 'core.lock.json'), JSON.stringify({ ...lock, commit: later }));
  prepareContracts(options);
  assert.equal(revision(), later);
  assert.match(fs.readFileSync(path.join(root, 'web', 'contracts', 'api.ts'), 'utf8'), /Later/);
  fs.writeFileSync(path.join(managed, 'go.mod'), 'local change');
  assert.throws(() => resolveCore(options), /managed core checkout has local changes/);
});

test('a deleted go.mod in an existing managed checkout is a local change, not an initial clone', t => {
  const { root, core } = fixture(t);
  const managed = path.join(root, '.core', 'source');
  execFileSync('git', ['clone', '--quiet', core, managed], { stdio: 'pipe' });
  fs.unlinkSync(path.join(managed, 'go.mod'));
  assert.throws(() => resolveCore({ root, env: {} }), /managed core checkout has local changes/);
  assert.equal(fs.existsSync(path.join(managed, 'go.mod')), false, 'must not restore over local deletions');
});


test('a fresh managed clone checks out the pin even when it is already the default HEAD', t => {
  const { root, core, lock } = fixture(t);
  const script = path.resolve(__dirname, '../../scripts/core-dependency.cjs');
  execFileSync(process.execPath, ['-e', `require(${JSON.stringify(script)}).prepareContracts({ root: ${JSON.stringify(root)}, env: {} })`], {
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `url.${core}.insteadOf`,
      GIT_CONFIG_VALUE_0: lock.repository,
      GIT_ALLOW_PROTOCOL: 'file',
    },
    stdio: 'pipe',
  });
  assert.equal(resolveCore({ root, env: {}, release: true }), path.join(root, '.core', 'source'));
  assert.equal(fs.readFileSync(path.join(root, 'web', 'contracts', 'api.ts'), 'utf8'), 'export {};\n');
});

test('an incomplete managed directory must not resolve Git operations to the desktop parent repository', t => {
  const { root, core } = fixture(t);
  const parentGit = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  parentGit('init'); parentGit('config', 'user.name', 'Fixture'); parentGit('config', 'user.email', 'fixture@example.invalid');
  parentGit('remote', 'add', 'origin', core);
  fs.writeFileSync(path.join(root, '.gitignore'), 'core/\n.core/\n');
  fs.writeFileSync(path.join(root, 'desktop-marker'), 'keep this desktop checkout');
  parentGit('add', 'core.lock.json', '.gitignore', 'desktop-marker'); parentGit('commit', '-m', 'desktop fixture');
  const parentHead = parentGit('rev-parse', 'HEAD');
  fs.mkdirSync(path.join(root, '.core', 'source'), { recursive: true });
  let error;
  try { resolveCore({ root, env: {} }); } catch (caught) { error = caught; }
  assert.equal(parentGit('rev-parse', 'HEAD'), parentHead, 'must never switch the parent desktop checkout');
  assert.ok(fs.existsSync(path.join(root, 'desktop-marker')));
  assert.match(error?.message || '', /managed core path must be a repository root/);
});

test('running development pins an immutable contract snapshot while exports and local Core change', t => {
  const { prepareContractSnapshot, selectedContractSnapshot } = require('../../scripts/core-dependency.cjs');
  const { pinDevelopmentContracts } = require('../../scripts/desktop-dev.cjs');
  const { root, core, options } = fixture(t);
  fs.writeFileSync(path.join(core, 'contracts', 'api.ts'), 'export const value="running-local";\n');
  const config = { root, env: { PUDDING_CORE_DIR: core } };
  pinDevelopmentContracts(config);
  const active = config.env.PUDDING_CONTRACTS_DIR;
  assert.match(active, /[\\/]\.core[\\/]contracts[\\/][a-f0-9]{64}$/);
  const stableStat = fs.statSync(path.join(active, 'api.ts')).mtimeMs;
  const other = path.join(root, 'other-core'); fs.cpSync(core, other, { recursive: true });
  fs.writeFileSync(path.join(other, 'contracts', 'api.ts'), 'export const value="build-or-test";\n');
  const otherSnapshot = prepareContractSnapshot({ root, env: { PUDDING_CORE_DIR: other } });
  assert.notEqual(otherSnapshot.directory, active);
  prepareContracts({ root, env: { PUDDING_CORE_DIR: other } });
  assert.match(fs.readFileSync(path.join(root, 'web/contracts/api.ts'), 'utf8'), /build-or-test/);
  assert.match(fs.readFileSync(path.join(active, 'api.ts'), 'utf8'), /running-local/);
  fs.writeFileSync(path.join(core, 'contracts', 'api.ts'), 'export const value="next-launch";\n');
  const next = prepareContractSnapshot(options);
  assert.notEqual(next.directory, active);
  assert.equal(selectedContractSnapshot({ root, env: config.env }).directory, active);
  assert.equal(fs.statSync(path.join(active, 'api.ts')).mtimeMs, stableStat);
  assert.match(fs.readFileSync(path.join(active, 'api.ts'), 'utf8'), /running-local/);
});

test('snapshot publication is complete, repeatable and does not mutate a prior snapshot on missing input', t => {
  const { prepareContractSnapshot, readContractSnapshot } = require('../../scripts/core-dependency.cjs');
  const { core, options } = fixture(t);
  const first = prepareContractSnapshot(options);
  const before = fs.statSync(path.join(first.directory, 'api.ts')).mtimeMs;
  assert.deepEqual(prepareContractSnapshot(options), first);
  assert.equal(fs.statSync(path.join(first.directory, 'api.ts')).mtimeMs, before);
  fs.writeFileSync(path.join(core, 'contracts/api.ts'), 'changed');
  fs.unlinkSync(path.join(core, 'contracts/events.ts'));
  assert.throws(() => prepareContractSnapshot(options), /ENOENT/);
  assert.match(fs.readFileSync(path.join(first.directory, 'api.ts'), 'utf8'), /export/);
  fs.writeFileSync(path.join(first.directory, 'api.ts'), 'tampered');
  assert.throws(() => readContractSnapshot(first.directory), /Invalid Core contract snapshot/);
});

test('Electron uses the pinned snapshot even when the shared export is overwritten', t => {
  const { prepareContractSnapshot } = require('../../scripts/core-dependency.cjs');
  const { root, core, options } = fixture(t);
  const snapshot = prepareContractSnapshot(options);
  fs.writeFileSync(path.join(core, 'contracts/runtime.json'), '{"protocolVersion":99}');
  prepareContracts(options);
  const loader = path.resolve(__dirname, '../core-contracts.cjs');
  const result = execFileSync(process.execPath, ['-e', `process.stdout.write(String(require(${JSON.stringify(loader)}).loadCoreContract('runtime.json').protocolVersion))`], {
    env: { ...process.env, PUDDING_CONTRACTS_DIR: snapshot.directory, PUDDING_CORE_DIR: core }, encoding: 'utf8',
  });
  assert.equal(result, '2');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'web/contracts/runtime.json'))).protocolVersion, 99);
});

test('typechecking keeps contract paths and incremental caches separate for each selected Core', t => {
  const { prepareContractSnapshot } = require('../../scripts/core-dependency.cjs');
  const { typecheckConfig } = require('../../scripts/web-build.cjs');
  const { root, core, options } = fixture(t);
  const first = prepareContractSnapshot(options);
  const configFile = typecheckConfig(root, first);
  const before = fs.readFileSync(configFile, 'utf8');
  fs.writeFileSync(path.join(core, 'contracts/api.ts'), 'export const different = true;');
  const second = prepareContractSnapshot(options);
  const secondConfig = JSON.parse(fs.readFileSync(typecheckConfig(root, second), 'utf8'));
  const firstConfig = JSON.parse(before);
  assert.deepEqual(firstConfig.compilerOptions.paths['@/contracts/*'], [path.join(first.directory, '*')]);
  assert.deepEqual(secondConfig.compilerOptions.paths['@/contracts/*'], [path.join(second.directory, '*')]);
  assert.notEqual(firstConfig.compilerOptions.tsBuildInfoFile, secondConfig.compilerOptions.tsBuildInfoFile);
  assert.equal(fs.readFileSync(configFile, 'utf8'), before);
});

test('concurrent publishers expose one complete snapshot without partial contract files', async t => {
  const { root, options } = fixture(t);
  const { promisify } = require('node:util');
  const run = promisify(require('node:child_process').execFile);
  const script = path.resolve(__dirname, '../../scripts/core-dependency.cjs');
  const code = `process.stdout.write(JSON.stringify(require(${JSON.stringify(script)}).prepareContractSnapshot(${JSON.stringify(options)})))`;
  const results = await Promise.all(Array.from({ length: 4 }, () => run(process.execPath, ['-e', code])));
  const snapshots = results.map(result => JSON.parse(result.stdout));
  assert.ok(snapshots.every(value => value.directory === snapshots[0].directory));
  assert.equal(fs.readFileSync(path.join(snapshots[0].directory, 'api.ts'), 'utf8'), 'export {};\n');
  assert.deepEqual(fs.readdirSync(path.join(root, '.core/contracts')), [snapshots[0].hash]);
});


test('a completed competing snapshot is validated before accepting a Windows EPERM collision', t => {
  const { prepareContractSnapshot } = require('../../scripts/core-dependency.cjs');
  const { root, options } = fixture(t);
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    rename(from, to); // Another publisher has atomically published the same inputs.
    throw Object.assign(new Error('destination already exists'), { code: 'EPERM' });
  });
  const snapshot = prepareContractSnapshot(options);
  assert.equal(fs.readFileSync(path.join(snapshot.directory, 'api.ts'), 'utf8'), 'export {};\n');
  assert.deepEqual(fs.readdirSync(path.join(root, '.core/contracts')), [snapshot.hash]);
});

test('snapshot publication does not hide a real EPERM with no completed destination', t => {
  const { prepareContractSnapshot } = require('../../scripts/core-dependency.cjs');
  const { root, options } = fixture(t);
  const denied = Object.assign(new Error('access denied'), { code: 'EPERM' });
  t.mock.method(fs, 'renameSync', () => { throw denied; });
  assert.throws(() => prepareContractSnapshot(options), error => error === denied);
  assert.deepEqual(fs.readdirSync(path.join(root, '.core/contracts')), []);
});

test('a Windows publication collision never accepts a corrupt winning snapshot', t => {
  const { prepareContractSnapshot } = require('../../scripts/core-dependency.cjs');
  const { options } = fixture(t);
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    rename(from, to);
    fs.writeFileSync(path.join(to, 'api.ts'), 'corrupt');
    throw Object.assign(new Error('destination already exists'), { code: 'EPERM' });
  });
  assert.throws(() => prepareContractSnapshot(options), /Invalid Core contract snapshot/);
});
