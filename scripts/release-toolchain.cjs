// Select an installed Node 24 for release Make targets and all their subprocesses.
// Do not install runtimes or modify the user's shell configuration.
const path = require('node:path');
const {spawnSync} = require('node:child_process');

function nodeVersion(executable) {
  const result = spawnSync(executable, ['-p', 'process.versions.node'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000,
  });
  return result.status === 0 ? result.stdout.trim() : '';
}

function releaseToolchain({env = process.env, platform = process.platform, executable = process.execPath, versionOf = nodeVersion} = {}) {
  const explicit = env.PUDDING_RELEASE_NODE;
  const candidates = explicit ? [path.resolve(explicit)] : [executable,
    ...(platform === 'darwin' ? ['/opt/homebrew/opt/node@24/bin/node', '/usr/local/opt/node@24/bin/node'] : [])];
  for (const node of new Set(candidates)) {
    if (versionOf(node).split('.')[0] === '24') {
      return {node, PATH: [path.dirname(node), env.PATH].filter(Boolean).join(path.delimiter)};
    }
  }
  throw new Error('Release commands require an installed Node.js 24. Set PUDDING_RELEASE_NODE to its node executable; an explicit selection must use version 24.');
}

if (require.main === module) {
  try { console.log(releaseToolchain().PATH); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = {releaseToolchain};
