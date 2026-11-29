const assert = require("node:assert/strict");

module.exports = async ({ api, js, click, waitFor, check, screenshot }) => {
  const paint = () => js("(async()=>{await Promise.all(document.querySelector('[data-studio-empty]').getAnimations({subtree:true}).map(a=>a.finished));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))})()");
  const landing = async () => {
    await js(`(async()=>{const {router}=await import('/src/main.tsx');const {invalidateStudioItems}=await import('/src/studio/client.ts');await invalidateStudioItems(router.options.context.queryClient);await router.navigate({to:'/',search:{view:'studio'}})})()`);
    await waitFor(() => js("!!document.querySelector('[data-studio-new-content]')"), "Studio creation page");
  };
  const initialSessions = (await api("/sessions")).sessions.length;
  const initialItems = (await api("/studio/items")).items.length;
  const created = [];
  await landing();
  const sections = await js(`(()=>{
    const native=document.querySelector('[data-studio-new-content]');
    const ai=document.querySelector('[data-studio-ai-create]');
    return { native: ['data-page-create','data-page-import','data-sheet-create'].map(action=>!!native.querySelector('button['+action+']')),
      widgets: [...ai.querySelectorAll('[data-widget-template]')].map(b=>b.dataset.widgetTemplate),
      mixed: !!native.querySelector('[data-widget-template]') || !!ai.querySelector('[data-page-create],[data-sheet-create]') };
  })()`);
  assert.deepEqual(sections.native, [true, true, true]);
  assert.deepEqual(sections.widgets, ["report", "dashboard", "tasks", "timeline", "game", "blank"]);
  assert.equal(sections.mixed, false);
  const nativeActions = "[data-page-create],[data-sheet-create]";
  await js(`(()=>{const original=window.fetch;window.__restoreCreationFetch=()=>{window.fetch=original;};window.fetch=async(...args)=>{if(String(args[0]).endsWith('/studio/items') && args[1]?.method==='POST'){await new Promise(resolve=>window.__releaseCreation=resolve);throw new Error('Simulated creation failure');}return original(...args);};})()`);
  await click("[data-page-create]");
  await waitFor(() => js(`typeof window.__releaseCreation==='function' && [...document.querySelectorAll(${JSON.stringify(nativeActions)})].every(b=>b.disabled)`), "shared native creation pending");
  await js("window.__restoreCreationFetch();window.__releaseCreation()");
  await waitFor(() => js(`document.body.textContent.includes('Simulated creation failure') && [...document.querySelectorAll(${JSON.stringify(nativeActions)})].every(b=>!b.disabled)`), "failed creation remains retryable");
  assert.equal((await api("/studio/items")).items.length, initialItems);
  check("Studio creation page separates Pages and Sheets from widget starters and shares pending/error behavior");

  for (const [selector, kind] of [
    ["[data-page-create]", "page"], ["[data-sheet-create]", "sheet"],
  ]) {
    await click("[data-studio-create]");
    await waitFor(() => js("!!document.querySelector('[data-studio-new-content]')"), "start creating from sidebar");
    await click(selector);
    let id;
    await waitFor(async () => {
      id = await js("new URL(location.href).searchParams.get('item')");
      return id && !created.includes(id);
    }, "new native content selected");
    created.push(id);
    await waitFor(() => js(`!!document.querySelector(${JSON.stringify(kind === "page" ? `[data-page="${id}"] .pudding-crepe-content[contenteditable=true]` : `[data-native-sheet="${id}"] [data-cell-input]`)})`), "native editor ready");
    const item = await api(`/studio/items/${id}`);
    assert.equal(item.kind, kind);
    assert.ok(!item.sourceSessionID);
    assert.equal(await js("new URL(location.href).searchParams.get('widgetDraft')"), null);
    const { body } = await api(`/studio/items/${id}/content`);
    if (kind === "page") assert.equal(body, "");
    else {
      assert.equal(body.columns.length, 3);
      assert.equal(body.rows.length, 1);
      assert.deepEqual(body.rows[0].cells, {});
    }
  }
  assert.equal((await api("/sessions")).sessions.length, initialSessions);
  assert.equal((await api("/studio/items")).items.length, initialItems + 2);
  check("start creating returns from an open editor to create Pages and Sheets without creating conversations");

  await landing();
  await waitFor(() => js("!document.body.textContent.includes('Simulated creation failure')"), "creation error toast dismissed");
  await js("import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))");
  await waitFor(() => js("document.documentElement.classList.contains('dark')"), "dark creation page");
  await paint();
  await screenshot("studio-creation-dark");
  await js("import('/src/theme/theme.ts').then(m=>m.setTheme('light'))");
  await waitFor(() => js("!document.documentElement.classList.contains('dark')"), "light creation page");
  await paint();
  await screenshot("studio-creation-light");
  await js("import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))");
  await waitFor(() => js("document.documentElement.classList.contains('dark')"), "restore dark theme");
  const prompt = await require('./ui-text.cjs')(js, { blank: "studio.newPrompt", game: "studio.gamePrompt" });
  for (const template of ["report", "dashboard", "tasks", "timeline", "game", "blank"]) {
    await landing();
    await click(`[data-widget-template="${template}"]`);
    const target = template === "blank" ? "new" : `new:${template}`;
    await waitFor(() => js(`new URL(location.href).searchParams.get('widgetDraft')===${JSON.stringify(target)}`), "AI creation opens a request draft");
    await waitFor(() => js(`Array.from(document.querySelectorAll('textarea')).some(e=>e.value.includes(${JSON.stringify(template === "blank" ? prompt.text.blank : `template: "${template}"`)}))`), "AI request instruction visible");
    if (template === "game") {
      assert.equal(await js(`Array.from(document.querySelectorAll('textarea')).some(e=>e.value.includes(${JSON.stringify(prompt.text.game)}))`), true);
    }
  }
  assert.equal((await api("/sessions")).sessions.length, initialSessions);
  assert.equal((await api("/studio/items")).items.length, initialItems + 2);
  check("all five widget templates and blank widgets open request drafts without creating content or sending messages");

  await landing();
  for (const locale of ["en", "zh-TW", "zh-CN"]) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${JSON.stringify(locale)}))`);
    const { text } = await require('./ui-text.cjs')(js, { title: 'studio.template.game', hint: 'studio.template.game.hint' });
    await waitFor(() => js(`(() => {const card=document.querySelector('[data-widget-template="game"]');return card.textContent.includes(${JSON.stringify(text.title)})&&card.textContent.includes(${JSON.stringify(text.hint)});})()`), `game card follows ${locale}`);
  }
  check("Mini game card follows English, Traditional Chinese and Simplified Chinese");

  for (const id of created) {
    const item = await api(`/studio/items/${id}`);
    await api(`/studio/items/${id}`, "DELETE", { expectedRevision: item.revision });
    await js(`import('/src/state/studioTabsStore.ts').then(m=>m.useStudioTabsStore.getState().close(${JSON.stringify(id)}))`);
  }
  await landing();
};
