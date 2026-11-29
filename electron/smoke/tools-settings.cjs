const assert = require('node:assert/strict');
const path = require('node:path');

module.exports = async ({api, js, waitFor, check, screenshot, window}) => {
  if (process.platform === 'darwin') {
    assert.equal(process.execPath, path.resolve(__dirname, '../../web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  }
  assert.ok(window.webContents.getURL().startsWith(process.env.PUDDING_DEV_URL));
  await js("import('/src/i18n/index.ts').then(m => m.setLocale('en'))");
  await js("import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{view:'settings',section:'tools'}}))");
  const expected = (await api('/tools/builtin')).tools;
  assert.ok(expected.length > 1);
  await waitFor(() => js(`document.querySelectorAll('[data-settings-page="tools"] section .divide-y > div').length >= ${expected.length}`), 'all built-in tools loaded');
  const layout = await js(`(() => {
    const section = document.querySelector('[data-settings-page="tools"] section');
    const card = section.querySelector('h2 + div');
    const rows = [...card.querySelector('.divide-y').children];
    return {heading:section.querySelector('h2').textContent, count:rows.length,
      collapsedControls:section.querySelectorAll('[aria-expanded], [data-slot="accordion"]').length,
      cardBottom:card.getBoundingClientRect().bottom, lastBottom:rows.at(-1).getBoundingClientRect().bottom,
      names:rows.map(row => row.querySelector('.text-foreground').textContent)};
  })()`);
  assert.equal(layout.collapsedControls, 0, 'tools are displayed without a collapse control');
  assert.ok(layout.heading.includes(`(${layout.count})`), 'heading matches rendered count');
  for (const tool of expected) assert.ok(layout.names.includes(tool.id), tool.id);
  assert.ok(layout.lastBottom <= layout.cardBottom + 1, 'card grows to contain asynchronously loaded tools');
  await screenshot('tools-settings-top');
  await js(`document.querySelector('[data-settings-page="tools"] .pudding-settings-surface').scrollTop = 1e6`);
  await waitFor(() => js(`(() => {
    const page = document.querySelector('[data-settings-page="tools"]');
    const surface = page.querySelector('.pudding-settings-surface').getBoundingClientRect();
    const last = [...page.querySelector('.divide-y').children].at(-1).getBoundingClientRect();
    return last.top >= surface.top && last.bottom <= surface.bottom;
  })()`), 'last tool can be scrolled into view');
  await screenshot('tools-settings-bottom');
  check(`${layout.count} tools are displayed without a collapse control, fit their card, and remain scrollable to the last row`);
};
