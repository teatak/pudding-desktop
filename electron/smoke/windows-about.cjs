const assert = require('node:assert/strict');
const { app, Menu } = require('electron');
const { nativeText } = require('../native-i18n.cjs');

module.exports = async ({ js, waitFor, click, check, screenshot, window }) => {
  const appVersion = require('../../package.json').version;
  assert.equal(await js('window.puddingElectronDesktop.getAppVersion()'), appVersion);
  await waitFor(() => js("Boolean(document.querySelector('[data-application-menu=\"help\"]'))"), 'Windows Help menu');
  window.setContentSize(1280, 900);
  await click('[data-sidebar-footer] button[aria-label="设置"]');
  await click('[data-settings-section="about"]');
  for (const [locale, label] of [['zh-CN','App 版本'], ['zh-TW','App 版本'], ['en','App version']]) {
    await js(`import('/src/i18n/index.ts').then(m => m.setLocale(${JSON.stringify(locale)}))`);
    await js(`window.puddingElectronDesktop.setLocale(${JSON.stringify(locale)})`);
    const help = Menu.getApplicationMenu().getMenuItemById('help').submenu;
    const about = Menu.getApplicationMenu().getMenuItemById('about');
    assert.equal(about.role, 'about');
    assert.ok(help.items.includes(about));
    assert.ok(about.enabled && about.visible);
    assert.equal(about.label, nativeText(locale, 'about', {app: app.getName()}), `${locale} exact About identity`);
    const shown = new Promise(resolve => help.once('menu-will-show', resolve));
    await click('[data-application-menu="help"]');
    await shown;
    help.closePopup(window);
    await waitFor(() => js("document.querySelector('[data-application-menu=\"help\"]').getAttribute('aria-expanded') === 'false'"), 'native Help menu closes');
    await waitFor(() => js(`(() => {
      const row = [...document.querySelectorAll('[data-settings-page="about"] dt')].find(el => el.textContent === ${JSON.stringify(label)});
      return row?.nextElementSibling?.textContent === ${JSON.stringify(appVersion)};
    })()`), `${locale} desktop App version`);
    await screenshot(`windows-about-${locale}`);
    check(`${locale}: native Help includes About Pudding; About settings reports desktop App ${appVersion}`);
  }
  await js("import('/src/i18n/index.ts').then(m => m.setLocale('zh-CN'))");
  await js("window.puddingElectronDesktop.setLocale('zh-CN')");
};
