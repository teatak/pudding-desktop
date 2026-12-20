const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { EventEmitter } = require('node:events');
const { resolveDevConfig, assertPortsAvailable, prepareDevelopment, buildDevelopmentRemoteWeb, runDevelopment } = require('../../scripts/desktop-dev.cjs');

function fixture(t, overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-dev-launch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = resolveDevConfig({ root, homedir: path.join(root, 'user'), platform: 'darwin', env: overrides });
  return config;
}

test('signed Mac development grants WebAuthn access only to its own main executable', t => {
  const identity='Developer ID Application: Example (ABCDEFGHIJ)';
  const config=fixture(t,{PUDDING_DEV_WEBAUTHN_IDENTITY:identity});
  const profile=path.join(config.root,'development.provisionprofile');
  config.env.PUDDING_DEV_WEBAUTHN_PROFILE=profile;
  fs.writeFileSync(profile,'signed profile fixture');
  const contents=path.join(config.root,'web/node_modules/electron/dist/Electron.app/Contents');
  fs.mkdirSync(contents,{recursive:true});
  const calls=[];
  prepareDevelopment(config,(file,args)=>calls.push({file,args}),()=>({
    Platform:['OSX'],TeamIdentifier:['ABCDEFGHIJ'],ExpirationDate:'2099-01-01T00:00:00Z',
    Entitlements:{'com.apple.application-identifier':'ABCDEFGHIJ.com.teatak.pudding.dev','keychain-access-groups':['ABCDEFGHIJ.*']},
  }));
  assert.equal(fs.readFileSync(path.join(contents,'embedded.provisionprofile'),'utf8'),'signed profile fixture');
  const signing=calls.filter(call=>call.file==='codesign');
  assert.equal(signing.length,3); // daemon, nested bundle, main executable
  assert.ok(signing[1].args.includes('--deep'));
  assert.equal(signing[2].args.includes('--deep'),false);
  const file=signing[2].args[signing[2].args.indexOf('--entitlements')+1];
  assert.match(fs.readFileSync(file,'utf8'),/ABCDEFGHIJ\.com\.teatak\.pudding\.dev\.webauthn/);
  assert.ok(signing[2].args.includes('com.teatak.pudding.dev'));
  assert.ok(calls.some(call=>call.file==='/usr/bin/plutil' && call.args.includes('CFBundleIdentifier') && call.args.includes('com.teatak.pudding.dev')));
  config.env.PUDDING_DEV_WEBAUTHN_IDENTITY='';
  prepareDevelopment(config,()=>{});
  assert.equal(fs.existsSync(path.join(contents,'embedded.provisionprofile')),false);
});

test('missing WebAuthn profile fails before builds or signature mutations',t=>{
  const config=fixture(t,{PUDDING_DEV_WEBAUTHN_IDENTITY:'Developer ID Application: Example (ABCDEFGHIJ)'});
  const calls=[];
  assert.throws(()=>prepareDevelopment(config,(...call)=>calls.push(call)),/PUDDING_DEV_WEBAUTHN_PROFILE/);
  assert.deepEqual(calls,[]);
});

test('default development preserves ports and does not replace Electron default userData', t => {
  const config = fixture(t);
  assert.equal(config.daemonPort, 9679);
  assert.equal(config.vitePort, 5174);
  assert.equal(config.env.PUDDING_ELECTRON_USER_DATA_DIR, undefined);
  assert.equal(config.registerOAuth, true);
  assert.equal(config.env.PUDDING_API_BASE, 'http://127.0.0.1:9679');
});

test('local Mac signing configuration persists without overriding explicit environment', t => {
  const base=fixture(t), identity='Developer ID Application: Example (ABCDEFGHIJ)';
  const file=path.join(base.root,'.pudding-dev.local.json');
  fs.writeFileSync(file,JSON.stringify({webAuthnIdentity:identity,macTeamID:'ABCDEFGHIJ',webAuthnProfile:'/profiles/dev.provisionprofile'}));
  const inherited=resolveDevConfig({...base,env:{}});
  assert.equal(inherited.env.PUDDING_DEV_WEBAUTHN_IDENTITY,identity);
  assert.equal(inherited.env.PUDDING_MAC_TEAM_ID,'ABCDEFGHIJ');
  assert.equal(inherited.env.PUDDING_DEV_WEBAUTHN_PROFILE,'/profiles/dev.provisionprofile');
  assert.equal(resolveDevConfig({...base,env:{PUDDING_DEV_WEBAUTHN_PROFILE:'/override/profile'}}).env.PUDDING_DEV_WEBAUTHN_PROFILE,'/override/profile');
  assert.equal(resolveDevConfig({...base,env:{PUDDING_DEV_WEBAUTHN_IDENTITY:''}}).env.PUDDING_DEV_WEBAUTHN_IDENTITY,'');
  assert.equal(resolveDevConfig({...base,platform:'win32',env:{}}).env.PUDDING_DEV_WEBAUTHN_IDENTITY,undefined);
  fs.writeFileSync(file,JSON.stringify({webAuthnIdentity:42}));
  assert.throws(()=>resolveDevConfig({...base,env:{}}),/only string/);
});

test('isolated launch requires separate data and aligns every API consumer', t => {
  const base = fixture(t);
  assert.throws(() => resolveDevConfig({ ...base, env: { PUDDING_DAEMON_ADDR: '127.0.0.1:19679' } }), /PUDDING_HOME/);
  const config = resolveDevConfig({ ...base, env: {
    PUDDING_HOME: path.join(base.root, 'isolated-home'),
    PUDDING_ELECTRON_USER_DATA_DIR: path.join(base.root, 'isolated-electron'),
    PUDDING_DAEMON_ADDR: '127.0.0.1:19679',
    PUDDING_DEV_URL: 'http://127.0.0.1:15174',
    PUDDING_CORE_DIR: '/explicit/core-worktree',
  } });
  for (const name of ['PUDDING_API_BASE', 'PUDDING_DAEMON_URL', 'VITE_PUDDING_API_BASE']) {
    assert.equal(config.env[name], 'http://127.0.0.1:19679');
  }
  assert.equal(config.env.PUDDING_CORE_DIR, '/explicit/core-worktree');
  assert.equal(config.registerOAuth, false);
  assert.equal(config.env.PUDDING_DEV_REGISTER_OAUTH, '0');
});

test('invalid endpoints, inherited API overrides and foreign output paths fail closed', t => {
  const base = fixture(t);
  for (const env of [
    { PUDDING_DAEMON_ADDR: '0.0.0.0:9679' },
    { PUDDING_DEV_URL: 'https://example.com:5174' },
    { PUDDING_DEV_URL: 'http://127.0.0.1:9679' },
    { PUDDING_API_BASE: 'http://127.0.0.1:9669' },
    { VITE_PUDDING_API_BASE: 'http://127.0.0.1:9669' },
    { PUDDING_DAEMON_BIN: '/another-checkout/bin/puddingd' },
    { PUDDING_PACKAGING_PIPELINE: '1' },
    { PUDDING_HOME: path.join(base.homedir, '.pudding'), PUDDING_ELECTRON_USER_DATA_DIR: path.join(base.root, 'electron') },
  ]) assert.throws(() => resolveDevConfig({ ...base, env }));
});

test('Windows config uses exe output and only Windows build steps', t => {
  const base = fixture(t);
  const config = resolveDevConfig({ ...base, platform: 'win32', arch: 'x64', env: {} });
  assert.ok(config.daemonBin.endsWith('puddingd.exe'));
  assert.equal(config.env.GOOS, 'windows');
  assert.equal(config.env.GOARCH, 'amd64');
  assert.equal(config.env.PUDDING_LANGUAGE_SERVER_GOARCH, 'amd64');
  const calls = [];
  prepareDevelopment(config, (file, args, options) => calls.push({ file, args, options }));
  assert.equal(calls.length, 4);
  assert.ok(calls[0].args.includes('language-servers-ready'));
  assert.ok(calls[1].args.includes(`DAEMON_OUT=${config.daemonBin}`));
  assert.ok(calls.every(call => !['codesign', 'swift', 'bash'].includes(call.file)));
});

test('Windows dev always prepares Live audio and respects the separate MXC opt-out', t => {
  const base = fixture(t);
  for (const arch of ['x64', 'arm64']) {
    for (const env of [{}, { PUDDING_WINDOWS_COMMAND_SANDBOX: '1' }, { PUDDING_WINDOWS_COMMAND_SANDBOX: '0' }]) {
      const config = resolveDevConfig({ ...base, platform: 'win32', arch, env });
      const destinations = [];
      const audio = [];
      prepareDevelopment(config, (_, args) => {
        if (path.basename(args[0]) === 'prepare-windows-mxc.cjs') destinations.push(args.slice(1));
        if (path.basename(args[0]) === 'prepare-windows-onnx.cjs') audio.push(args.slice(1));
      });
      assert.deepEqual(audio, [[path.dirname(config.daemonBin), arch]]);
      assert.deepEqual(destinations, env.PUDDING_WINDOWS_COMMAND_SANDBOX === '0' ? [] : [[path.dirname(config.daemonBin), arch]]);
    }
  }
});

test('Windows ARM64 launcher derives the same architecture for daemon and language servers', t => {
  const base = fixture(t);
  const config = resolveDevConfig({ ...base, platform: 'win32', arch: 'arm64', env: {} });
  assert.equal(config.env.GOOS, 'windows');
  assert.equal(config.env.GOARCH, 'arm64');
  assert.equal(config.env.PUDDING_LANGUAGE_SERVER_GOARCH, 'arm64');
  assert.throws(() => resolveDevConfig({ ...base, platform: 'win32', arch: 'arm64', env: { GOARCH: 'amd64' } }), /Windows arm64/);
});

test('Windows launcher rejects unsupported Node architectures and mismatched Go targets', t => {
  const base = fixture(t);
  for (const arch of ['ia32', 'arm', 'unknown']) {
    assert.throws(() => resolveDevConfig({ ...base, platform: 'win32', arch, env: {} }), /x64 or ARM64 Node.js/);
  }
  for (const env of [{ GOARCH: 'arm64' }, { GOOS: 'darwin' }, { PUDDING_LANGUAGE_SERVER_GOARCH: 'arm64' }]) {
    assert.throws(() => resolveDevConfig({ ...base, platform: 'win32', arch: 'x64', env }), /Windows x64/);
  }
});

async function listen(t) {
  const server = net.createServer(socket => socket.end('still-owned'));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return server.address().port;
}

test('occupied ports abort before preparation and never terminate the listener', async t => {
  const config = fixture(t);
  config.daemonPort = await listen(t);
  let prepared = false;
  await assert.rejects(runDevelopment(config, { prepare: () => { prepared = true; } }), /already in use/);
  assert.equal(prepared, false);
  await assert.rejects(assertPortsAvailable(config), /already in use/);
});

function childFixture(ipc = false) {
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.kills = [];
  child.finish = (code = 0, signal = null) => {
    child.exitCode = code; child.signalCode = signal; child.emit('exit', code, signal);
  };
  child.connected = ipc;
  child.disconnect = () => {
    assert.equal(child.connected, true);
    child.connected = false;
    child.disconnected = true;
    queueMicrotask(() => child.finish());
  };
  child.kill = signal => { child.kills.push(signal); queueMicrotask(() => child.finish(null, signal)); return true; };
  return child;
}

test('normal exit closes only the owned Vite and never signals exited Electron', async t => {
  const config = fixture(t);
  const vite = childFixture(), electron = childFixture(true), calls = [];
  const signals = new EventEmitter();
  await runDevelopment(config, {
    checkPorts: async () => {}, prepare: () => {}, pinContracts: () => {}, buildRemoteWeb: () => {}, waitForVite: async () => {}, signals,
    electronPath: '/isolated/electron',
    spawn: (file, args, opts) => {
      calls.push({ file, args, opts });
      if (calls.length === 1) return vite;
      queueMicrotask(() => electron.finish()); return electron;
    },
  });
  assert.deepEqual(vite.kills, ['SIGTERM']);
  assert.deepEqual(electron.kills, []);
  assert.equal(calls[0].file, process.execPath);
  assert.ok(calls[0].args.includes('--strictPort'));
  assert.equal(calls[0].opts.windowsHide, true);
  assert.equal(calls[1].opts.windowsHide, false, 'Electron must show its Windows GUI');
  assert.equal(calls[1].opts.stdio[0], 'ignore');
  assert.equal(calls[1].opts.stdio[3], 'ipc', 'dedicated lifetime channel, independent of console stdin');
  assert.equal(signals.listenerCount('SIGINT'), 0);
});

test('launcher interruption requests graceful Electron exit by disconnecting IPC', async t => {
  const config = fixture(t), signals = new EventEmitter();
  const vite = childFixture(), electron = childFixture(true);
  let count = 0;
  await runDevelopment(config, {
    checkPorts: async () => {}, prepare: () => {}, pinContracts: () => {}, buildRemoteWeb: () => {}, waitForVite: async () => {}, signals,
    electronPath: '/isolated/electron',
    spawn: () => {
      if (++count === 1) return vite;
      queueMicrotask(() => signals.emit('SIGINT')); return electron;
    },
  });
  assert.equal(electron.disconnected, true);
  assert.deepEqual(electron.kills, []);
  assert.deepEqual(vite.kills, ['SIGTERM']);
});

test('Vite startup failure prevents Electron launch and cleans up owned children', async t => {
  const config = fixture(t), vite = childFixture(); let count = 0;
  await assert.rejects(runDevelopment(config, {
    checkPorts: async () => {}, prepare: () => {}, pinContracts: () => {}, buildRemoteWeb: () => {}, signals: new EventEmitter(),
    electronPath: '/isolated/electron', waitForVite: async () => { throw new Error('Vite unavailable'); },
    spawn: () => { count++; return vite; },
  }), /Vite unavailable/);
  assert.equal(count, 1);
  assert.deepEqual(vite.kills, ['SIGTERM']);
});

test('development launcher builds remote web assets with pinned contracts before starting Vite and Electron', async t => {
  const config = fixture(t);
  const order = [];
  const vite = childFixture(), electron = childFixture(true);
  let count = 0;
  await runDevelopment(config, {
    checkPorts: async () => {},
    prepare: () => { order.push('prepare'); },
    pinContracts: current => { current.env.PUDDING_CONTRACTS_DIR = '/pinned/contracts'; order.push('pinContracts'); },
    buildRemoteWeb: current => {
      order.push(`buildRemoteWeb:${current.env.PUDDING_CONTRACTS_DIR}`);
      const calls = [];
      buildDevelopmentRemoteWeb(current, (file, args, options) => calls.push({ file, args, options }));
      assert.equal(calls.length, 1);
      assert.equal(calls[0].file, process.execPath);
      assert.deepEqual(calls[0].args, [path.join(config.root, 'web', 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--mode', 'remote', '--logLevel', 'warn']);
      assert.equal(calls[0].options.cwd, path.join(config.root, 'web'));
      assert.equal(calls[0].options.env.PUDDING_CONTRACTS_DIR, '/pinned/contracts');
    },
    waitForVite: async () => {},
    signals: new EventEmitter(),
    electronPath: '/isolated/electron',
    spawn: () => {
      order.push(++count === 1 ? 'spawn:vite' : 'spawn:electron');
      if (count === 2) queueMicrotask(() => electron.finish());
      return count === 1 ? vite : electron;
    },
  });
  assert.deepEqual(order, ['prepare', 'pinContracts', 'buildRemoteWeb:/pinned/contracts', 'spawn:vite', 'spawn:electron']);
});
