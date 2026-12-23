// Real address input -> native local-file authorization -> same Chromium guest.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { webContents } = require('electron');

module.exports = async ({ api, js, waitFor, click, input, check, screenshot, home, projectRoot, sessionID, browserFileWarnings, answerBrowserFileConfirmation }) => {
  const q = JSON.stringify;
  const inside = path.join(projectRoot, 'preview+test.html');
  const special = path.join(projectRoot, '中文 #?% 页面.html');
  const outside = path.join(home, 'outside-preview.html');
  for (const [file, text] of [[inside, 'PROJECT_HTML'], [special, 'SPECIAL_FILENAME'], [outside, 'OUTSIDE_HTML']]) {
    fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>${text}</title><h1>${text}</h1><p id="intro">Local address preview</p>`);
  }
  const route = `/sessions/${sessionID}/browser/tabs`;
  const current = await api(route, 'POST', {});
  const other = await api(route, 'POST', {});
  await js(`(async () => {
    const { router } = await import('/src/main.tsx');
    const { queryKeys } = await import('/src/api/queryKeys.ts');
    await router.options.context.queryClient.invalidateQueries({ queryKey: queryKeys.browserTabs(${q(sessionID)}) });
    const workspace = await import('/src/state/workspaceStore.ts');
    workspace.openWorkspaceTab(${q(sessionID)}, workspace.browserWorkspaceTabKey(${q(current.id)}));
  })()`);
  const startPage = '[data-workspace-library][aria-hidden="false"]';
  const toolbar = ':is(.pudding-browser-workspace-surface, [data-workspace-library])[aria-hidden="false"]';
  const address = toolbar + ' :is(input[aria-label="搜索或输入网址"], [data-overview-search])';
  const back = toolbar + ' button[aria-label="后退"]';
  const forward = toolbar + ' button[aria-label="前进"]';
  const isStartPage = () => js(`Boolean(document.querySelector(${q(startPage)}))`);
  await waitFor(() => js(`Boolean(document.querySelector(${q(address)}))`), 'address bar mounted');
  // The address bar mounts during the workspace entrance animation.
  await waitFor(() => js(`!Array.from(document.querySelectorAll('.pudding-workspace-stage')).some(el => ['opening', 'closing'].includes(el.dataset.transition))`), 'browser workspace entrance settled');
  const tabs = async () => (await api(route)).tabs;
  const originalIDs = (await tabs()).map(tab => tab.id).sort();
  const guest = url => webContents.getAllWebContents().find(contents => contents.getType() === 'webview' && contents.getURL() === url);
  const submit = async value => {
    await input(address, value);
    await waitFor(() => js(`document.querySelector(${q(address)})?.value === ${q(value)}`), 'address draft updated');
    await click('button[aria-label="打开 URL"]');
  };
  const settled = () => waitFor(() => js(`(() => { const button = document.querySelector('button[aria-label="打开 URL"]'); return button && !button.disabled; })()`), 'address navigation settled');
  const expectNoToast = async () => assert.equal(await js(`document.querySelectorAll('[data-sonner-toast]').length`), 0, 'error page does not duplicate feedback in a toast');
  const expectPage = async (url, text) => {
    await waitFor(async () => (await tabs()).find(tab => tab.id === current.id)?.url === url, 'same tab canonical URL');
    await waitFor(async () => guest(url) && (await guest(url).executeJavaScript('document.querySelector("h1")?.textContent')) === text, 'real HTML rendered');
    await settled();
    assert.deepEqual((await tabs()).map(tab => tab.id).sort(), originalIDs, 'navigation never creates extra tabs');
    assert.equal((await tabs()).find(tab => tab.id === other.id).url, 'about:blank', 'other tab unchanged');
    assert.equal(await js(`document.querySelector('[data-workspace-tab-key=${q(`browser:${current.id}`)}]')?.dataset.selected`), 'true');
  };

  assert.equal(await js(`document.querySelector(${q(back)}).disabled`), true, 'New Tab is the first history entry');
  await submit('http://127.0.0.1:1/');
  await waitFor(() => js(`document.body.innerText.includes('ERR_UNSAFE_PORT')`), 'native network failure visible');
  await waitFor(() => js(`!document.querySelector(${q(back)}).disabled`), 'native failure refreshes history');
  await settled();
  await expectNoToast();
  await click(back);
  await waitFor(isStartPage, 'native failure returns to New Tab');
  await click(forward);
  await waitFor(() => js(`document.body.innerText.includes('ERR_UNSAFE_PORT')`), 'forward to native failure');
  await click(back);
  await waitFor(isStartPage, 'back from native failure again');
  await waitFor(() => js(`!document.querySelector(${q(forward)}).disabled`), 'history request settled before editing the address');
  check('native failed navigation keeps New Tab as the first history entry');
  const firstMissing = path.join(home, 'initially-missing.html');
  await submit(firstMissing);
  await waitFor(() => js(`Array.from(document.querySelectorAll('.pudding-browser-runtime-host[aria-hidden="false"] p')).some(el => el.textContent === 'ERR_FILE_NOT_FOUND')`), 'first navigation error visible');
  await settled();
  await expectNoToast();
  assert.equal(await js(`document.querySelector(${q(back)}).disabled`), false, 'failed first navigation can return to New Tab');
  await screenshot('history-first-error');
  await click(back);
  await waitFor(isStartPage, 'back from first error returns to New Tab');
  assert.equal(await js(`document.querySelector(${q(back)}).disabled`), true);
  assert.equal(await js(`document.querySelector(${q(forward)}).disabled`), false);
  await screenshot('history-new-tab');
  fs.writeFileSync(firstMissing, '<script>document.title="UNAPPROVED_FILE_EXECUTED"</script>');
  await click(forward);
  await waitFor(() => js(`document.body.innerText.includes('ERR_FILE_NOT_FOUND')`), 'forward restores first error');
  assert.equal(guest(pathToFileURL(firstMissing).href), undefined, 'forward never loads a file that appeared without approval');
  await submit('http://127.0.0.1:1/');
  await waitFor(() => js(`window.puddingElectronBrowser.listTabs({sessionID: ${q(sessionID)}}).then(result => result.tabs.some(tab => tab.tabID === ${q(current.id)} && tab.url === 'http://127.0.0.1:1/' && tab.loadError?.code === 'ERR_UNSAFE_PORT'))`), 'new failure replaces the old local-file error address');
  await settled();
  await expectNoToast();
  await click(back);
  await waitFor(() => js(`document.querySelector('.pudding-browser-runtime-host[aria-hidden="false"]')?.innerText.includes('ERR_FILE_NOT_FOUND')`), 'previous file error remains in native history');
  await waitFor(() => js(`!document.querySelector(${q(back)}).disabled`), 'back to error entry settled');
  await click(back);
  await waitFor(isStartPage, 'back to first entry again');
  await waitFor(() => js(`!document.querySelector(${q(forward)}).disabled`), 'back to New Tab settled');
  check('failed first navigation preserves New Tab and can be revisited with forward');
  check('consecutive file and network failures show the current error address without a duplicate toast');

  await submit(inside);
  await expectPage(pathToFileURL(inside).href, 'PROJECT_HTML');
  assert.equal(await js(`document.querySelector(${q(forward)}).disabled`), true, 'new navigation discards forward error entry');
  await click(back);
  await waitFor(isStartPage, 'back from first successful navigation');
  assert.equal(await js(`document.querySelector(${q(back)}).disabled`), true);
  await click(forward);
  await expectPage(pathToFileURL(inside).href, 'PROJECT_HTML');
  assert.equal(browserFileWarnings.length, 0);
  check('raw project HTML path renders without approval despite an earlier missing project root');
  const runtime = guest(pathToFileURL(inside).href).id;

  // The start page encodes "+" as %2B. Only native path resolution matches
  // that address to the live tab's canonical file URL.
  const tabKeys = () => js(`Array.from(document.querySelectorAll('[data-workspace-tab-key]'), el => el.dataset.workspaceTabKey)`);
  const beforeReuse = await tabKeys();
  await click('[data-workspace-add]');
  await waitFor(isStartPage, 'second start page selected');
  assert.ok(await js(`!!document.querySelector('[data-workspace-tab-key="browser:${other.id}"][data-selected=true]')`));
  await submit(inside);
  await expectPage(pathToFileURL(inside).href, 'PROJECT_HTML');
  assert.deepEqual(await tabKeys(), beforeReuse, 'resolving an open local file keeps the blank tab and its position');
  assert.equal(guest(pathToFileURL(inside).href).id, runtime);
  check('the start page selects the open local file after native URL resolution');

  await click(back);
  await waitFor(isStartPage, 'back to the first tab’s own start page');
  assert.equal(await js(`document.querySelector(${q(address)}).value`), '', 'the first tab does not inherit the second start page’s search');
  await input(address, 'first tab search');
  await click(forward);
  await expectPage(pathToFileURL(inside).href, 'PROJECT_HTML');

  await submit(special);
  await expectPage(pathToFileURL(special).href, 'SPECIAL_FILENAME');
  assert.equal(guest(pathToFileURL(special).href).id, runtime, 'same guest retained');
  const explicit = pathToFileURL(special).href + '?q=1#intro';
  await submit(explicit);
  await expectPage(explicit, 'SPECIAL_FILENAME');
  check('Chinese, spaces and literal filename punctuation work; file URL keeps query and fragment');

  // Remove only this fixture after validation, immediately before real Chromium
  // navigation. This exercises native load errors, not the preflight error page.
  const disappearingFile = path.join(projectRoot, 'disappearing.html');
  const disappearingURL = pathToFileURL(disappearingFile).href;
  fs.writeFileSync(disappearingFile, '<h1>DISAPPEARING_FILE</h1>');
  const { BrowserHost } = require('../browser-host.cjs');
  const ensure = BrowserHost.prototype.ensure;
  BrowserHost.prototype.ensure = function (request) {
    if (request.sessionID === sessionID && request.tabID === current.id && request.url === disappearingURL) {
      fs.unlinkSync(disappearingFile);
    }
    return ensure.call(this, request);
  };
  try {
    await submit(disappearingFile);
    await waitFor(() => js(`document.querySelector('.pudding-browser-runtime-host[aria-hidden="false"]')?.innerText.includes('ERR_FILE_NOT_FOUND')`), 'file disappearing after validation shows native error page');
    await settled();
    await expectNoToast();
    check('native file load failure after validation does not duplicate its error page in a toast');
  } finally {
    BrowserHost.prototype.ensure = ensure;
  }

  await submit(path.join(projectRoot, 'missing.html'));
  await waitFor(() => js(`window.puddingElectronBrowser.listTabs({sessionID: ${q(sessionID)}}).then(result => result.tabs.some(tab => tab.tabID === ${q(current.id)} && tab.url === ${q(pathToFileURL(path.join(projectRoot, 'missing.html')).href)} && tab.loadError?.code === 'ERR_FILE_NOT_FOUND'))`), 'next missing file owns its error page');
  await settled();
  await expectNoToast();
  const beforeRetry = await js(`window.puddingElectronBrowser.listTabs({sessionID: ${q(sessionID)}}).then(result => result.tabs.find(tab => tab.tabID === ${q(current.id)}).version)`);
  await js(`Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === '重新加载').click()`);
  await waitFor(() => js(`window.puddingElectronBrowser.listTabs({sessionID: ${q(sessionID)}}).then(result => result.tabs.some(tab => tab.tabID === ${q(current.id)} && tab.version > ${beforeRetry} && !tab.loading && tab.loadError?.code === 'ERR_FILE_NOT_FOUND'))`), 'failed local reload reaches the native error state');
  await expectNoToast();
  assert.deepEqual((await tabs()).map(tab => tab.id).sort(), originalIDs, 'missing file retains existing tabs');
  check('missing file shows its error page without creating or closing tabs');
  await submit(explicit);
  await expectPage(explicit, 'SPECIAL_FILENAME');

  await submit(outside);
  await answerBrowserFileConfirmation('cancel', true);
  await waitFor(() => browserFileWarnings.length === 1, 'outside file warning');
  await expectPage(explicit, 'SPECIAL_FILENAME');
  await waitFor(() => js(`document.querySelector(${q(address)})?.value === ${q(explicit)}`), 'cancel restores address');
  assert.ok(browserFileWarnings[0].detail.includes(outside));
  await submit(pathToFileURL(outside).href);
  await answerBrowserFileConfirmation('open');
  await expectPage(pathToFileURL(outside).href, 'OUTSIDE_HTML');
  assert.equal(browserFileWarnings.length, 2);
  await submit(pathToFileURL(outside).href);
  await expectPage(pathToFileURL(outside).href, 'OUTSIDE_HTML');
  assert.equal(browserFileWarnings.length, 2);
  check('outside path and file URL share confirmation; cancel preserves page, approval navigates in place');

  await click(back);
  await expectPage(explicit, 'SPECIAL_FILENAME');
  await click(forward);
  await expectPage(pathToFileURL(outside).href, 'OUTSIDE_HTML');
  assert.equal(browserFileWarnings.length, 2);
  check('back/forward keep native page history and existing file authorization');

  const outsideURL = pathToFileURL(outside).href;
  for (const suffix of ['#intro', '?q=2#intro']) {
    await submit(outsideURL + suffix);
    await expectPage(outsideURL + suffix, 'OUTSIDE_HTML');
    assert.equal(browserFileWarnings.length, 2, 'same-file fragment/query never prompts again');
  }
  await submit(inside);
  await expectPage(pathToFileURL(inside).href, 'PROJECT_HTML');
  await submit(outside);
  await expectPage(outsideURL, 'OUTSIDE_HTML');
  assert.equal(browserFileWarnings.length, 2, 'returning to an approved file reuses this tab grant');
  check('same tab reuses the approved file across fragments, queries and leaving/returning');
  const fileGuest = guest(outsideURL);
  fs.unlinkSync(outside);
  fileGuest.reload();
  await waitFor(() => js(`document.body.innerText.includes('ERR_FILE_NOT_FOUND')`), 'deleted file error page');
  fs.writeFileSync(outside, '<!doctype html><title>OUTSIDE_HTML</title><h1>RESTORED_FILE</h1>');
  await js(`Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === '重新加载').click()`);
  await expectPage(outsideURL, 'RESTORED_FILE');
  await waitFor(() => js(`!document.body.innerText.includes('ERR_FILE_NOT_FOUND')`), 'retry clears error overlay');
  assert.equal(guest(outsideURL).id, runtime);
  assert.equal(browserFileWarnings.length, 2, 'retry retains the existing grant');
  check('restored file retry navigates the same guest and clears its error');

  await js(`window.puddingElectronBrowser.loadURL({ sessionID: ${q(sessionID)}, tabID: ${q(current.id)}, url: 'about:blank' })`);
  await waitFor(isStartPage, 'explicit blank navigation shows start page');
  assert.equal(webContents.fromId(runtime).getURL(), 'about:blank');
  check('same mounted browser returns to start page after explicit about:blank');

  // A second tab has no file grant. Selecting its recent entry must ask again;
  // cancelling must leave both the host and renderer at the start page.
  await js(`(async () => {
    const workspace = await import('/src/state/workspaceStore.ts');
    workspace.openWorkspaceTab(${q(sessionID)}, workspace.browserWorkspaceTabKey(${q(other.id)}));
  })()`);
  await waitFor(() => js(`document.querySelector('[data-workspace-tab-key=${q(`browser:${other.id}`)}]')?.dataset.selected === 'true'`), 'other blank tab selected');
  assert.equal(await js(`document.querySelector(${q(address)}).value`), inside, 'returning to the start page retains the submitted path');
  await input(address, '');
  // A visit may retain the fragment or query from the same-file navigations above.
  const shortcut = startPage + ' button[data-recent-site]';
  const recentSelector = `Array.from(document.querySelectorAll(${q(shortcut)})).find(button =>
    button.dataset.recentSite.split(/[?#]/, 1)[0] === ${q(outsideURL)} && button.getBoundingClientRect().width > 0)`;
  await waitFor(() => js(`${recentSelector}?.checkVisibility()`), 'recent local file visible');
  assert.equal(await js(`${recentSelector}.textContent.trim()`), 'OUTSIDE_HTML');
  await js(`${recentSelector}.click()`);
  await answerBrowserFileConfirmation('escape');
  await waitFor(() => browserFileWarnings.length === 3, 'recent file authorization cancelled');
  await waitFor(() => js(`Boolean(${recentSelector}) && !${recentSelector}.disabled`), 'recent file mutation settled');
  assert.equal(await js(`document.body.innerText.includes('ERR_FILE_NOT_FOUND')`), false);
  assert.equal(await js(`(async () => {
    const { router } = await import('/src/main.tsx');
    const { queryKeys } = await import('/src/api/queryKeys.ts');
    return router.options.context.queryClient.getQueryData(queryKeys.browserTabs(${q(sessionID)})).tabs.find(tab => tab.id === ${q(other.id)}).url;
  })()`), 'about:blank');
  assert.equal((await tabs()).find(tab => tab.id === other.id).url, 'about:blank');
  assert.equal(await isStartPage(), true);
  check('cancelled recent-file authorization preserves blank page and query state');
  for (const dismissal of ['close', 'enter']) {
    await js(`${recentSelector}.click()`);
    await answerBrowserFileConfirmation(dismissal);
    await waitFor(() => js(`Boolean(${recentSelector}) && !${recentSelector}.disabled`), 'dismissed recent file settles');
    assert.equal((await tabs()).find(tab => tab.id === other.id).url, 'about:blank');
  }
  check('Escape, close and default Enter all cancel the in-app file confirmation');
  // The recent item still exists, but the local file has disappeared.
  fs.unlinkSync(outside);
  await js(`${recentSelector}.click()`);
  await waitFor(() => js(`document.querySelector('.pudding-browser-runtime-host[aria-hidden="false"]')?.innerText.includes('ERR_FILE_NOT_FOUND')`), 'missing recent file shows its error page');
  await expectNoToast();
  check('address, network, recent-file and reload failures show an error page without duplicate toast');
  await screenshot('browser-error-without-toast');
  // A Markdown-style open has no target tab/error page; it must still report failure.
  await js(`(async () => {
    const { openLocalBrowserFile } = await import('/src/browser/openLocalFile.ts');
    await openLocalBrowserFile({ sessionID: ${q(sessionID)}, url: ${q(pathToFileURL(outside).href)} }, key => key);
  })()`);
  await waitFor(() => js(`Array.from(document.querySelectorAll('[data-sonner-toast]')).some(el => el.textContent.includes('project.browserFileUnavailable'))`), 'failure without an error page still shows a toast');
  check('missing-file open without a target tab retains failure feedback');
  await screenshot('browser-local-navigation');
};
