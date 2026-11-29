const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');
const { attachStoreUpdateStatus, installProgressState } = require('../store-update-window.cjs');
const { nativeText } = require('../native-i18n.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(locale = 'en') {
  const window = new EventEmitter(), elements = {}, timers = new Set();
  for (const id of ['status', 'message', 'progress', 'percent', 'waiting']) {
    elements[id] = { textContent: '', value: null, hidden: true, attributes: {},
      setAttribute(name, value) { this.attributes[name] = value; },
      removeAttribute(name) { if (name === 'value') this.value = null; delete this.attributes[name]; } };
  }
  let finishLoad, html;
  window.webContents = { executeJavaScript: async source => vm.runInNewContext(source, {
    document: { getElementById: id => elements[id] },
  }) };
  window.loadURL = url => { html = decodeURIComponent(url.split(',')[1]); return new Promise(resolve => { finishLoad = resolve; }); };
  const controller = attachStoreUpdateStatus(window, key => nativeText(locale, key), {
    locale,
    setTimeoutFn: (callback, delay) => { assert.equal(delay, 45000); const timer = { callback }; timers.add(timer); return timer; },
    clearTimeoutFn: timer => timers.delete(timer),
  });
  return { window, elements, timers, controller, loaded: () => finishLoad(), html: () => html };
}

test('download completion remains confirmation; deployment uses only the native installation portion', () => {
  assert.deepEqual(installProgressState({ state: 'Downloading', percent: 40 }), { stage: 'downloading', percent: 50 });
  assert.deepEqual(installProgressState({ state: 'Downloading', percent: 80 }), { stage: 'confirming', percent: null });
  assert.deepEqual(installProgressState({ state: 'Deploying', percent: 90 }), { stage: 'installing', percent: 50 });
  assert.deepEqual(installProgressState({ state: 'Deploying', percent: 0 }), { stage: 'installing', percent: null });
  for (const state of ['Deploying', 'Completed']) {
    assert.deepEqual(installProgressState({ state, percent: 100 }), { stage: 'processing', percent: null });
  }
});

test('a slow renderer receives the latest status and closing it clears the wait timer', async () => {
  const f = fixture();
  f.controller.show('confirming');
  f.controller.progress({ state: 'Deploying', percent: 90 });
  f.loaded(); await tick();
  assert.equal(f.elements.status.textContent, nativeText('en', 'storeInstallingTitle'));
  assert.equal(f.elements.progress.value, 50);
  assert.equal(f.timers.size, 1);
  f.window.emit('closed'); assert.equal(f.timers.size, 0);
  f.controller.show('restoring'); assert.equal(f.elements.status.textContent, nativeText('en', 'storeInstallingTitle'));
});

test('unchanged native progress does not conceal a long wait; real progress clears the notice', async () => {
  const f = fixture(); f.loaded(); await tick();
  f.controller.progress({ state: 'Deploying', percent: 90 });
  const timer = [...f.timers][0]; timer.callback();
  assert.equal(f.elements.waiting.hidden, false);
  f.controller.progress({ state: 'Deploying', percent: 90 });
  assert.equal([...f.timers][0], timer);
  assert.equal(f.elements.waiting.hidden, false);
  f.controller.progress({ state: 'Deploying', percent: 92 });
  assert.equal(f.elements.waiting.hidden, true);
  assert.equal(f.elements.progress.value, 60);
  f.controller.progress({ state: 'Completed', percent: 100 });
  assert.equal(f.elements.progress.value, null);
  assert.equal(f.elements.percent.textContent, '');
  assert.equal(f.elements.status.textContent, nativeText('en', 'storeProcessingTitle'));
  f.controller.show('restoring');
  assert.equal(f.elements.status.textContent, nativeText('en', 'storeRestoringTitle'));
  f.window.emit('closed');
});

test('every waiting stage and long-wait notice is translated in all three locales', async () => {
  const locales = ['zh-CN', 'zh-TW', 'en'];
  const translations = {};
  for (const locale of locales) {
    const f = fixture(locale); f.loaded(); await tick();
    assert.match(f.html(), new RegExp(`lang="${locale}"`));
    const hint = nativeText(locale, 'storeWaitingMessage');
    assert.notEqual(hint, 'storeWaitingMessage'); assert.ok(f.html().includes(hint));
    translations[locale] = [];
    for (const stage of ['confirming', 'downloading', 'installing', 'processing', 'restoring', 'handoff', 'preparing']) {
      f.controller.show(stage);
      for (const id of ['status', 'message']) {
        assert.ok(f.elements[id].textContent.length > 0);
        assert.doesNotMatch(f.elements[id].textContent, /^(store|updatesStore)[A-Z]/);
        translations[locale].push(f.elements[id].textContent);
      }
    }
    f.window.emit('closed');
  }
  for (let i = 0; i < translations.en.length; i++) {
    assert.notEqual(translations['zh-CN'][i], translations.en[i]);
    assert.notEqual(translations['zh-TW'][i], translations.en[i]);
  }
});
