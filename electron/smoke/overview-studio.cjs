const assert = require('node:assert/strict');

module.exports = async ({ api, js, waitFor, click, clickFromStart, clickText, input, check, screenshot, goOverview, sessionID, secondaryID }) => {
  const section = '[data-library-studio]';
  const search = '[data-overview-search]';
  const rowCount = () => js(`document.querySelectorAll('${section} [data-library-open]').length`);
  const tabKeys = () => js(`Array.from(document.querySelectorAll('[data-workspace-tab-key]'), el => el.dataset.workspaceTabKey)`);
  const studioCard = section + ' [data-library-open]';
  const favorites = '[data-library-shortcuts]';
  const favoriteCard = favorites + ' [data-library-open]';
  const match = id => `[role="option"][data-suggestion-id="studio:${id}"]`;
  const openStudioEntry = async (selector, existingTab) => {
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
  const findItem = async ({id, name}) => {
    await input(search, '');
    await input(search, name);
    await waitFor(() => js(`document.querySelectorAll('[data-address-matches] [role="option"]').length === 1
      && document.querySelector('${match(id)} button')?.title === ${JSON.stringify(name)}`), 'single matching Studio item ' + name);
    return match(id) + ' button';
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
  const origin = await js('location.origin');
  for (let i = 1; i <= 16; i++) await api(`/sessions/${sessionID}/library/favorites`, 'POST', {
    kind: 'web', url: `${origin}/bookmark/${i}`, title: `收藏网页 ${i}`,
  });
  const favorite = await api('/studio/items', 'POST', {kind:'page',nameMode:'manual',name:'已收藏文档',body:'Favorite'});
  await api(`/sessions/${sessionID}/library/favorites`, 'POST', {kind:'studio',savedItemID:favorite.id});
  const archived = await api('/studio/items', 'POST', {kind:'page',nameMode:'manual',name:'已归档文档',body:'Archived'});
  await api(`/studio/items/${archived.id}/archive`, 'POST', {expectedRevision:archived.revision});
  await api(`/sessions/${secondaryID}/studio/items/${docs[0].id}/open`, 'POST', {});
  const otherMounts = (await api(`/sessions/${secondaryID}/studio/mounts`)).items;
  const beforeMessages = (await api(`/sessions/${sessionID}/messages`)).messages;
  await js("import('/src/studio/client.ts').then(async m=>{const {router}=await import('/src/main.tsx');await m.invalidateStudioItems(router.options.context.queryClient)})");
  await waitFor(async () => await rowCount() === 8, 'Studio preview loads');
  assert.equal(await js("document.querySelectorAll('[data-workspace-overview] input').length"), 1, 'one search covers the overview');
  await scrollTo(section);
  const previewRows = selector => js(`Object.values(Object.groupBy(
    Array.from(document.querySelectorAll('${selector}')), card => card.getBoundingClientRect().top
  )).map(row => row.length)`);
  assert.deepEqual(await previewRows(studioCard), [4, 4], 'Studio starts with two rows of four items');
  const columns = await js(`document.querySelector('${favorites}').clientWidth`) >= 888 ? 8 : 6;
  assert.deepEqual(await previewRows(favoriteCard), [columns, columns], 'favorites show two rows of even-width shortcuts');
  const favoritePage = `${favorites} [data-saved-item-id="${favorite.id}"] [data-library-open]`;
  assert.equal(await js(`document.querySelector('${favoritePage}').innerText`), favorite.name, 'only the favorite title is visible');
  const star = await js("import('/src/i18n/index.ts').then(m => m.translate('workspace.library.saved'))");
  assert.equal(await js(`document.querySelectorAll('${favoriteCard} [role="img"][aria-label="${star}"]').length`), columns * 2,
    'every visible favorite carries a star');
  await js(`document.querySelector('${favoritePage}').focus()`);
  await waitFor(() => js(`import('/src/i18n/index.ts').then(({ translate }) => {
    const id = document.querySelector('${favoritePage}').getAttribute('aria-describedby');
    return document.getElementById(id)?.textContent.includes(translate('workspace.kind.page'));
  })`), 'focused favorite shows its type in the tooltip');
  assert.equal(await js("document.querySelector('[data-workspace-overview]').textContent.includes('workspace.kind.page')"), false, 'document kind has a translated label');
  const toggle = `${section} button[aria-expanded]:not([aria-haspopup])`;
  await scrollTo(toggle);
  await click(toggle);
  await waitFor(async () => await rowCount() === 9, 'view all includes seven documents, a table and the existing widget');
  assert.equal(await js(`document.querySelector('${section}').textContent.includes('已收藏文档')`), false, 'favorites are not duplicated');
  assert.equal(await js("document.querySelector('[data-workspace-overview]').textContent.includes('已归档文档')"), false, 'archived content stays hidden');
  await click(toggle);
  await waitFor(async () => await rowCount() === 8, 'collapsing Studio restores the two-row preview');
  check('overview Studio expands from two rows of four to all documents, tables and widgets, excluding favorites and archived content');

  const favoriteToggle = `${favorites} button[aria-expanded]:not([aria-haspopup])`;
  const favoriteCount = () => js(`document.querySelectorAll('${favoriteCard}').length`);
  await scrollTo(favoriteToggle);
  await click(favoriteToggle);
  await waitFor(async () => await favoriteCount() === 17, 'all website and Studio favorites are shown');
  assert.equal(await rowCount(), 8, 'expanding favorites keeps Studio collapsed');
  await input(search, favorite.name);
  await waitFor(() => js(`!!document.querySelector('${match(favorite.id)}')`), 'search includes a Studio favorite');
  assert.equal(await favoriteCount(), 17, 'search leaves expanded shortcuts in place');
  await input(search, '');
  await waitFor(async () => await favoriteCount() === 17, 'clearing search restores expanded shortcuts');
  await scrollTo(favoriteToggle);
  await click(favoriteToggle);
  await waitFor(async () => await favoriteCount() === columns * 2, 'favorites collapse independently');
  await scrollTo(search);
  await input(search, '收藏');
  await waitFor(() => js("document.querySelectorAll('[data-address-matches] [role=option]').length === 8"), 'matches are capped at eight');
  assert.equal(await favoriteCount(), columns * 2, 'typing leaves the preview collapsed');
  await input(search, '收藏网页 1');
  await waitFor(() => js(`document.querySelector('[data-address-matches] [role=option] button')?.title === ${JSON.stringify(origin + '/bookmark/1')}`),
    'an exact bookmark beyond the preview ranks ahead of partial matches');
  check('favorites expand and collapse independently and search covers items beyond the visible preview');
  const firstDocumentTab = await openStudioEntry(await findItem(docs[0]));
  await waitFor(() => js(`!!document.querySelector('[data-page="${docs[0].id}"]')`), 'unfavorited document opens in the workspace');
  assert.equal(await js("new URLSearchParams(location.search).get('session')"), sessionID);
  for (let i = 0; i < 2; i++) {
    await goOverview();
    const result = await findItem(docs[0]);
    assert.equal(await rowCount(), 8, 'searching an open item leaves Studio unchanged');
    await openStudioEntry(result, firstDocumentTab);
  }
  const closeTab = await js("import('/src/i18n/index.ts').then(m => m.translate('workspace.closeTab'))");
  await click(`[data-workspace-tab-key="${firstDocumentTab}"] button[aria-label^="${closeTab} "]`);
  await waitFor(async () => !(await tabKeys()).includes(firstDocumentTab), 'Studio tab closed');
  await goOverview();
  assert.equal(await openStudioEntry(await findItem(docs[0])), firstDocumentTab, 'a closed document reuses its mount but replaces the start page');
  assert.equal((await api(`/sessions/${sessionID}/studio/mounts`)).items.filter(item => item.itemID === docs[0].id).length, 1, 'reopening reuses the current conversation mount');
  assert.deepEqual((await api(`/sessions/${secondaryID}/studio/mounts`)).items, otherMounts, 'opening does not change the source conversation mounts');
  await goOverview();
  await scrollTo(search);
  await openStudioEntry(await findItem(table));
  await waitFor(() => js(`!!document.querySelector('[data-native-sheet="${table.id}"]')`), 'unfavorited table opens directly');
  assert.deepEqual((await api(`/sessions/${sessionID}/messages`)).messages, beforeMessages, 'opening Studio content sends no messages');
  const entries = (await api(`/sessions/${sessionID}/library`)).entries;
  assert.ok(entries.filter(entry => [docs[0].id, table.id].includes(entry.savedItemID)).every(entry => !entry.favoriteID), 'opening does not favorite content');
  check('unfavorited documents and tables open in the current conversation without messages or favorites, preserve the source conversation and reuse existing tabs');

  await goOverview();
  await scrollTo(search);
  await scrollTo(toggle);
  await click(toggle);
  await waitFor(async () => await rowCount() === 9, 'Studio actions are available for the full library');
  const menu = `[data-library-row][data-saved-item-id="${docs[0].id}"] button[aria-haspopup="menu"]`;
  await scrollTo(`${section} ${menu}`);
  await click(`${section} ${menu}`);
  await clickText('收藏', '[role="menuitem"]');
  await waitFor(() => js(`!document.querySelector('${section} ${menu}')`), 'favorited content leaves the Studio section');
  const savedMenu = `${favorites} ${menu}`;
  // Shortcuts retain their two-row preview during search. This older document is below the fold.
  await scrollTo(favoriteToggle);
  await click(favoriteToggle);
  await waitFor(async () => await favoriteCount() === 18, 'all favorites include the newly saved document');
  await waitFor(() => js(`!!document.querySelector('${savedMenu}')`), 'content appears under favorites');
  const savedCard = `${favorites} [data-saved-item-id="${docs[0].id}"] [data-library-open]`;
  await scrollTo(savedCard);
  await openStudioEntry(savedCard, firstDocumentTab);
  await goOverview();
  await waitFor(() => js(`!!document.querySelector('${savedMenu}')`), 'returning keeps the favorite');
  await scrollTo(savedMenu);
  await click(savedMenu);
  await clickText('取消收藏', '[role="menuitem"]');
  await waitFor(() => js(`!!document.querySelector('${section} ${menu}')`), 'unfavorited content returns to Studio even with its tab open');
  await scrollTo(`${section} ${menu}`);
  await click(`${section} ${menu}`);
  await clickText('归档', '[role="menuitem"]');
  await waitFor(() => js(`!document.querySelector('${section} ${menu}')`), 'archived content leaves the Studio section');
  assert.equal(await js("!!document.querySelector('[role=alertdialog]')"), false, 'archive requires no confirmation');
  assert.ok((await api('/studio/items?scope=archived')).items.some(item => item.id === docs[0].id && item.archivedAt));
  await input(search, '不存在的内容');
  await waitFor(() => js(`!!document.querySelector('[data-suggestion-id="google"]') && !document.querySelector('[data-address-matches] [role=option]')`),
    'no matches leaves just the Google action');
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
  await scrollTo(favoritePage);
  await openStudioEntry(favoritePage);
  await waitFor(() => js(`!!document.querySelector('[data-page="${favorite.id}"]')`), 'a favorite replaces the start page');
  for (const entry of [docs[1], docs[2]]) {
    await goOverview();
    await scrollTo(search);
    await openStudioEntry(await findItem(entry));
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
  assert.equal(await openStudioEntry(await findItem({id:widget.itemID, name:widget.title})), 'studio:' + widget.id, 'a widget replaces the start page beside other Studio tabs');
  check('opening a widget beside other Studio tabs never shows a temporary extra tab');

  await waitFor(() => js("!!document.querySelector('[data-studio-widget-toolbar]')"), 'widget detail loaded');
  const shortcut = `[data-recent-widget="${widget.itemID}"]`;
  await goOverview();
  await waitFor(() => js(`!!document.querySelector('${favoriteToggle}[aria-expanded=false]')`), 'a fresh start tab shows two rows');
  await scrollTo(favoriteToggle);
  await click(favoriteToggle);
  await waitFor(() => js(`!!document.querySelector('${shortcut}')`), 'recent widget appears on the start page');
  await scrollTo(shortcut);
  assert.equal(await js(`document.querySelectorAll('${favorites}').length`), 1, 'one grid for favorites and recents');
  assert.equal(await favoriteCount(), 17, 'all favorites are retained alongside recents');
  assert.ok(await js(`Array.from(document.querySelectorAll('${favoriteCard}')).every(card =>
    card.compareDocumentPosition(document.querySelector('${shortcut}')) & Node.DOCUMENT_POSITION_FOLLOWING)`),
    'favorites precede a more recently opened widget');
  assert.ok(await js(`(() => {
    const last = Array.from(document.querySelectorAll('${favoriteCard}')).at(-1);
    last.focus();
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    return document.activeElement === document.querySelector('[data-recent-widget],[data-recent-site]');
  })()`), 'keyboard navigation continues from the last favorite to the first recent shortcut');
  assert.equal(await js(`!!document.querySelector('${shortcut} [aria-label="${star}"]')`), false, 'unstarred widget has no badge');
  assert.equal(await js("document.querySelectorAll('[data-recent-widget]').length"), 1, 'repeated visits collapse and pages and sheets stay out');
  const widgetTab = 'studio:' + widget.id;
  await openStudioEntry(shortcut, widgetTab);
  await click(`[data-workspace-tab-key="${widgetTab}"] button[aria-label^="${closeTab} "]`);
  await waitFor(async () => !(await tabKeys()).includes(widgetTab), 'widget tab closed');
  await goOverview();
  await waitFor(() => js(`!!document.querySelector('${shortcut}')`), 'the original start tab stays expanded after switching back');
  await scrollTo(shortcut);
  assert.equal(await openStudioEntry(shortcut), widgetTab, 'the shortcut reopens the closed widget in place');
  check('recent widget switches to an existing tab or replaces only the current start tab');
};
