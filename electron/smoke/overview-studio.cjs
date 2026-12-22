const assert = require('node:assert/strict');

module.exports = async ({ api, js, waitFor, click, clickFromStart, clickText, input, check, screenshot, goOverview, sessionID, secondaryID }) => {
  const section = '[data-library-studio]';
  const search = '[data-overview-search]';
  const rowCount = () => js(`document.querySelectorAll('${section} [data-library-open]').length`);
  const tabKeys = () => js(`Array.from(document.querySelectorAll('[data-workspace-tab-key]'), el => el.dataset.workspaceTabKey)`);
  const studioCard = section + ' [data-library-open]';
  const favoriteCard = '[data-library-favorites] [data-library-open]';
  const openStudioEntry = async (selector = studioCard, existingTab) => {
    const before = await tabKeys();
    const start = await js(`document.querySelector('[data-workspace-start-tab][data-selected=true]').dataset.workspaceTabKey`);
    const selected = () => js(`document.querySelector('[data-workspace-tab-key^="studio:"][data-selected=true]')?.dataset.workspaceTabKey`);
    await clickFromStart(selector, selected, 'Studio tab selected');
    const key = await selected();
    if (existingTab) assert.equal(key, existingTab, 'the original Studio tab becomes active');
    assert.deepEqual(await tabKeys(), existingTab ? before : before.map(id => id === start ? key : id),
      'only a newly opened Studio item replaces the start page');
    return key;
  };
  const findItem = async title => {
    await input(search, title);
    await waitFor(() => js(`(() => {
      const matches = document.querySelectorAll('[data-workspace-overview][aria-busy=false] ${section} [data-library-open]');
      return matches.length === 1 && matches[0].title === ${JSON.stringify(title)};
    })()`), 'single matching Studio item ' + title);
  };
  const scrollTo = async selector => {
    await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  };
  const docs = [];
  for (let i = 1; i <= 7; i++) docs.push(await api('/studio/items', 'POST', {
    kind: 'page', nameMode: 'manual', name: `共享资料 ${i}`, body: `Content ${i}`, sourceSessionID: secondaryID,
  }));
  const table = await api('/studio/items', 'POST', {
    kind: 'sheet', name: '共享表格', body: {columns:[{id:'name',name:'名称',type:'text'}],rows:[]},
  });
  const favorite = await api('/studio/items', 'POST', {kind:'page',nameMode:'manual',name:'已收藏文档',body:'Favorite'});
  await api(`/sessions/${sessionID}/library/favorites`, 'POST', {kind:'studio',savedItemID:favorite.id});
  const archived = await api('/studio/items', 'POST', {kind:'page',nameMode:'manual',name:'已归档文档',body:'Archived'});
  await api(`/studio/items/${archived.id}/archive`, 'POST', {expectedRevision:archived.revision});
  await api(`/sessions/${secondaryID}/studio/items/${docs[0].id}/open`, 'POST', {});
  const otherMounts = (await api(`/sessions/${secondaryID}/studio/mounts`)).items;
  const beforeMessages = (await api(`/sessions/${sessionID}/messages`)).messages;
  await js("import('/src/studio/client.ts').then(async m=>{const {router}=await import('/src/main.tsx');await m.invalidateStudioItems(router.options.context.queryClient)})");
  await waitFor(async () => await rowCount() === 6, 'Studio preview loads');
  assert.equal(await js("document.querySelectorAll('[data-workspace-overview] input').length"), 1, 'one search covers the overview');
  await scrollTo(section);
  assert.equal(await rowCount(), 6, 'only the six most recently updated items are shown initially');
  assert.equal(await js("document.querySelector('[data-workspace-overview]').textContent.includes('workspace.kind.page')"), false, 'document kind has a translated label');
  await scrollTo(`${section} button[aria-expanded="false"]`);
  await click(`${section} button[aria-expanded="false"]`);
  await waitFor(async () => await rowCount() === 9, 'view all includes seven documents, a table and the existing widget');
  assert.equal(await js(`document.querySelector('${section}').textContent.includes('已收藏文档')`), false, 'favorites are not duplicated');
  assert.equal(await js("document.querySelector('[data-workspace-overview]').textContent.includes('已归档文档')"), false, 'archived content stays hidden');
  check('overview Studio lists global documents, tables and widgets with six-item preview; favorites and archived content are excluded');

  await scrollTo(search);
  await findItem(docs[0].name);
  const firstDocumentTab = await openStudioEntry();
  await waitFor(() => js(`!!document.querySelector('[data-page="${docs[0].id}"]')`), 'unfavorited document opens in the workspace');
  assert.equal(await js("new URLSearchParams(location.search).get('session')"), sessionID);
  for (let i = 0; i < 2; i++) {
    await goOverview();
    await findItem(docs[0].name);
    await scrollTo(section);
    assert.equal(await rowCount(), 1, 'already open content remains in Studio');
    await openStudioEntry(studioCard, firstDocumentTab);
  }
  const closeTab = await js("import('/src/i18n/index.ts').then(m => m.translate('workspace.closeTab'))");
  await click(`[data-workspace-tab-key="${firstDocumentTab}"] button[aria-label^="${closeTab} "]`);
  await waitFor(async () => !(await tabKeys()).includes(firstDocumentTab), 'Studio tab closed');
  await goOverview();
  await findItem(docs[0].name);
  await scrollTo(section);
  assert.equal(await openStudioEntry(), firstDocumentTab, 'a closed document reuses its mount but replaces the start page');
  assert.equal((await api(`/sessions/${sessionID}/studio/mounts`)).items.filter(item => item.itemID === docs[0].id).length, 1, 'reopening reuses the current conversation mount');
  assert.deepEqual((await api(`/sessions/${secondaryID}/studio/mounts`)).items, otherMounts, 'opening does not change the source conversation mounts');
  await goOverview();
  await scrollTo(search);
  await findItem(table.name);
  await openStudioEntry();
  await waitFor(() => js(`!!document.querySelector('[data-native-sheet="${table.id}"]')`), 'unfavorited table opens directly');
  assert.deepEqual((await api(`/sessions/${sessionID}/messages`)).messages, beforeMessages, 'opening Studio content sends no messages');
  const entries = (await api(`/sessions/${sessionID}/library`)).entries;
  assert.ok(entries.filter(entry => [docs[0].id, table.id].includes(entry.savedItemID)).every(entry => !entry.favoriteID), 'opening does not favorite content');
  check('unfavorited documents and tables open in the current conversation without messages or favorites, preserve the source conversation and reuse existing tabs');

  await goOverview();
  await scrollTo(search);
  await findItem(docs[0].name);
  const menu = `[data-library-row]:has([data-library-open][title="${docs[0].name}"]) button[aria-haspopup="menu"]`;
  await scrollTo(`${section} ${menu}`);
  await click(`${section} ${menu}`);
  await clickText('收藏', '[role="menuitem"]');
  await waitFor(async () => await rowCount() === 0, 'favorited content leaves the Studio section');
  await waitFor(() => js(`!!document.querySelector('[data-library-favorites] ${menu}')`), 'content appears under favorites');
  await openStudioEntry(favoriteCard, firstDocumentTab);
  await goOverview();
  await waitFor(() => js(`!!document.querySelector('[data-library-favorites] ${menu}')`), 'returning keeps the filtered favorite');
  await scrollTo(`[data-library-favorites] ${menu}`);
  await click(`[data-library-favorites] ${menu}`);
  await clickText('取消收藏', '[role="menuitem"]');
  await waitFor(async () => await rowCount() === 1, 'unfavorited content returns to Studio even with its tab open');
  await scrollTo(`${section} ${menu}`);
  await click(`${section} ${menu}`);
  await clickText('归档', '[role="menuitem"]');
  await waitFor(async () => await rowCount() === 0, 'archived content leaves the Studio section');
  assert.equal(await js("!!document.querySelector('[role=alertdialog]')"), false, 'archive requires no confirmation');
  assert.ok((await api('/studio/items?scope=archived')).items.some(item => item.id === docs[0].id && item.archivedAt));
  await input(search, '不存在的内容');
  const emptyLabel = await js("import('/src/i18n/index.ts').then(m => m.translate('workspace.noResults'))");
  await waitFor(() => js(`document.querySelector('[data-workspace-overview][aria-busy=false] [role=status]')?.textContent === ${JSON.stringify(emptyLabel)}`), 'search empty state');
  await input(search, '');
  await waitFor(async () => await rowCount() > 0, 'clearing the query returns to Studio');
  await scrollTo(section);
  await screenshot('workspace-overview-studio');
  check('overview Studio supports favorite, unfavorite, archive and search empty states using the same canonical library');

  const browserIDs = async () => (await api(`/sessions/${sessionID}/browser/tabs`)).tabs.map(tab => tab.id);
  const initialBrowsers = await browserIDs();
  const startKey = await js(`document.querySelector('[data-workspace-start-tab]').dataset.workspaceTabKey`);
  await click('[data-workspace-add]');
  await waitFor(() => js("document.activeElement === document.querySelector('[data-overview-search]')"), 'plus selects the new tab search field');
  await waitFor(() => js("!!document.querySelector('section[aria-label=\"新标签页\"]')"), 'browser start page appears');
  assert.equal(await js("document.querySelector('[data-workspace-add]').getAttribute('aria-label')"), '新建标签页');
  assert.ok(await rowCount() > 0, 'the new tab includes Studio documents');
  assert.equal(await js("document.querySelectorAll('[data-library-studio]').length"), 1, 'one shared Studio picker');
  assert.deepEqual(await browserIDs(), initialBrowsers, 'plus reuses the visible start page');
  await scrollTo(favoriteCard);
  await openStudioEntry(favoriteCard);
  await waitFor(() => js(`!!document.querySelector('[data-page="${favorite.id}"]')`), 'a favorite replaces the start page');
  for (const entry of [docs[1], docs[2]]) {
    await goOverview();
    await scrollTo(search);
    await findItem(entry.name);
    await openStudioEntry();
    await waitFor(() => js(`!!document.querySelector('[data-page="${entry.id}"]')`), 'document opens from overview');
  }
  const mounts = (await api(`/sessions/${sessionID}/studio/mounts`)).items;
  for (const entry of [docs[1], docs[2]]) {
    const mount = mounts.find(item => item.itemID === entry.id);
    assert.ok(mount);
    assert.ok(await js(`!!document.querySelector('[data-workspace-tab-key="studio:${mount.id}"]')`), 'both documents retain their own tabs');
  }
  assert.deepEqual(await browserIDs(), initialBrowsers.filter(id => `browser:${id}` !== startKey), 'no blank browser remains after opening documents');
  assert.deepEqual((await api(`/sessions/${sessionID}/messages`)).messages, beforeMessages, 'opening content sends no messages');
  check('new tab opens two documents in separate tabs without creating a browser');

  const widget = mounts.find(item => item.kind === 'widget');
  assert.ok(widget);
  await goOverview();
  await scrollTo(search);
  await findItem(widget.title);
  assert.equal(await openStudioEntry(), 'studio:' + widget.id, 'a widget replaces the start page beside other Studio tabs');
  check('opening a widget beside other Studio tabs never shows a temporary extra tab');

  await waitFor(() => js("!!document.querySelector('[data-studio-widget-toolbar]')"), 'widget detail loaded');
  await goOverview();
  const shortcut = `[data-recent-widget="${widget.itemID}"]`;
  await waitFor(() => js(`!!document.querySelector('${shortcut}')`), 'recent widget appears on the start page');
  assert.equal(await js("document.querySelectorAll('[data-recent-widget]').length"), 1, 'repeated visits collapse and pages and sheets stay out');
  const widgetTab = 'studio:' + widget.id;
  await openStudioEntry(shortcut, widgetTab);
  await click(`[data-workspace-tab-key="${widgetTab}"] button[aria-label^="${closeTab} "]`);
  await waitFor(async () => !(await tabKeys()).includes(widgetTab), 'widget tab closed');
  await goOverview();
  assert.equal(await openStudioEntry(shortcut), widgetTab, 'the shortcut reopens the closed widget in place');
  check('recent widget switches to an existing tab or replaces only the current start tab');
};
