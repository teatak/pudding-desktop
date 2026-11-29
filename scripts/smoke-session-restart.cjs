// Two complete Electron + daemon lifetimes, sharing only disposable disk data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const repo = path.resolve(__dirname, '..');
const output = process.env.PUDDING_SMOKE_OUTPUT || '/tmp/pudding-session-restart';
const counts = {};
const server = http.createServer((req, res) => {
  if (req.url === '/counts') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(counts)); return; }
  const name = req.url.slice(1);
  if (!['a', 'b', 'c', 'd', 'other'].includes(name)) { res.writeHead(404); res.end(); return; }
  counts[name] = (counts[name] || 0) + 1;
  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Cache-Control', 'no-store');
  res.end(`<!doctype html><title>Saved browser ${name}</title><h1>Browser ${name}</h1><input id="draft" value="initial"><p id="cookie"></p><script>document.querySelector('#cookie').textContent=document.cookie</script>`);
});
async function launch(phase, home) {
  const directory = path.join(output, phase);
  fs.mkdirSync(directory, {recursive: true});
  const log = fs.openSync(path.join(directory, 'electron.log'), 'w');
  const child = spawn(path.join(repo, 'web/node_modules/.bin/electron'), ['electron/smoke/workspace-dev-smoke.cjs'], {
    cwd: repo,
    env: {...process.env, PUDDING_SMOKE_SCENARIO:'session-restart', PUDDING_SMOKE_OUTPUT:directory,
      PUDDING_SMOKE_BROWSER_URL:`http://127.0.0.1:${server.address().port}`, PUDDING_SMOKE_RESTORE_HOME:home || ''},
    stdio:['ignore', log, log],
  });
  try {
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
    const report = JSON.parse(fs.readFileSync(path.join(directory, 'result.json'), 'utf8'));
    assert.equal(code, 0, report.error);
    assert.equal(report.passed, true, report.error);
    // The second launch must not attach to the first daemon.
    await assert.rejects(fetch(`http://${report.daemonAddr}/health`, {signal:AbortSignal.timeout(2000)}));
    console.log(`${phase}: ${report.checks.length} checks passed; Electron exited and daemon stopped`);
    return report;
  } finally { fs.closeSync(log); }
}
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let fixtureHome;
  try {
    const saved = await launch('save');
    fixtureHome = saved.fixtureHome;
    for (const key of Object.keys(counts)) delete counts[key];
    const restored = await launch('restore', saved.fixtureHome);
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({passed:true, checks:[...saved.checks,...restored.checks], counts, save:saved, restore:restored}, null, 2));
  } finally {
    server.close();
    if (fixtureHome) fs.rmSync(fixtureHome, {recursive:true,force:true});
  }
})().catch(error => { console.error(error); process.exitCode=1; });
