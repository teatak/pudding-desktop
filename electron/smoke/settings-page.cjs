const assert = require('node:assert/strict');

// 设置是带侧栏的页面：从图标栏进入，侧栏按分组列出分区，分区写进路由；有未保存的修改时，切换分区或离开设置页前确认。
module.exports = async ({ js, waitFor, click, clickText, input, check, screenshot }) => {
  const ui = await require('./ui-text.cjs')(js, {"settings": "settings.title", "sessions": "rail.sessions", "keep": "common.unsavedChanges.keepEditing", "discard": "common.unsavedChanges.discard", "common": "settings.group.common", "capabilities": "settings.group.capabilities", "system": "settings.group.system", "general": "settings.section.dialogue", "model": "settings.section.model", "appVersion": "settings.about.appVersion"});
  const q = JSON.stringify;
  const settingsButton = `[data-sidebar-footer] button${ui.aria.settings}`;
  const route = () => js(`Object.fromEntries(new URL(location.href).searchParams)`);
  const page = () => js(`document.querySelector('[data-settings-page]')?.dataset.settingsPage ?? null`);

  await click(settingsButton);
  await waitFor(async () => await page() === 'dialogue' && await js(`Boolean(document.querySelector('[data-settings-sidebar]'))`), 'settings page opens on general');
  const sidebar = await js(`(() => {
    const items = [...document.querySelectorAll('[data-settings-sidebar] [data-settings-section]')];
    const rows = [...document.querySelectorAll('[data-settings-sidebar] :is([data-sidebar="group-label"], [data-settings-section])')];
    return {
      title: document.querySelector('[data-settings-sidebar] [data-rail-title] h2')?.textContent,
      backHeight: Math.round(document.querySelector('[data-settings-sidebar] [data-settings-back]')?.getBoundingClientRect().height ?? 0),
      hasFooter: Boolean(document.querySelector('[data-sidebar-footer]')),
      groups: [...document.querySelectorAll('[data-settings-sidebar] [data-sidebar="group-label"]')].map((el) => el.textContent),
      items: items.map((el) => el.dataset.settingsSection),
      active: items.filter((el) => el.getAttribute('aria-current') === 'page').map((el) => el.dataset.settingsSection),
      rowHeights: [...new Set(rows.map((el) => Math.round(el.getBoundingClientRect().height)))],
      header: document.querySelector('[data-settings-page] header h1')?.textContent,
      dialogs: document.querySelectorAll('[role="dialog"]').length,
    };
  })()`);
  assert.equal(sidebar.title, ui.text.settings);
  assert.equal(sidebar.backHeight, 30, 'settings sidebar header exposes the 30px back action');
  assert.equal(sidebar.hasFooter, false, 'settings page hides the utility footer');
  assert.deepEqual(sidebar.groups, [ui.text.common, ui.text.capabilities, ui.text.system]);
  assert.deepEqual(sidebar.items, ['dialogue', 'model', 'voice', 'skills', 'tools', 'remote', 'permissions', 'browser', 'usage', 'archives', 'advanced', 'about']);
  assert.deepEqual(sidebar.active, ['dialogue']);
  assert.deepEqual(sidebar.rowHeights, [30], 'group labels and section rows share the 30px rail row height');
  assert.equal(sidebar.header, ui.text.general);
  assert.equal(sidebar.dialogs, 0, 'settings is a page, not a dialog');
  await screenshot('settings-page-general');
  check('settings opens as a page with grouped section navigation in the sidebar');

  await click('[data-settings-section="model"]');
  await waitFor(async () => (await route()).section === 'model' && await page() === 'model', 'models section is a route');
  assert.equal(await js(`document.querySelector('[data-settings-page] header h1')?.textContent`), ui.text.model);
  await click('[data-settings-section="dialogue"]');
  await waitFor(async () => (await route()).section === undefined && await page() === 'dialogue', 'general is the default section');
  check('settings sections switch through the route');

  const editor = '[data-settings-page="dialogue"] textarea';
  await waitFor(() => js(`Boolean(document.querySelector(${q(editor)}))`), 'personalization editor');
  const original = await js(`document.querySelector(${q(editor)}).value`);
  await input(editor, `${original}\nsmoke unsaved line`);
  const alert = '[role="alertdialog"]';
  await click('[data-settings-section="model"]');
  await waitFor(() => js(`Boolean(document.querySelector(${q(alert)}))`), 'unsaved alert before switching sections');
  await clickText(ui.text.keep, `${alert} button`);
  await waitFor(async () => !await js(`Boolean(document.querySelector(${q(alert)}))`) && await page() === 'dialogue', 'keep editing stays on the section');
  assert.match(await js(`document.querySelector(${q(editor)}).value`), /smoke unsaved line$/, 'keeping editing keeps the draft');

  await click('[data-settings-back]');
  await waitFor(() => js(`Boolean(document.querySelector(${q(alert)}))`), 'unsaved alert before leaving settings');
  await clickText(ui.text.discard, `${alert} button`);
  await waitFor(async () => (await route()).view === undefined && await page() === null, 'discarding leaves settings');
  await click(settingsButton);
  await waitFor(async () => await page() === 'dialogue' && await js(`document.querySelector(${q(editor)})?.value === ${q(original)}`), 'discarded draft is gone');
  check('unsaved settings are confirmed before switching sections or leaving the page');
  await click('[data-settings-section="about"]');
  const appVersion = require('../../package.json').version;
  assert.equal(await js('window.puddingElectronDesktop.getAppVersion()'), appVersion);
  await waitFor(() => js(`(() => {
    const row = [...document.querySelectorAll('[data-settings-page="about"] dt')].find(el => el.textContent === ${q(ui.text.appVersion)});
    return row?.nextElementSibling?.textContent === ${q(appVersion)};
  })()`), 'About settings shows the desktop package version');
  await screenshot('settings-about-app-version');
  check('About settings displays the desktop App version from the native bridge');
};
