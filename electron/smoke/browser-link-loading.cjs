const assert = require('node:assert/strict');
const { session, webContents } = require('electron');

module.exports = async ({ api, js, waitFor, click, clickText, input, check, screenshot, window, sessionID }) => {
  const q = JSON.stringify;
  const url = process.env.PUDDING_DEV_URL + '/__workspace_smoke?from=markdown#intro';
  const route = `/sessions/${sessionID}/browser/tabs`;
  const chatLink = `a[href=${q(url)}]`;
  const visible = '.pudding-browser-runtime-host[aria-hidden="false"]';
  const startPage = '[data-workspace-library][aria-hidden="false"]';
  const address = startPage + ' [data-overview-search], .pudding-browser-workspace-surface[aria-hidden="false"] input[aria-label="搜索或输入网址"]';
  const shortcut = startPage + ` [data-recent-site=${q(url)}]`;
  const selectedTab = '[data-workspace-tab-key^="browser:"][data-selected="true"] .pudding-workspace-tab-select';
  const tabKey = () => js(`document.querySelector(${q(selectedTab)})?.closest('[data-workspace-tab-key]')?.dataset.workspaceTabKey`);
  const tabKeys = () => js(`Array.from(document.querySelectorAll('[data-workspace-tab-key]'), el => el.dataset.workspaceTabKey)`);
  const [back, forward] = await js("import('/src/i18n/index.ts').then(({ translate: t }) => [t('browser.back'), t('browser.forward')])");
  const activeGuest = async () => {
    const id = await js(`document.querySelector(${q(visible + ' webview')})?.getWebContentsId()`);
    return id && webContents.fromId(id);
  };
  const tabSpinner = selectedTab + ' [data-slot="spinner"]';
  const tabIsLoading = () => js(`Boolean(document.querySelector(${q(tabSpinner)}))`);
  const tabIcon = () => js(`(() => {
    const image = document.querySelector(${q(selectedTab + ' img:not([hidden])')});
    return image?.naturalWidth > 0 ? image.src : null;
  })()`);
  const tabHasGlobe = () => js(`Boolean(document.querySelector(${q(selectedTab + ' svg')}))`);
  const browserSession = session.fromPartition('persist:pudding-default');
  let blocked = [];
  const holdNavigation = (destination = url) => browserSession.webRequest.onBeforeRequest({ urls: [process.env.PUDDING_DEV_URL + '/*'] }, (details, done) => {
    if (details.resourceType === 'mainFrame' && details.url.split('#')[0] === destination.split('#')[0]) blocked.push(done);
    else done({});
  });
  const releaseNavigation = () => {
    browserSession.webRequest.onBeforeRequest(null);
    blocked.splice(0).forEach(done => done({}));
  };
  const startObserving = () => js(`(() => {
    window.linkLoadingFrames = [];
    window.linkLoadingObserver = new MutationObserver(() => {
      const host = document.querySelector(${q(visible)});
      if (host) window.linkLoadingFrames.push({
        startPage: !!document.querySelector(${q(startPage)}),
        blankTitle: document.querySelector('[data-workspace-tab-key^="browser:"][data-selected=true]')?.textContent.includes('新标签页'),
      });
    });
    window.linkLoadingObserver.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  })()`);
  const assertNoStartPage = async () => {
    const frames = await js(`(() => { window.linkLoadingObserver.disconnect(); return window.linkLoadingFrames; })()`);
    assert.ok(frames.length > 0, 'observed browser rendering during navigation');
    assert.ok(frames.every(frame => !frame.startPage && !frame.blankTitle), 'no visible new-tab page or title during link navigation');
  };
  const expectLoading = async () => {
    await waitFor(() => blocked.length > 0, 'native navigation held before response');
    await waitFor(() => js(`!!document.querySelector(${q(visible + ' [data-browser-initial-loading]')})`), 'initial loading feedback visible');
    await waitFor(tabIsLoading, 'browser tab shows a loading ring');
    assert.equal(await js(`document.querySelector(${q(address)})?.value`), url);
    assert.equal(await js(`!!document.querySelector(${q(startPage)})`), false);
  };
  const expectSlowLinkLoading = async label => {
    await new Promise(resolve => setTimeout(resolve, 8_300));
    assert.equal(blocked.length, 1, label + ' sends one document request');
    assert.equal(await tabIsLoading(), true, label + ' stays loading past the old command deadline');
    assert.equal(await js("document.querySelectorAll('[data-sonner-toast]').length"), 0, label + ' has no false timeout toast');
  };
  const expectLoaded = async () => {
    await waitFor(async () => {
      const id = await js(`document.querySelector(${q(visible + ' webview')})?.getWebContentsId()`);
      const guest = id && webContents.fromId(id);
      return guest?.getURL() === url && await guest.executeJavaScript('!!document.querySelector("article")');
    }, 'target webpage rendered');
    await waitFor(() => js(`!document.querySelector(${q(visible + ' [data-browser-initial-loading]')})`), 'initial loading feedback dismissed');
    await waitFor(async () => !await tabIsLoading(), 'browser tab restores its normal icon after loading');
    await assertNoStartPage();
  };
  try {
    await waitFor(() => js(`!!document.querySelector(${q(chatLink)})`), 'conversation link available');
    holdNavigation();
    await startObserving();
    await click(chatLink);
    await expectLoading();
    assert.equal(await tabIcon(), null, 'first load does not show a favicon');
    assert.equal(await tabHasGlobe(), false, 'first load shows only the loading ring');
    await screenshot('browser-link-loading');
    await expectSlowLinkLoading('conversation link');
    releaseNavigation();
    await expectLoaded();
    await waitFor(async () => (await tabIcon())?.startsWith('data:image/png;'), 'decoded favicon shown after the first load');
    const cachedIcon = await tabIcon();
    const first = (await api(route)).tabs.find(tab => tab.url === url);
    assert.ok(first);
    await click(chatLink);
    assert.equal((await api(route)).tabs.length, 1, 'same URL reuses its tab');
    check('conversation link loads past the old deadline and a repeated click reuses the tab');

    const originalTabs = await tabKeys();
    const selectTab = key => click(`[data-workspace-tab-key=${q(key)}] [aria-pressed]`);
    const search = startPage + ' [data-overview-search]';
    const forwardButton = `${startPage} button[aria-label=${q(forward)}]:not(:disabled)`;
    await selectTab('library');
    await input(search, 'keep this draft');
    await selectTab('browser:' + first.id);
    await click(`aside:has([data-workspace-add]) button[aria-label=${q(back)}]:not(:disabled)`);
    await waitFor(() => js(`!!document.querySelector(${q(forwardButton)})`), 'chat link returned to its own start page');
    assert.deepEqual(await tabKeys(), originalTabs, 'Back preserves the original start tab and tab order');
    assert.equal(await js(`document.querySelector(${q(search)}).value`), '');
    await selectTab('library');
    assert.equal(await js(`document.querySelector(${q(search)}).value`), 'keep this draft');
    await input(search, '');
    await selectTab('browser:' + first.id);
    await click(forwardButton);
    await waitFor(async () => (await activeGuest())?.getURL() === url && !await tabIsLoading(), 'Forward reopens the conversation link');
    assert.deepEqual(await tabKeys(), originalTabs);
    check('Back and Forward on a chat link keep the other start tab and its search draft');

    await waitFor(async () => (await api(`/sessions/${sessionID}/browser/history`)).history.some(entry => entry.url === url), 'visit recorded in history');
    const firstVisit = (await api(`/sessions/${sessionID}/browser/history`)).history.find(entry => entry.url === url).visitedAt;
    await api(`${route}/${first.id}/release`, 'POST');
    await js(`import('/src/state/workspaceStore.ts').then(m => m.openWorkspaceView(${q(sessionID)}, 'library'))`);
    await waitFor(() => js(`!!Array.from(document.querySelectorAll('[data-library-open]')).find(el => el.textContent.includes('Workspace fixture'))`), 'history row visible');
    holdNavigation();
    await startObserving();
    await js(`Array.from(document.querySelectorAll('[data-library-open]')).find(el => el.textContent.includes('Workspace fixture')).click()`);
    await expectLoading();
    await waitFor(async () => await tabIcon() === cachedIcon, 'reopened page shows its cached icon while the response is held');
    await expectSlowLinkLoading('overview history');
    releaseNavigation();
    await expectLoaded();
    await waitFor(async () => (await api(`/sessions/${sessionID}/browser/history`)).history.some(entry => entry.url === url && entry.visitedAt !== firstVisit), 'reopened visit settled before clearing history');
    check('overview history keeps its cached favicon while a slow page loads past the old deadline');

    await click('a[href="http://127.0.0.1:1/"]');
    await waitFor(() => js(`document.querySelector(${q(visible)})?.textContent.includes('ERR_UNSAFE_PORT')`), 'failed link shows target error page');
    await waitFor(async () => !await tabIsLoading(), 'failed navigation clears the tab loading ring');
    assert.equal(await tabHasGlobe(), true, 'a page without a favicon shows the default globe after loading');
    assert.equal(await js(`document.querySelector(${q(address)})?.value`), 'http://127.0.0.1:1/');
    assert.equal(await js(`document.querySelectorAll('[data-sonner-toast]').length`), 0, 'failure feedback is shown once');
    check('failed link retains its destination and error page without a new-tab fallback');

    await click('[data-workspace-add]');
    await waitFor(() => js(`!!document.querySelector(${q(startPage)})`), 'plus still opens the start page');
    assert.equal(await js(`document.querySelector(${q(address)})?.value`), '');
    assert.equal(await js(`!!document.querySelector(${q(visible + ' [data-browser-initial-loading]')})`), false);
    assert.equal(await tabIsLoading(), false);
    assert.ok(await js(`document.activeElement === document.querySelector(${q(address)})`), 'plus focuses the new-tab address field');
    check('plus retains an empty address and the new-tab start page');

    await api(`/sessions/${sessionID}/library/favorites`, 'POST', {
      kind: 'web', url: process.env.PUDDING_DEV_URL + '/__workspace_smoke?bookmark=1',
    });
    await js("import('/src/main.tsx').then(({router}) => router.options.context.queryClient.invalidateQueries({queryKey:['library']}))");
    const quickAccess = startPage + ' [data-library-shortcuts]';
    const hasBookmark = () => js(`!!document.querySelector(${q(quickAccess + ' [data-library-open]')})`);
    await waitFor(hasBookmark, 'bookmark appears in quick access');
    await waitFor(() => js(`!!document.querySelector(${q(shortcut)})`), 'recent site appears alongside the bookmark');
    const previous = (await api(route)).tabs.find(tab => tab.url === url);
    const startKey = await tabKey();
    await js(`(() => {
      const buttons = [${q(quickAccess + ' [data-library-open]')}, ${q(shortcut)}].map(selector => document.querySelector(selector));
      const samples = new Set();
      const observer = new MutationObserver(() => {
        for (const button of buttons) samples.add(button.checkVisibility() ? getComputedStyle(button).opacity : 'hidden');
      });
      observer.observe(document.body, {subtree:true, attributes:true, childList:true});
      window.finishShortcutCheck = () => { observer.disconnect(); delete window.finishShortcutCheck; return [...samples]; };
    })()`);
    await click(`[data-workspace-tab-key="browser:${previous.id}"] .pudding-workspace-tab-close`);
    await waitFor(async () => !(await tabKeys()).includes('browser:' + previous.id), 'background page closed');
    assert.equal(await tabKey(), startKey);
    assert.deepEqual(await js('window.finishShortcutCheck()'), ['1'], 'closing a background tab keeps both shortcuts visible at full opacity');
    check('closing a background page does not flash quick access');
    await waitFor(() => js(`document.querySelector('[data-library-browser]')?.textContent.includes('Workspace fixture')`), 'recent visit cached before deletion');
    await click('[data-library-browser] button[aria-expanded="false"]');
    await waitFor(() => js(`!!document.querySelector('${startPage} [data-library-browser] button[aria-expanded="true"]')`), 'history expanded');
    assert.ok(await js(`document.querySelector(${q(quickAccess)}).contains(document.querySelector(${q(shortcut)}))`),
      'expanding history keeps the recent site in quick access');
    assert.ok(await hasBookmark(), 'expanding history keeps the bookmark with the recent site');
    assert.equal(await js(`document.querySelectorAll('${startPage} [data-library-favorites]').length`), 0, 'no separate favorites section');
    await click('button[aria-label="清空历史记录"]');
    await clickText('清空历史记录', '[role="alertdialog"] button');
    await waitFor(() => js(`!document.querySelector('[role="alertdialog"]')`), 'history cleared');
    const cachedHistory = await js(`import('/src/main.tsx').then(({router}) => router.options.context.queryClient.getQueriesData({queryKey:['browser','history']}).map(([,data]) => data?.history?.length || 0))`);
    assert.ok(cachedHistory.length >= 3, 'recent, expanded and start-page histories cached');
    assert.ok(cachedHistory.every(count => count === 0), `all cached history views cleared before switching: ${JSON.stringify(cachedHistory)}`);
    await js(`(() => {
      const fetch = window.fetch;
      const gate = new Promise(resolve => { window.releaseHistoryFetch = resolve; });
      window.restoreHistoryFetch = () => { window.fetch = fetch; };
      window.fetch = async (...args) => {
        const response = await fetch(...args);
        if (String(args[0]).includes('/browser/history')) await gate;
        return response;
      };
      window.deletedHistoryFlashed = false;
      window.deletedHistoryObserver = new MutationObserver(() => {
        if (document.querySelector('[data-library-browser]')?.textContent.includes('Workspace fixture')) window.deletedHistoryFlashed = true;
      });
      window.deletedHistoryObserver.observe(document.body, {subtree:true,childList:true,characterData:true});
    })()`);
    await click('[data-library-browser] button[aria-expanded="true"]');
    assert.ok(await hasBookmark(), 'returning to recent visits after clearing history keeps the bookmark');
    assert.equal(await js(`document.querySelectorAll('[data-library-browser] [data-library-open]').length`), 0, 'recent view stays empty while its refresh is delayed');
    await screenshot('browser-history-cleared');
    assert.equal(await js('window.deletedHistoryFlashed'), false);
    await js('window.releaseHistoryFetch(); window.restoreHistoryFetch(); window.deletedHistoryObserver.disconnect();');
    check('clearing history removes recent, expanded and start-page caches; returning to recent never flashes deleted visits');

    await click(chatLink);
    await waitFor(async () => (await api(`/sessions/${sessionID}/browser/history`)).history.some(entry => entry.url === url), 'shortcut visit recorded again');
    const pageTab = await tabKey();
    const page = await activeGuest();
    assert.equal(page.getURL(), url);
    await page.executeJavaScript('document.querySelector("input").value = "unsaved"');
    await click('[data-workspace-add]');
    await waitFor(() => js(`document.querySelector(${q(shortcut)})?.textContent.includes('Workspace fixture')`), 'recent site shortcut available');
    assert.equal(await js(`document.querySelector(${q(shortcut + ' time')})`), null, 'visit time stays out of the shortcut label');
    await js(`document.querySelector(${q(shortcut)}).focus()`);
    await waitFor(() => js(`(() => {
      const id = document.querySelector(${q(shortcut)}).getAttribute('aria-describedby');
      return !!document.getElementById(id)?.querySelector('time')?.dateTime;
    })()`), 'the recent site shows its visit time in the tooltip');
    const shortcutTab = await tabKey();
    const openShortcut = () => click(shortcut);
    const beforeShortcut = await tabKeys();
    await openShortcut();
    await waitFor(async () => {
      const guest = await activeGuest();
      return guest?.getURL() === url && !guest.isLoading() && await tabKey() === shortcutTab;
    }, 'shortcut loads the same URL in the current tab');
    assert.notEqual((await activeGuest()).id, page.id, 'the two tabs have independent pages');
    assert.deepEqual(await tabKeys(), beforeShortcut, 'the shortcut preserves tab count and order');
    assert.equal(await page.executeJavaScript('document.querySelector("input").value'), 'unsaved', 'the existing page was not reloaded');
    await click(`.pudding-browser-workspace-surface[aria-hidden="false"] button[aria-label=${q(back)}]`);
    await waitFor(async () => await tabKey() === shortcutTab && await js(`!!document.querySelector(${q(startPage)})`), 'back restores the shortcut tab');
    await click(`[data-workspace-tab-key="${pageTab}"] .pudding-workspace-tab-select`);
    await click(`[data-workspace-tab-key="${pageTab}"] .pudding-workspace-tab-close`);
    await waitFor(async () => !(await tabKeys()).includes(pageTab), 'destination closed before testing a fresh navigation');
    await click('[data-workspace-add]');
    await waitFor(async () => await tabKey() === shortcutTab && await js(`!!document.querySelector(${q(shortcut + ':not(:disabled)')})`), 'same start tab is ready again');
    check('a recent-site shortcut opens a separate copy in place without reloading the original page');

    holdNavigation();
    await openShortcut();
    await expectLoading();
    assert.equal(await tabKey(), shortcutTab, 'the shortcut loads in the current tab');
    await click('button[aria-label="停止加载"]');
    await waitFor(() => js(`Boolean(document.querySelector(${q(startPage)})) && document.querySelector(${q(address)})?.value === ''`), 'stopping before commit restores the new tab');
    releaseNavigation();

    holdNavigation();
    await openShortcut();
    await expectLoading();
    await startObserving();
    await new Promise(resolve => setTimeout(resolve, 8_300));
    assert.equal(await tabIsLoading(), true, 'shortcut stays in native loading past the automation deadline');
    assert.equal(await js("document.querySelectorAll('[data-sonner-toast]').length"), 0);
    releaseNavigation();
    await expectLoaded();
    assert.equal(await tabKey(), shortcutTab);
    check('a recent-site shortcut opens in the current tab, can stop before commit, and survives a slow response');

    const firstURL = process.env.PUDDING_DEV_URL + '/__workspace_smoke?toolbar=first';
    const secondURL = process.env.PUDDING_DEV_URL + '/__workspace_smoke?toolbar=second';
    const submitAddress = async destination => {
      await input(address, destination);
      await click('button[aria-label="打开 URL"]');
    };
    const waitForPage = destination => waitFor(async () => {
      const guest = await activeGuest();
      return guest?.getURL() === destination && !guest.isLoading() && !await tabIsLoading();
    }, 'navigation finished');
    const slowNavigation = async (destination, navigate, holdMS, label, opensNewTab = false) => {
      const originalTab = await tabKey();
      holdNavigation(destination);
      await navigate();
      await waitFor(() => blocked.length > 0, label + ' document request is held');
      await waitFor(() => js(`document.querySelector(${q(address)})?.value === ${q(destination)}
        && Boolean(document.querySelector('button[aria-label="停止加载"]:not(:disabled)'))`), label + ' shows the pending address and Stop');
      await new Promise(resolve => setTimeout(resolve, holdMS));
      assert.equal(await tabIsLoading(), true, label + ' stays loading past the automation deadline');
      assert.equal(await js("document.querySelectorAll('[data-sonner-toast]').length"), 0, label + ' has no false timeout toast');
      releaseNavigation();
      await waitForPage(destination);
      assert.equal((await tabKey()) !== originalTab, opensNewTab, label + ' uses the expected tab');
      check(label + ' survives a slow page response');
    };

    await slowNavigation(firstURL, () => submitAddress(firstURL), 8_300, 'address bar');
    // Starting another navigation before history settlement would skip the visit.
    await waitFor(async () => (await api(`/sessions/${sessionID}/browser/history`)).history.some(entry => entry.url === firstURL), 'first address recorded');
    await submitAddress(secondURL);
    await waitForPage(secondURL);
    window.webContents.focus();
    await input(address, 'toolbar=first');
    await waitFor(() => js(`document.querySelector('[role=listbox] [role=option] button')?.title === ${q(firstURL)}`), 'ordinary address shows the previous website');
    assert.equal(await js("document.querySelectorAll('[role=listbox] [role=option]').length"), 1, 'webpage suggestions only contain history');
    const press = keyCode => {
      window.webContents.sendInputEvent({type:'keyDown',keyCode});
      window.webContents.sendInputEvent({type:'keyUp',keyCode});
    };
    press('Tab');
    await waitFor(() => js(`document.activeElement === document.querySelector(${q(address)})
      && document.getElementById(document.activeElement.getAttribute('aria-activedescendant'))?.getAttribute('aria-selected') === 'true'`),
      'Tab selects the first result while editing the address');
    press('Escape');
    await waitFor(() => js(`document.activeElement === document.querySelector(${q(address)})
      && document.activeElement.value === 'toolbar=first' && !document.querySelector('[role=listbox]')`),
      'Escape leaves the draft and focus in the address bar');
    assert.equal((await activeGuest()).getURL(), secondURL);
    check('native address bar keys select history without changing focus or navigating on Escape');
    const toolbarButton = label => click(`.pudding-browser-workspace-surface[aria-hidden="false"] button[aria-label=${q(label)}]`);
    await slowNavigation(firstURL, () => toolbarButton('后退'), 8_300, 'back');
    await slowNavigation(secondURL, () => toolbarButton('前进'), 8_300, 'forward');
    await slowNavigation(secondURL, () => toolbarButton('刷新'), 15_300, 'reload');

    const clickPageLink = async (url, target) => {
      const guest = await activeGuest();
      await guest.executeJavaScript(`(() => {
        const link = document.createElement('a');
        link.href = ${q(url)};
        link.target = ${q(target)};
        document.body.append(link);
        link.click();
      })()`, true);
    };
    const sameTabURL = process.env.PUDDING_DEV_URL + '/__workspace_smoke?toolbar=web-link';
    const newTabURL = process.env.PUDDING_DEV_URL + '/__workspace_smoke?toolbar=web-link-new';
    await slowNavigation(sameTabURL, () => clickPageLink(sameTabURL, '_self'), 8_300, 'same-tab webpage link');
    await slowNavigation(newTabURL, () => clickPageLink(newTabURL, '_blank'), 8_300, 'new-tab webpage link', true);
    const linkedGuest = await activeGuest();
    assert.equal(await linkedGuest.executeJavaScript('document.referrer'), sameTabURL, 'new tab keeps the link referrer');
  } finally {
    releaseNavigation();
    await js('window.finishShortcutCheck?.()');
    await js('window.linkLoadingObserver?.disconnect()');
    await js('window.releaseHistoryFetch?.(); window.restoreHistoryFetch?.(); window.deletedHistoryObserver?.disconnect();');
  }
};
