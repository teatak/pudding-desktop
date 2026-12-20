#!/usr/bin/env node
// One owner for a dev Electron/Vite pair. Never discover or stop foreign PIDs.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');
const {webAuthnEntitlements,signingTeam,readProvisioningProfile,validateWebAuthnProfile}=require('../packaging/macos-webauthn.cjs');

function resolveDevConfig({ root = path.resolve(__dirname, '..'), env = process.env, platform = process.platform, arch = process.arch, homedir = os.homedir() } = {}) {
  const localFile = path.join(root, '.pudding-dev.local.json');
  if (platform === 'darwin' && fs.existsSync(localFile)) {
    const local = JSON.parse(fs.readFileSync(localFile, 'utf8'));
    if (!local || Array.isArray(local) || typeof local !== 'object' ||
        Object.entries(local).some(([key,value]) => !['webAuthnIdentity','macTeamID','webAuthnProfile'].includes(key) || typeof value !== 'string')) {
      throw new Error('.pudding-dev.local.json supports only string webAuthnIdentity, macTeamID and webAuthnProfile values');
    }
    env = {...env,
      PUDDING_DEV_WEBAUTHN_IDENTITY:env.PUDDING_DEV_WEBAUTHN_IDENTITY ?? local.webAuthnIdentity ?? '',
      PUDDING_MAC_TEAM_ID:env.PUDDING_MAC_TEAM_ID ?? local.macTeamID ?? '',
      PUDDING_DEV_WEBAUTHN_PROFILE:env.PUDDING_DEV_WEBAUTHN_PROFILE ?? local.webAuthnProfile ?? '',
    };
  }
  if (env.PUDDING_PACKAGING_PIPELINE === '1') throw new Error('Development launcher cannot run a packaging pipeline');
  const daemonAddr = env.PUDDING_DAEMON_ADDR || '127.0.0.1:9679';
  const address = /^127\.0\.0\.1:(\d+)$/.exec(daemonAddr);
  if (!address) throw new Error('PUDDING_DAEMON_ADDR must be 127.0.0.1:<port>');
  const daemonPort = port(address[1]);
  const url = new URL(env.PUDDING_DEV_URL || 'http://127.0.0.1:5174');
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('PUDDING_DEV_URL must be http://127.0.0.1:<port>');
  }
  const vitePort = port(url.port || '80');
  if (daemonPort === vitePort) throw new Error('Vite and daemon must use different ports');
  const apiBase = `http://${daemonAddr}`;
  for (const name of ['PUDDING_API_BASE', 'PUDDING_DAEMON_URL', 'VITE_PUDDING_API_BASE']) {
    if (env[name] && env[name].replace(/\/$/, '') !== apiBase) throw new Error(`${name} conflicts with PUDDING_DAEMON_ADDR`);
  }
  const defaultHome = path.join(homedir, '.pudding-dev');
  const home = path.resolve(env.PUDDING_HOME || defaultHome);
  if (home === path.join(homedir, '.pudding')) throw new Error('Development must not use the release PUDDING_HOME');
  const userData = env.PUDDING_ELECTRON_USER_DATA_DIR ? path.resolve(env.PUDDING_ELECTRON_USER_DATA_DIR) : undefined;
  const isolated = home !== defaultHome || daemonPort !== 9679 || vitePort !== 5174 || !!userData;
  if (isolated && (home === defaultHome || !userData)) {
    throw new Error('Isolated development requires a separate PUDDING_HOME and PUDDING_ELECTRON_USER_DATA_DIR');
  }
  if (isolated && env.PUDDING_DEV_REGISTER_OAUTH === '1') {
    throw new Error('Isolated development must not replace the shared OAuth protocol registration');
  }
  const daemonBin = path.join(root, 'bin', platform === 'win32' ? 'puddingd.exe' : 'puddingd');
  if (env.PUDDING_DAEMON_BIN && path.resolve(env.PUDDING_DAEMON_BIN) !== daemonBin) {
    throw new Error('PUDDING_DAEMON_BIN must belong to this checkout; unset the inherited override');
  }
  const registerOAuth = !isolated && env.PUDDING_DEV_REGISTER_OAUTH !== '0';
  const childEnv = {
    ...env,
    PUDDING_HOME: home,
    PUDDING_DAEMON_BIN: daemonBin,
    PUDDING_DAEMON_ADDR: daemonAddr,
    PUDDING_API_BASE: apiBase,
    PUDDING_DAEMON_URL: apiBase,
    VITE_PUDDING_API_BASE: apiBase,
    PUDDING_DEV_URL: url.origin,
    PUDDING_OAUTH_RETURN_SCHEME: 'pudding-dev',
    PUDDING_DEV_REGISTER_OAUTH: registerOAuth ? '1' : '0',
    PUDDING_DEV_LAUNCHER: '1',
  };
  // An inherited Electron-as-Node setting must not turn the GUI into a CLI.
  delete childEnv.ELECTRON_RUN_AS_NODE;
  if (userData) childEnv.PUDDING_ELECTRON_USER_DATA_DIR = userData;
  if (platform === 'win32') {
    if (!['x64', 'arm64'].includes(arch)) throw new Error('Windows development requires x64 or ARM64 Node.js');
    const goarch = arch === 'x64' ? 'amd64' : 'arm64';
    const targets = { GOOS: 'windows', GOARCH: goarch, PUDDING_LANGUAGE_SERVER_GOOS: 'windows', PUDDING_LANGUAGE_SERVER_GOARCH: goarch };
    for (const [name, value] of Object.entries(targets)) {
      if (env[name] && env[name] !== value) throw new Error(`${name} must be ${value} for Windows ${arch} development`);
      childEnv[name] = value;
    }
  }
  return {
    root, platform, arch, homedir, home, daemonBin, daemonPort, vitePort, registerOAuth,
    logDir: path.resolve(env.PUDDING_DEV_LOG_DIR || path.join(home, 'logs', 'desktop-dev')),
    env: childEnv,
  };
}

function port(value) {
  const result = Number(value);
  if (!Number.isInteger(result) || result < 1 || result > 65535) throw new Error(`Invalid port: ${value}`);
  return result;
}

function assertPortAvailable(portNumber) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', error => reject(new Error(`127.0.0.1:${portNumber} ${error.code === 'EADDRINUSE' ? 'already in use; stop its owner explicitly or select isolated ports' : error.message}`)));
    server.listen({ host: '127.0.0.1', port: portNumber, exclusive: true }, () => server.close(resolve));
  });
}

async function assertPortsAvailable(config) {
  await assertPortAvailable(config.daemonPort);
  await assertPortAvailable(config.vitePort);
}

function runChecked(file, args, options) {
  execFileSync(file, args, { ...options, stdio: 'inherit' });
}

function prepareDevelopment(config, run = runChecked, readProfile = readProvisioningProfile) {
  const { root, env, daemonBin } = config;
  const identity=config.platform==='darwin' ? String(env.PUDDING_DEV_WEBAUTHN_IDENTITY || '').trim() : '';
  const profile=identity && env.PUDDING_DEV_WEBAUTHN_PROFILE;
  let entitlements;
  if (identity) {
    if (!profile || !fs.existsSync(profile)) {
      throw new Error('Touch ID signing requires PUDDING_DEV_WEBAUTHN_PROFILE (or webAuthnProfile in .pudding-dev.local.json): a macOS provisioning profile matching this certificate and com.teatak.pudding.dev');
    }
    const teamID=signingTeam(identity,env.PUDDING_MAC_TEAM_ID || '');
    validateWebAuthnProfile(readProfile(profile),{teamID,appID:'com.teatak.pudding.dev'});
    entitlements=webAuthnEntitlements({identity,appID:'com.teatak.pudding.dev',teamID,outputDir:path.join(root,'dist','packaging')});
  }
  const options = { cwd: root, env };
  const core = path.join(root, 'scripts', 'core-dependency.cjs');
  run(process.execPath, [core, 'run', 'make', 'language-servers-ready'], {
    ...options, env: { ...env, PUDDING_LANGUAGE_SERVER_OUT_DIR: path.join(root, 'bin', 'language-servers') },
  });
  run(process.execPath, [core, 'run', 'make', 'daemon', `DAEMON_OUT=${daemonBin}`, `BUILDTAGS=${env.BUILDTAGS || 'sqlite_fts5 webrtcaec'}`], options);
  if (config.platform === 'win32' && env.PUDDING_WINDOWS_COMMAND_SANDBOX !== '0') {
    run(process.execPath, [path.join(root, 'scripts', 'prepare-windows-mxc.cjs'), path.dirname(daemonBin), config.arch], options);
  }
  if (config.platform === 'win32') {
    run(process.execPath, [path.join(root, 'scripts', 'prepare-windows-onnx.cjs'), path.dirname(daemonBin), config.arch], options);
  }
  if (config.platform === 'darwin') {
    run('codesign', ['--force', '--sign', '-', '--identifier', 'com.teatak.pudding.dev.daemon', daemonBin], options);
    const electronApp = path.join(root, 'web', 'node_modules', 'electron', 'dist', 'Electron.app');
    const icon = path.join(root, 'assets', 'macos', 'AppIcon.icns');
    if (fs.existsSync(icon)) fs.copyFileSync(icon, path.join(electronApp, 'Contents', 'Resources', 'electron.icns'));
    const embeddedProfile=path.join(electronApp,'Contents','embedded.provisionprofile');
    if (profile) fs.copyFileSync(profile,embeddedProfile);
    else fs.rmSync(embeddedProfile,{force:true});
    run('/usr/bin/plutil',['-replace','CFBundleIdentifier','-string','com.teatak.pudding.dev',path.join(electronApp,'Contents','Info.plist')],options);
    run('codesign', ['--force', '--deep', '--sign', identity || '-',
      ...(entitlements ? ['--entitlements',path.join(root,'packaging','macos','entitlements.plist')] : []), electronApp], options);
    if (entitlements) {
      // Give only the browser/main executable access to WebAuthn credentials.
      run('codesign', ['--force','--sign',identity,'--identifier','com.teatak.pudding.dev',
        '--entitlements',entitlements,electronApp],options);
    }
    run('make', ['computer-use-helper-dev'], options);
    if (config.registerOAuth) run(process.execPath, [path.join(root, 'scripts', 'register-dev-oauth-protocol.cjs')], options);
  }
}

function pinDevelopmentContracts(config) {
  const snapshot = require('./core-dependency.cjs').prepareContractSnapshot({ root: config.root, env: config.env });
  config.env.PUDDING_CONTRACTS_DIR = snapshot.directory;
  console.log(`Development Core contracts: ${snapshot.coreDirectory} (${snapshot.hash.slice(0, 12)})`);
}

function buildDevelopmentRemoteWeb(config, run = runChecked) {
  console.log('Building remote web assets...');
  run(
    process.execPath,
    [path.join(config.root, 'web', 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--mode', 'remote', '--logLevel', 'warn'],
    { cwd: path.join(config.root, 'web'), env: config.env },
  );
}

function track(child) {
  const closed = new Promise(resolve => {
    child.once('error', error => resolve({ error }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  return { child, closed };
}

async function stopOwned(owned, ipc) {
  if (!owned || owned.child.exitCode !== null || owned.child.signalCode !== null) return;
  let timer;
  try {
    const stopped = new Promise(resolve => { timer = setTimeout(() => resolve(false), ipc ? 10_000 : 3_000); });
    if (ipc) {
      if (owned.child.connected) owned.child.disconnect();
    }
    else owned.child.kill('SIGTERM');
    if (await Promise.race([owned.closed.then(() => true), stopped])) return;
    owned.child.kill('SIGKILL');
    clearTimeout(timer);
    const forced = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Owned dev process did not exit')), 1_000); });
    await Promise.race([owned.closed, forced]);
  } finally { clearTimeout(timer); }
}

async function waitForVite(config, signal) {
  const deadline = Date.now() + 20_000;
  while (!signal.aborted && Date.now() < deadline) {
    const ready = await new Promise(resolve => {
      const request = http.get(config.env.PUDDING_DEV_URL, { signal, timeout: 500 }, response => {
        response.resume(); resolve(response.statusCode === 200);
      });
      request.on('timeout', () => request.destroy());
      request.on('error', () => resolve(false));
    });
    if (ready) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!signal.aborted) throw new Error(`Vite did not become ready; see ${path.join(config.logDir, 'vite.log')}`);
}

async function runDevelopment(config, dependencies = {}) {
  const checkPorts = dependencies.checkPorts || assertPortsAvailable;
  // Check before builds, downloads, data directories or OAuth registration.
  await checkPorts(config);
  const electronPath = dependencies.electronPath || require(path.join(config.root, 'web', 'node_modules', 'electron'));
  await (dependencies.prepare || prepareDevelopment)(config);
  (dependencies.pinContracts || pinDevelopmentContracts)(config);
  await (dependencies.buildRemoteWeb || buildDevelopmentRemoteWeb)(config);
  await checkPorts(config);
  const start = dependencies.spawn || spawn;
  const signals = dependencies.signals || process;
  const abort = new AbortController();
  const stop = () => abort.abort();
  const interrupted = new Promise(resolve => abort.signal.addEventListener('abort', () => resolve({ interrupted: true }), { once: true }));
  let vite, electron;
  fs.mkdirSync(config.logDir, { recursive: true, mode: 0o700 });
  const logs = [];
  const launch = (name, file, args, cwd, ipc = false) => {
    const fd = fs.openSync(path.join(config.logDir, `${name}.log`), 'a', 0o600);
    logs.push(fd);
    // Windows applies windowsHide to Electron's GUI too. Only hide Vite's console.
    return track(start(file, args, { cwd, env: config.env, windowsHide: !ipc,
      stdio: ipc ? ['ignore', fd, fd, 'ipc'] : ['ignore', fd, fd] }));
  };
  const viteFailure = result => { throw result.error || new Error(`Vite exited unexpectedly (${result.code ?? result.signal}); see ${config.logDir}`); };
  signals.once('SIGINT', stop);
  signals.once('SIGTERM', stop);
  try {
    vite = launch('vite', process.execPath, [path.join(config.root, 'web', 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(config.vitePort), '--strictPort'], path.join(config.root, 'web'));
    await Promise.race([(dependencies.waitForVite || waitForVite)(config, abort.signal), vite.closed.then(viteFailure), interrupted]);
    if (abort.signal.aborted) return;
    // Vite now owns its port. Recheck daemon immediately before Electron starts.
    if (!dependencies.checkPorts) await assertPortAvailable(config.daemonPort);
    electron = launch('electron', electronPath, [path.join(config.root, 'electron', 'main.cjs')], config.root, true);
    const result = await Promise.race([electron.closed, vite.closed.then(viteFailure), interrupted]);
    if (result.error) throw result.error;
    if (!result.interrupted && result.code !== 0) throw new Error(`Electron exited (${result.code ?? result.signal}); see ${config.logDir}`);
  } finally {
    abort.abort();
    signals.off('SIGINT', stop);
    signals.off('SIGTERM', stop);
    try { await stopOwned(electron, true); }
    finally {
      try { await stopOwned(vite, false); }
      finally { for (const fd of logs) fs.closeSync(fd); }
    }
  }
}

async function main(args) {
  if (args.some(arg => arg !== '--check')) throw new Error('usage: node scripts/desktop-dev.cjs [--check]');
  const config = resolveDevConfig();
  console.info(`Desktop dev: ${config.root}\nDaemon: ${config.env.PUDDING_API_BASE}\nVite: ${config.env.PUDDING_DEV_URL}\nHome: ${config.home}\nLogs: ${config.logDir}\nOAuth registration: ${config.registerOAuth ? 'enabled' : 'disabled'}`);
  if (args.includes('--check')) {
    await assertPortsAvailable(config);
    console.info('Configuration and ports are ready; no build or process was started.');
    return;
  }
  await runDevelopment(config);
}

if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { resolveDevConfig, assertPortAvailable, assertPortsAvailable, prepareDevelopment, pinDevelopmentContracts, buildDevelopmentRemoteWeb, runDevelopment };
