const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const projectRoot = path.resolve(__dirname, '..');
const contractFiles = ['icon.ts', 'api.ts', 'events.ts', 'runtime.json', 'studio.ts', 'studio.json', 'widget.json', 'widget.ts', 'plugin.json', 'compatibility.mjs', 'compatibility.d.mts', 'hub.mjs', 'hub.d.mts'];

function git(directory, args) {
  return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function readLock(root = projectRoot) {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'core.lock.json'), 'utf8'));
  if (lock.repository !== 'https://github.com/teatak/pudding-core.git' || !/^[a-f0-9]{40}$/.test(lock.commit)) {
    throw new Error('core.lock.json must specify pudding-core and a full commit SHA');
  }
  return lock;
}

function resolveCore({ root = projectRoot, env = process.env, release = false } = {}) {
  const lock = readLock(root);
  const override = String(env.PUDDING_CORE_DIR || '').trim();
  const directory = override ? path.resolve(root, override) : path.join(root, '.core', 'source');
  if (!override) {
    const initialClone = !fs.existsSync(directory);
    if (initialClone) {
      fs.mkdirSync(path.dirname(directory), { recursive: true });
      execFileSync('git', ['clone', '--no-checkout', lock.repository, directory], { stdio: ['ignore', 'pipe', 'pipe'] });
    }
    const repositoryRoot = git(directory, ['rev-parse', '--show-toplevel']);
    if (fs.realpathSync(repositoryRoot) !== fs.realpathSync(directory)) {
      throw new Error('managed core path must be a repository root; refusing to operate on its parent');
    }
    const head = (() => { try { return git(directory, ['rev-parse', 'HEAD']); } catch { return ''; } })();
    // Only the clone created above may have --no-checkout's empty index.
    // A missing go.mod in an existing checkout is a local deletion.
    if (!initialClone && git(directory, ['status', '--porcelain'])) throw new Error('managed core checkout has local changes; use PUDDING_CORE_DIR for development');
    if (head !== lock.commit || initialClone) {
      try { git(directory, ['cat-file', '-e', `${lock.commit}^{commit}`]); }
      catch { git(directory, ['fetch', 'origin', lock.commit]); }
      git(directory, ['checkout', '--detach', lock.commit]);
    }
  }
  const module = fs.readFileSync(path.join(directory, 'go.mod'), 'utf8');
  if (!/^module github\.com\/teatak\/pudding-core\s*$/m.test(module)) throw new Error('PUDDING_CORE_DIR is not a pudding-core checkout');
  if (release) assertReleaseCore(directory, lock);
  return directory;
}

function assertReleaseCore(directory, lock) {
  if (git(directory, ['rev-parse', 'HEAD']) !== lock.commit) throw new Error('release core revision does not match core.lock.json');
  if (git(directory, ['status', '--porcelain'])) throw new Error('release core checkout must be clean');
}

function prepareContracts(options = {}) {
  const root = options.root || projectRoot;
  const directory = resolveCore(options);
  const target = path.join(root, 'web', 'contracts');
  // Validate all inputs before replacing generated contracts.
  const inputs = contractFiles.map(name => [name, fs.readFileSync(path.join(directory, 'contracts', name))]);
  fs.mkdirSync(target, { recursive: true });
  for (const name of fs.readdirSync(target)) {
    if (!contractFiles.includes(name) && !/^\..+\.[a-f0-9-]+\.tmp$/.test(name)) fs.rmSync(path.join(target, name), { force: true });
  }
  for (const [name, data] of inputs) {
    const output = path.join(target, name);
    if (fs.existsSync(output) && fs.readFileSync(output).equals(data)) continue;
    const temporary = path.join(target, `.${name}.${randomUUID()}.tmp`);
    try { fs.writeFileSync(temporary, data); fs.renameSync(temporary, output); }
    finally { fs.rmSync(temporary, { force: true }); }
  }
  return directory;
}

// Runtime consumers use immutable, atomically published snapshots. The legacy
// web/contracts export remains available for editors, tsc and packaged assets.
function snapshotIdentity(directory, inputs) {
  const digest = createHash('sha256').update(directory + '\0');
  for (const [name, bytes] of inputs) digest.update(name + '\0').update(bytes).update('\0');
  return digest.digest('hex');
}

function readContractSnapshot(directory) {
  directory = fs.realpathSync(directory);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'snapshot.json'), 'utf8'));
  const inputs = contractFiles.map(name => [name, fs.readFileSync(path.join(directory, name))]);
  if (manifest.formatVersion !== 1 || typeof manifest.coreDirectory !== 'string' || manifest.hash !== snapshotIdentity(manifest.coreDirectory, inputs)) {
    throw new Error('Invalid Core contract snapshot: ' + directory);
  }
  return { directory, coreDirectory: manifest.coreDirectory, hash: manifest.hash };
}

function prepareContractSnapshot(options = {}) {
  const root = options.root || projectRoot;
  const coreDirectory = fs.realpathSync(resolveCore(options));
  const inputs = contractFiles.map(name => [name, fs.readFileSync(path.join(coreDirectory, 'contracts', name))]);
  const hash = snapshotIdentity(coreDirectory, inputs);
  const parent = path.join(root, '.core', 'contracts');
  const directory = path.join(parent, hash);
  if (fs.existsSync(directory)) return readContractSnapshot(directory);
  fs.mkdirSync(parent, { recursive: true });
  const staging = fs.mkdtempSync(path.join(parent, '.snapshot-'));
  try {
    for (const [name, bytes] of inputs) fs.writeFileSync(path.join(staging, name), bytes);
    fs.writeFileSync(path.join(staging, 'snapshot.json'), JSON.stringify({ formatVersion: 1, coreDirectory, hash }) + '\n');
    try { fs.renameSync(staging, directory); }
    catch (error) {
      // Windows reports EPERM when another publisher wins the directory rename.
      // Accept a collision only after validating the complete expected snapshot;
      // permission errors and incomplete/corrupt destinations must still fail.
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code) || !fs.existsSync(directory)) throw error;
      const existing = readContractSnapshot(directory);
      if (existing.hash !== hash || existing.coreDirectory !== coreDirectory) throw error;
    }
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
  return readContractSnapshot(directory);
}

function selectedContractSnapshot(options = {}) {
  const env = options.env || process.env;
  const pinned = env.PUDDING_CONTRACTS_DIR;
  const release = options.release || env.PUDDING_PACKAGING_PIPELINE === '1';
  return pinned && !release
    ? readContractSnapshot(path.resolve(pinned))
    : prepareContractSnapshot({ ...options, release });
}

function main(args) {
  const [command, ...rest] = args;
  const release = rest.includes('--release') || process.env.PUDDING_PACKAGING_PIPELINE === '1';
  if (command === 'path') { process.stdout.write(resolveCore({ release }) + '\n'); return; }
  if (command === 'snapshot') { process.stdout.write(prepareContractSnapshot({ release }).directory + '\n'); return; }
  if (command === 'prepare') { prepareContracts({ release }); return; }
  if (command === 'run' && rest.length) {
    const directory = prepareContracts({ release });
    const result = spawnSync(rest[0], rest.slice(1), { cwd: directory, env: process.env, stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
    return;
  }
  throw new Error('usage: core-dependency.cjs <path [--release]|snapshot [--release]|prepare [--release]|run command ...args>');
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`Core dependency: ${error.message}`); process.exitCode = 1; }
}
module.exports = { readLock, resolveCore, prepareContracts, assertReleaseCore, prepareContractSnapshot, readContractSnapshot, selectedContractSnapshot };
