const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Exercise the real compiler with the frozen SDK in a disposable directory.
// Never replace the SDK or Core contracts used by an active desktop process.
async function compileWithLegacySDK(request) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-legacy-compiler-'));
  const desktop = path.resolve(__dirname, '../../..');
  const electron = path.join(root, 'electron');
  fs.mkdirSync(electron);
  try {
    const compiler = fs.readFileSync(path.join(desktop, 'electron/widget-build.cjs'), 'utf8');
    // Use the real dependency root: TypeScript resolves symlinks before the
    // compiler's file allowlist checks paths.
    fs.writeFileSync(path.join(electron, 'widget-build.cjs'), compiler.replace(
      'path.resolve(__dirname, "../web")', JSON.stringify(path.join(desktop, 'web')),
    ));
    for (const name of ['core-contracts.cjs', 'widget-ui.cjs']) {
      fs.symlinkSync(path.join(desktop, 'electron', name), path.join(electron, name), 'file');
    }
    const sdk = require('../fixtures/widget-sdk-text-only.cjs');
    fs.writeFileSync(path.join(electron, 'widget-sdk.cjs'), 'module.exports = ' + JSON.stringify(sdk) + ';\n');
    const compilerPath = path.join(electron, 'widget-build.cjs');
    try { return await require(compilerPath).compileWidget(request); }
    finally { delete require.cache[compilerPath]; }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

module.exports = { compileWithLegacySDK };
