// Source Electron UI only: no daemon, Store request or installed app data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, nativeTheme } = require('electron');
const { attachStoreUpdateStatus } = require('../store-update-window.cjs');
const { nativeText } = require('../native-i18n.cjs');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-store-progress-ui-'));
app.setPath('userData', path.join(output, 'user-data'));
const painted = window => window.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
const expected = {
  confirming: 'storeConfirmingTitle', downloading: 'storeDownloadingTitle', installing: 'storeInstallingTitle',
  processing: 'storeProcessingTitle', restoring: 'storeRestoringTitle',
};
async function snapshot(window) {
  return window.webContents.executeJavaScript(`(() => {
    const body = getComputedStyle(document.body), bar = document.getElementById('progress');
    return { title: document.getElementById('status').textContent, message: document.getElementById('message').textContent,
      percent: document.getElementById('percent').textContent, value: bar.hasAttribute('value') ? bar.value : null,
      delayed: !document.getElementById('waiting').hidden, hint: document.getElementById('waiting').textContent,
      color: body.color, background: body.backgroundColor, buttons: document.querySelectorAll('button').length,
      overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight };
  })()`);
}
async function run() {
  console.log('Store progress UI report: ' + output);
  const results = [];
  for (const locale of ['zh-CN', 'zh-TW', 'en']) {
    for (const theme of ['light', 'dark']) {
      nativeTheme.themeSource = theme;
      const window = new BrowserWindow({ width: 500, height: 280, useContentSize: true, resizable: false, show: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
      window.setMenuBarVisibility(false);
      let delayed;
      const controller = attachStoreUpdateStatus(window, key => nativeText(locale, key), {
        locale, setTimeoutFn: callback => { delayed = callback; return {}; }, clearTimeoutFn: () => {},
      });
      await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
      const states = [
        ['confirming', null, () => controller.show('confirming')],
        ['downloading', 50, () => controller.progress({ state: 'Downloading', percent: 40 })],
        ['confirming', null, () => controller.progress({ state: 'Downloading', percent: 80 })],
        ['installing', 50, () => controller.progress({ state: 'Deploying', percent: 90 })],
        ['processing', null, () => controller.progress({ state: 'Completed', percent: 100 })],
        ['restoring', null, () => controller.show('restoring')],
      ];
      for (const [stage, percent, apply] of states) {
        apply(); await painted(window);
        const state = await snapshot(window);
        assert.equal(state.title, nativeText(locale, expected[stage]));
        assert.equal(state.value, percent);
        assert.equal(state.percent, percent === null ? '' : `${percent}%`);
        assert.equal(state.buttons, 0); assert.equal(state.overflow, false);
        assert.equal(state.color, theme === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)');
        assert.notEqual(state.background, state.color);
        results.push({ locale, theme, stage, ...state });
        if (stage === 'installing') fs.writeFileSync(path.join(output, `${locale}-${theme}-installing.png`), (await window.webContents.capturePage()).toPNG());
      }
      controller.show('confirming'); delayed(); await painted(window);
      const state = await snapshot(window);
      assert.equal(state.delayed, true); assert.equal(state.hint, nativeText(locale, 'storeWaitingMessage'));
      assert.equal(state.overflow, false);
      fs.writeFileSync(path.join(output, `${locale}-${theme}-waiting.png`), (await window.webContents.capturePage()).toPNG());
      window.destroy();
    }
  }
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, results }, null, 2));
  console.log('PASS all three languages, light/dark, real progress, waiting, recovery and no clipping');
}
app.on('window-all-closed', () => {});
app.whenReady().then(run).then(() => app.quit()).catch(error => { fs.writeFileSync(path.join(output, 'failure.txt'), error.stack); console.error(error); app.exit(1); });
