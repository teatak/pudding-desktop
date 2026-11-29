const assert = require('node:assert/strict');

// Build tools run on the host. Only the Go/C compiler and bundled runtimes target ARM64.
function windowsBuildTarget(arch, env = process.env, hostArch = process.arch) {
  assert.ok(['x64','arm64'].includes(arch), 'unsupported Windows target');
  const crossCompile = hostArch !== arch;
  assert.ok(!crossCompile || (hostArch === 'x64' && arch === 'arm64'), 'Windows cross-compilation supports x64 hosts targeting ARM64');
  return {hostArch, targetArch: arch, crossCompile,
    testEnv: crossCompile ? {...env, GOARCH: 'amd64', CC: 'gcc', CXX: 'g++'} : env};
}
module.exports = {windowsBuildTarget};
