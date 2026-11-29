// Shared SSH transport for Windows builds and development startup.
const assert = require('node:assert/strict');

function windowsPath(value) {
  assert.ok(typeof value === 'string' && /^[A-Za-z]:\/(?:[A-Za-z0-9_. -]+\/)+[A-Za-z0-9_. -]+$/.test(value), 'use an absolute Windows path with forward slashes, below a dedicated directory');
  assert.ok(!value.split('/').some(part => part === '.' || part === '..' || /[. ]$/.test(part)), 'unsafe Windows path');
  return value;
}
function sshArgs(config) {
  return ['-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes',
    '-o',`UserKnownHostsFile=${config.knownHostsFile}`,'-o','ConnectTimeout=10',
    '-o','ServerAliveInterval=15','-o','ServerAliveCountMax=3','-i',config.identityFile];
}
function quotePS(value) { return "'" + value.replaceAll("'", "''") + "'"; }
function psCommand(config, script) {
  const prelude = "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);\n";
  const command = `"${config.powershell}" -NoLogo -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(prelude + script,'utf16le').toString('base64')}`;
  assert.ok(command.length < 8000, 'Windows cmd.exe command limit: transfer long scripts as files');
  return command;
}
module.exports = {windowsPath, sshArgs, quotePS, psCommand};
