// Synthetic credentials only. Uses the real OS encryption backend in a temp home.
const { app, safeStorage } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PluginCredentialBridge } = require('../plugin-credential-bridge.cjs');

(async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'pudding-native-credentials-'));
  app.setPath('userData', home);
  await app.whenReady();
  const bridge = new PluginCredentialBridge({ home, safeStorage });
  try {
    const call = async (operation, data) => {
      const d = JSON.parse(await fs.readFile(bridge.file, 'utf8'));
      const response = await fetch(`${d.url}/${operation}`, { method: 'POST', headers: { Authorization: `Bearer ${d.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ data }) });
      assert.equal(response.status, 200, 'OS credential storage must be available');
      return (await response.json()).data;
    };
    await bridge.start();
    const original = Buffer.from(JSON.stringify({ owner: 'synthetic', data: { sid: 'synthetic-session-credential' } })).toString('base64');
    const encrypted = await call('seal', original);
    assert.notEqual(encrypted, original);
    await bridge.stop();
    await bridge.start();
    assert.equal(await call('open', encrypted), original);
    console.log('PASS: native OS credential encryption and bridge restart');
  } finally {
    await bridge.stop();
    await fs.rm(home, { recursive: true, force: true });
  }
})().then(() => app.exit(0), (error) => { console.error(error.message); app.exit(1); });
