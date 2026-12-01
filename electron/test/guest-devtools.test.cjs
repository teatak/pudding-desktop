const test = require('node:test');
const assert = require('node:assert/strict');
const { guestsForHost, openGuestDevTools, openOrChooseGuestDevTools, guestDevToolsShortcut } = require('../guest-devtools.cjs');

test('guest selection isolates owner and session even when guests share a URL', () => {
  const owner = {}, widgetSession = {}, browserSession = {};
  const guest = { isDestroyed: () => false, getType: () => 'webview', hostWebContents: owner, session: widgetSession };
  const secondWidget = { ...guest };
  const browser = { ...guest, session: browserSession };
  const contents = [guest, secondWidget, browser, { ...guest, hostWebContents: {} },
    { ...guest, isDestroyed: () => true }, { ...guest, getType: () => 'remote' }];
  assert.deepEqual(guestsForHost(contents, owner, widgetSession), [guest, secondWidget]);
  assert.deepEqual(guestsForHost(contents, owner, browserSession), [browser]);
  const opened = [];
  openGuestDevTools({ openDevTools: options => opened.push(options) });
  assert.deepEqual(opened, [{ mode: 'detach', activate: true }]);
});

test('the widget menu distinguishes unfocused guests with identical titles', () => {
  const opened = [];
  const guests = [1, 2].map(id => ({
    id, getTitle: () => 'Widget', isFocused: () => false, isDestroyed: () => false,
    openDevTools: () => opened.push(id),
  }));
  let items;
  openOrChooseGuestDevTools(guests, menu => { items = menu; });
  assert.deepEqual(opened, []);
  assert.deepEqual(items.map(item => item.label), ['Widget (#1)', 'Widget (#2)']);
  items[0].click();
  assert.deepEqual(opened, [1]);
});

test('guest shortcuts target the guest, keep dedicated menus distinct, and accept unmodified F12', () => {
  const input = { type: 'keyDown' };
  assert.equal(guestDevToolsShortcut({ ...input, key: 'F12' }, 'win32'), 'focused');
  assert.equal(guestDevToolsShortcut({ ...input, key: 'I', meta: true, alt: true }, 'darwin'), 'focused');
  assert.equal(guestDevToolsShortcut({ ...input, key: 'I', control: true, shift: true }, 'win32'), 'focused');
  for (const platform of ['darwin', 'win32', 'linux']) {
    const chord = { ...input, [platform === 'darwin' ? 'meta' : 'control']: true, alt: true, shift: true };
    assert.equal(guestDevToolsShortcut({ ...chord, key: 'I' }, platform), 'widget');
    assert.equal(guestDevToolsShortcut({ ...chord, key: 'B' }, platform, false), 'browser');
    assert.equal(guestDevToolsShortcut({ ...chord, key: 'B' }, platform, true), 'focused');
    assert.equal(guestDevToolsShortcut({ ...chord, key: 'I', type: 'keyUp' }, platform), null);
  }
  assert.equal(guestDevToolsShortcut({ ...input, key: 'ı', code: 'KeyB', meta: true, alt: true, shift: true }, 'darwin', true), 'focused');
  assert.equal(guestDevToolsShortcut({ ...input, key: 'i' }, 'darwin'), null);
});
