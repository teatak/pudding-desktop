const assert = require('node:assert/strict');
const path = require('node:path');
const { app, Menu } = require('electron');
const { normalizeNativeLocale } = require('../native-i18n.cjs');

module.exports = async ({ js, waitFor, click, check, screenshot, window }) => {
  if (process.platform === 'darwin') {
    assert.equal(process.execPath, path.resolve(__dirname, '../../web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  }
  assert.ok(window.webContents.getURL().startsWith(process.env.PUDDING_DEV_URL));
  // Read the actual OS preference once, then use the existing locale override to
  // simulate changes without modifying the user's system language.
  delete process.env.PUDDING_LOCALE;
  assert.equal(await js('window.puddingElectronDesktop.getSystemLocale()'), normalizeNativeLocale(app.getPreferredSystemLanguages()[0] || app.getLocale()));
  process.env.PUDDING_LOCALE = 'zh-CN';
  await js("import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{view:'settings'}}))");
  await waitFor(() => js('!!document.querySelector("#pudding-interface-language")'), 'language setting');
  const expectLabel = label => waitFor(() => js(`document.querySelector('#pudding-interface-language')?.textContent === ${JSON.stringify(label)}`), label);
  const select = async label => {
    await click('#pudding-interface-language');
    await waitFor(() => js(`Array.from(document.querySelectorAll('[role="option"]')).some(el=>el.textContent===${JSON.stringify(label)})`), 'language option');
    await js(`Array.from(document.querySelectorAll('[role="option"]')).find(el=>el.textContent===${JSON.stringify(label)}).id='locale-smoke-option'`);
    await click('#locale-smoke-option');
    await waitFor(() => js("getComputedStyle(document.body).pointerEvents !== 'none' && !document.querySelector('[role=\"listbox\"]')"), 'language dropdown closed');
  };
  await expectLabel('自动检测');
  await select('English');
  await expectLabel('English');
  await waitFor(() => Menu.getApplicationMenu().getMenuItemById('app-zoom-reset').label === 'Actual Size', 'English native menu');
  await select('Auto-detect');
  await expectLabel('自动检测');
  await waitFor(() => Menu.getApplicationMenu().getMenuItemById('app-zoom-reset').label === '实际大小', 'system native menu');
  assert.equal(await js('localStorage.getItem("pudding.locale")'), 'system');
  check('Selecting Auto-detect immediately updates settings and native menus');
  for (const [locale, label, menu] of [['ja-JP', '自動検出', '実際のサイズ'], ['ko-KR', '자동 감지', '실제 크기'], ['es-MX', 'Automático', 'Tamaño real'], ['de-AT', 'Automatisch', 'Originalgröße'], ['fr-CA', 'Automatique', 'Taille réelle']]) {
    process.env.PUDDING_LOCALE = locale;
    await js("window.dispatchEvent(new Event('focus'))");
    await expectLabel(label);
    await waitFor(() => Menu.getApplicationMenu().getMenuItemById('app-zoom-reset').label === menu, 'localized native menu');
    await window.webContents.reload();
    await expectLabel(label);
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    await screenshot('system-locale-' + locale);
    const name = require('../locales.json')[locale.split('-')[0]].name;
    await select(name);
    await expectLabel(name);
    assert.equal(await js('localStorage.getItem("pudding.locale")'), locale.split('-')[0]);
    await select(label);
    await expectLabel(label);
    check(locale + ': system detection, manual selection, reload and native menus');
  }
  process.env.PUDDING_LOCALE = 'zh-TW';
  await js("window.dispatchEvent(new Event('focus'))");
  await expectLabel('自動偵測');
  await screenshot('system-locale-traditional');
  await select('English');
  process.env.PUDDING_LOCALE = 'zh-CN';
  await js("window.dispatchEvent(new Event('languagechange'))");
  await expectLabel('English');
  await window.webContents.reload();
  await expectLabel('English');
  check('Manual preference survives system changes and renderer reload');
  await select('Auto-detect');
  await expectLabel('自动检测');
  await window.webContents.reload();
  await expectLabel('自动检测');
  await screenshot('system-locale-simplified');
  check('System preference survives reload; focus refresh uses the current system language');
};
