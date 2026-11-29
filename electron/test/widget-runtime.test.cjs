const test = require('node:test');
const assert = require('node:assert/strict');
const { installCommand, runtimeLock } = require('../../scripts/widget-runtime.cjs');

for (const arch of ['x64', 'arm64']) {
  test(`Windows ${arch} runtime installs locked native dependencies via npm.cmd`, () => {
    const install = installCommand(arch, 'win32');
    assert.equal(install.command, 'cmd.exe');
    assert.deepEqual(install.args, ['/d', '/s', '/c', `npm.cmd ci --ignore-scripts --no-audit --no-fund --omit=dev --os=win32 --cpu=${arch}`]);
  });
  test(`macOS ${arch} runtime keeps direct npm execution`, () => {
    const install = installCommand(arch, 'darwin');
    assert.equal(install.command, 'npm');
    assert.ok(install.args.includes('--os=darwin'));
    assert.ok(install.args.includes(`--cpu=${arch}`));
  });
}

test('runtime architecture is validated before shell execution', () => {
  assert.throws(() => installCommand('x64 & echo unsafe', 'win32'), /Unsupported/);
});

test('shipped Widget closure includes patched source maps but excludes development CLIs', () => {
  const source = require('../../web/package-lock.json');
  const lock = runtimeLock(source);
  assert.equal(lock.packages['node_modules/source-map-js'].version, source.packages['node_modules/source-map-js'].version);
  assert.equal(lock.packages['node_modules/source-map-js'].dev, false);
  assert.equal(lock.packages['node_modules/dompurify'].version, source.packages['node_modules/dompurify'].version);
  assert.equal(lock.packages['node_modules/dompurify'].dev, false);
  for (const name of ['shadcn', 'express', 'proxy-addr', '@modelcontextprotocol/sdk', 'braces', 'micromatch', 'fast-glob', 'ts-morph', 'http-cache-semantics', 'sprintf-js']) {
    assert.ok(!Object.keys(lock.packages).some(key => key.endsWith(`/node_modules/${name}`) || key === `node_modules/${name}`), `${name} must not ship in Widget runtime`);
  }
});

test('security fixes remain locked and shadcn is only a build-time CSS/CLI dependency', () => {
  const metadata = require('../../web/package.json');
  const lock = require('../../web/package-lock.json');
  const {gte} = require('semver');
  for (const [name, minimum] of Object.entries({seroval:'1.6.3', 'source-map-js':'1.2.2', 'proxy-addr':'2.0.8', '@modelcontextprotocol/sdk':'1.31.0', 'postcss-selector-parser':'7.1.6'})) {
    assert.ok(gte(lock.packages[`node_modules/${name}`].version, minimum), `${name} must include its security fix`);
  }
  assert.equal(metadata.dependencies.shadcn, undefined);
  assert.ok(metadata.devDependencies.shadcn);
  assert.equal(lock.packages['node_modules/shadcn'].dev, true);
});
