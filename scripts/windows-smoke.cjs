// Run from an interactive Windows desktop, after building the current daemon.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { assertPortAvailable } = require('./desktop-dev.cjs');

async function main() {
  assert.equal(process.platform, 'win32', 'Windows smoke requires Windows');
  const scenario = process.argv[2] || 'windows-mvp';
  assert.ok(process.argv.length <= 3 && ['windows-mvp', 'windows-project', 'windows-chrome', 'windows-about', 'windows-widget', 'windows-tray'].includes(scenario), 'usage: windows-smoke.cjs [windows-mvp|windows-project|windows-chrome|windows-about|windows-widget|windows-tray]');
  const root = path.resolve(__dirname, '..');
  require('./core-dependency.cjs').prepareContracts();
  const reportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-windows-results-'));
  console.log(`Windows smoke report: ${reportDir}`);
  const env = {...process.env, PUDDING_SMOKE_SCENARIO: scenario, PUDDING_SMOKE_OUTPUT: reportDir,
    PUDDING_DAEMON_BIN: path.join(root, 'bin/puddingd.exe')};
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.PUDDING_DEV_LAUNCHER;
  let result;
  async function run(output, restoreHome) {
    fs.mkdirSync(output, {recursive: true});
    const log = fs.openSync(path.join(output, 'electron.log'), 'w');
    try {
      const child = spawn(require(path.join(root, 'web/node_modules/electron')), [path.join(root, 'electron/smoke/workspace-dev-smoke.cjs')], {cwd: root, env: {...env, PUDDING_SMOKE_OUTPUT: output, PUDDING_SMOKE_RESTORE_HOME: restoreHome || ''}, stdio: ['ignore', log, log]});
      const exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
      result = JSON.parse(fs.readFileSync(path.join(output, 'result.json'), 'utf8'));
      assert.ok(result.passed, result.error);
      assert.equal(exitCode, 0, `Electron exit code; see ${output}`);
      assert.doesNotMatch(fs.readFileSync(path.join(output, 'electron.log'), 'utf8'), /http: panic serving|uncaught exception origin=/, 'desktop and daemon must not panic');
      assert.match(result.daemonAddr, /^127\.0\.0\.1:\d+$/);
      await assertPortAvailable(Number(result.daemonAddr.split(':')[1]));
      console.log(`PASS ${restoreHome ? 'restored' : 'source'} desktop checks and managed daemon port released`);
    } finally { fs.closeSync(log); }
  }
  try {
    await run(reportDir);
    if (scenario === 'windows-widget') {
      const fixture = result.fixtureHome;
      await run(path.join(reportDir, 'restore'), fixture);
      assert.equal(result.fixtureHome, fixture, 'restart must reuse the isolated canonical database');
    }
  } finally {
    // Chromium and Electron's logger close their Windows handles on exit.
    if (result?.fixtureHome) {
      const fixture = path.resolve(result.fixtureHome);
      assert.equal(path.dirname(fixture).toLowerCase(), path.resolve(os.tmpdir()).toLowerCase());
      assert.match(path.basename(fixture), /^pudding-workspace-smoke-[a-zA-Z0-9]+$/);
      fs.rmSync(fixture, {recursive: true});
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
