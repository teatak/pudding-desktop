const assert = require('node:assert/strict');

module.exports = async function ({ api, js, waitFor, click: clickControl, clickText, input, check, screenshot, window }) {
  const click = async selector => {
    if (selector.includes("data-assistant-option")) {
      await waitFor(() => js(`!!document.querySelector(${JSON.stringify(selector)})`), `part available: ${selector}`);
      await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:"nearest"})`);
    }
    await clickControl(selector);
    // Let Radix finish closing its previous layer before opening the next one.
    await js(`new Promise(resolve=>setTimeout(resolve,150))`);
  };
  await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('light'))`);
  const page = '[data-assistant-page]';
  const navigate = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${JSON.stringify(search)}}))`);
  const form = '[data-assistant-settings]';
  const cache = code => js(`import('/src/main.tsx').then(({router})=>{const client=router.options.context.queryClient;${code}})`);
  const scroll = selector => js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
  const openSettings = async () => {
    await click('[data-assistant-profile-trigger]');
    await waitFor(() => js(`!!document.querySelector('${form}')`), 'profile dialog');
    await click('[data-assistant-editor-tab=outfit]');
  };
  const waitSaved = () => waitFor(() => js(`!document.querySelector('[role=dialog]')`),'successful save closed the editor');
  const requestClose = async () => {
    await scroll('[role=dialog] [data-slot=dialog-close]');
    await click('[role=dialog] [data-slot=dialog-close]');
  };
  const closeDialog = async () => {
    await requestClose();
    await waitFor(() => js(`!document.querySelector('[role=dialog]')`), 'dialog closed');
  };
  const save = async () => { await click('[data-assistant-save]'); await waitSaved(); };
  await waitFor(() => js(`!!document.querySelector('[data-rail-assistant]')`), 'assistant sidebar entry');
  assert.equal((await api('/assistant')).assistant, null);
  assert.equal(await js(`document.querySelector('[data-rail-assistant]').textContent.trim()`), '小布');
  assert.equal(await js(`document.querySelector('[data-rail-assistant] .assistant-appearance').getBoundingClientRect().width`), 22);
  await click('[data-rail-assistant]');
  await waitFor(async () => Boolean((await api('/assistant')).assistant), 'defaults created on entry');
  assert.equal(await js(`!!document.querySelector('${form}')`), false);
  // No model configured: reuse model setup, never require assistant onboarding.
  assert.equal((await api('/assistant')).assistant.name, '');
  await waitFor(() => js(`!!document.querySelector('${page} textarea')`), 'assistant model setup composer');
  assert.ok(await js(`import('/src/i18n/index.ts').then(({translate}) => {
    const root = document.querySelector('${page}');
    const greeting = translate('assistant.welcome.title').replace('{name}', translate('assistant.defaultName'));
    return [...root.querySelectorAll('h1')].some(h => h.textContent === greeting)
      && [...root.querySelectorAll('h2')].some(h => h.textContent === translate('draft.modelProviders'));
  })`), 'the assistant greeting accompanies the provider choices');
  assert.equal(await js(`document.querySelectorAll('${page} form [data-slot="mascot-scene-v1"]').length`), 1);
  const composerPosition = () => js(`(() => {
    const { left, right, bottom } = document.querySelector('${page} [data-composer-text-input]').getBoundingClientRect();
    return { left, right, bottom };
  })()`);
  const setupPosition = await composerPosition();
  await screenshot('assistant-model-setup-light');
  await api('/providers','POST',{id:'assistant-smoke',displayName:'Assistant fixture',protocol:'openai-compatible',baseURL:'http://127.0.0.1:9/v1',apiKey:'fixture',models:[{id:'fixture'},{id:'fixture-second'}]});
  await cache(`client.invalidateQueries({queryKey:['providers']});`);
  await waitFor(() => js(`!!document.querySelector('${page} [data-session-id] [data-conversation-composer] textarea')`), 'bound assistant conversation composer');
  assert.deepEqual(await composerPosition(), setupPosition, 'configuring the first model keeps the assistant input in place');
  const initial = await api('/assistant');
  assert.equal(initial.assistant.appearance.eyewear,'classic');
  const sessionID = initial.assistant.sessionID;
  assert.ok(sessionID);
  assert.equal(await js(`document.querySelectorAll('${page} .pudding-composer-mascot-anchor .assistant-appearance').length`),1);
  assert.equal((await api('/sessions')).sessions.some(s=>s.id===sessionID), false);
  assert.equal(await js(`document.querySelector('${page} .pudding-chat-pane-header .assistant-appearance')`), null);
  const titleGap = await js(`document.querySelector('[data-assistant-title]').getBoundingClientRect().left-document.querySelector('${page}').getBoundingClientRect().left`);
  assert.ok(titleGap >= 8 && titleGap <= 20, 'title uses text inset without an empty icon slot: '+titleGap);
  await screenshot('assistant-chat-light');
  check('default assistant opens directly into one conversation; title has no icon or empty icon slot');

  await waitFor(() => js(`!!document.querySelector('[data-assistant-welcome]')`), 'empty assistant welcome');
  for (const [locale, name, prompts] of [
    ['zh-CN', '小布', ['陪我聊聊吧','我有件事想理一理：','请记住，我希望你……']],
    ['zh-TW', '小布', ['陪我聊聊吧','我有件事想理一理：','請記住，我希望你……']],
    ['en', 'Puddy', ['Let’s chat.','Help me think through this:','Please remember, I’d like you to…']],
  ]) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('${locale}'))`);
    assert.ok(await js(`document.querySelector('[data-assistant-welcome] h2').textContent.includes('${name}')`));
    for (const [index, suggestion] of ['chat','organize','remember'].entries()) {
      await input(page+' textarea','');
      await click(`[data-assistant-suggestion="${suggestion}"]`);
      await waitFor(() => js(`document.activeElement===document.querySelector('${page} textarea')`), 'suggestion focuses composer');
      assert.equal(await js(`document.querySelector('${page} textarea').value`), prompts[index]);
      assert.equal(await js(`document.querySelector('${page} textarea').selectionStart`), prompts[index].length);
    }
  }
  assert.equal((await api(`/sessions/${sessionID}/turns`)).turns.length,0,'suggestions never send automatically');
  await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))`);
  await input(page+' textarea','已有草稿'); await click('[data-assistant-suggestion="organize"]');
  assert.equal(await js(`document.querySelector('${page} textarea').value`),'已有草稿\n我有件事想理一理：');
  await input(page+' textarea','');
  await js(`window.__welcomeFetch=window.fetch;window.__welcomeRequests=[];window.fetch=(url,init)=>new URL(url,location.href).pathname.endsWith('/sessions/${sessionID}/turns')?new Promise(resolve=>window.__welcomeRequests.push(()=>resolve(window.__welcomeFetch(url,init)))):window.__welcomeFetch(url,init);true`);
  await cache(`const query=client.getQueryCache().find({queryKey:['session','${sessionID}','turns','pages']});void query.fetch();`);
  await waitFor(() => js(`window.__welcomeRequests.length>0`), 'history request held');
  assert.equal(await js(`!!document.querySelector('[data-assistant-welcome]')`),false,'loading history is not an empty conversation');
  await js(`window.fetch=window.__welcomeFetch;for(const release of window.__welcomeRequests)release();delete window.__welcomeRequests`);
  await waitFor(() => js(`!!document.querySelector('[data-assistant-welcome]')`), 'welcome after confirmed empty history');
  await screenshot('assistant-welcome-light');
  await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))`);
  window.setContentSize(760,820);
  await js(`new Promise(resolve=>setTimeout(resolve,200))`);
  await screenshot('assistant-welcome-dark-narrow');
  window.setContentSize(1440,920); await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('light'))`);
  check('localized empty welcome fills and focuses drafts without sending or replacing text, and stays hidden while history loads');

  await input(page+' textarea','切换模型时保留草稿');
  await js(`window.__modelInput=document.querySelector('${page} textarea');window.__modelInput.setSelectionRange(2,4);
    window.__modelConversation=document.querySelector('${page} .pudding-conversation');window.__modelRemoved=false;
    window.__modelObserver=new MutationObserver(records=>{if(records.some(record=>Array.from(record.removedNodes).some(node=>node===window.__modelConversation||node.contains?.(window.__modelInput))))window.__modelRemoved=true});
    window.__modelObserver.observe(document.body,{childList:true,subtree:true});
    window.__modelFetch=window.fetch;window.__modelOpenCount=0;window.fetch=(url,init)=>{if(String(url).endsWith('/assistant/open'))window.__modelOpenCount++;return window.__modelFetch(url,init)};true`);
  for (const [model,theme] of [['fixture-second','light'],['fixture','dark']]) {
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('${theme}'))`);
    await click(page+' .pudding-composer-model-picker');
    if (await js(`!!document.querySelector('[data-model-catalog-open]')`)) await click('[data-model-catalog-open]');
    if (theme === 'light') {
      await click('[data-model-source="local_agent:codex"]');
      assert.equal(await js(`document.querySelector('[data-model-source="local_agent:codex"]').getAttribute('aria-pressed')`), 'true');
      await click('[data-model-source="assistant-smoke"]');
    }
    await click(`[data-model-option="assistant-smoke:${model}"]`);
    await waitFor(async ()=>(await api(`/sessions/${sessionID}`)).model===model,'assistant model changed');
    await waitFor(()=>js(`document.querySelector('${page} .pudding-composer-model-picker').getAttribute('aria-expanded')==='false'`),'model picker closes after selection');
    await waitFor(()=>js(`document.activeElement===window.__modelInput`),'model picker restores input focus');
    assert.equal(await js(`window.__modelRemoved`),false,'model switch keeps the conversation and input mounted');
    assert.equal(await js(`document.querySelector('${page} textarea')===window.__modelInput`),true);
    assert.equal(await js(`window.__modelInput.value`),'切换模型时保留草稿');
    assert.deepEqual(await js(`[window.__modelInput.selectionStart,window.__modelInput.selectionEnd]`),[2,4]);
    assert.equal(await js(`window.__modelOpenCount`),0,'model switch does not reopen the assistant');
    await screenshot('assistant-model-switch-'+theme);
  }
  await js(`window.__modelObserver.disconnect();window.fetch=window.__modelFetch;true`);
  await input(page+' textarea','');
  await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('light'))`);
  check('switching assistant models in both themes preserves the input, draft and caret without remounting or reopening the conversation');

  await click('[data-assistant-title]');
  assert.equal(await js(`!!document.querySelector('${form}')`),false,'name no longer opens profile');
  await click('[data-assistant-menu]');
  assert.equal(await js(`!!document.querySelector('[data-assistant-edit]')`),false,'profile edit removed from menu');
  await click('[data-session-menu-action="search"]');
  await waitFor(() => js(`!!document.querySelector('${page} [role=search]')`), 'find opens');
  await click(page+' button[aria-label="关闭对话搜索"]');
  await waitFor(() => js(`!document.querySelector('${page} [role=search]')`), 'find closed');
  await click('[data-assistant-menu]'); await click('[data-session-menu-action="app-grants"]');
  await waitFor(() => js(`!!document.querySelector('[data-computer-app-grants]')`), 'app permissions opens');
  await closeDialog();
  await openSettings();
  assert.equal(await js(`!!document.querySelector('${form} button[type=submit]')`),true);
  assert.equal(await js(`document.querySelector('[name=assistantName]').placeholder`),'小布');
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('[data-assistant-part]'), tab => tab.dataset.assistantPart)`),
    ['body','palette','eyes','mouth','headwear','arms','backwear','eyewear','faceSticker']);
  const layout = await js(`(() => {const f=document.querySelector('${form}').getBoundingClientRect();const d=document.querySelector('[role=dialog]').getBoundingClientRect();const a=document.querySelector('[data-assistant-preview]').getBoundingClientRect();const n=document.querySelector('[name=assistantName]').getBoundingClientRect();return {ratio:f.width/d.width,appearanceTop:a.top,nameBottom:n.bottom}})()`);
  assert.ok(layout.ratio > .85, 'form fills dialog width');
  assert.ok(layout.nameBottom < layout.appearanceTop, 'name is above the appearance preview');
  assert.equal(await js(`!!document.querySelector('[data-assistant-part-preview=body] [data-part-asset^=face-]')`),false);
  await screenshot('assistant-settings-light');
  const partsHeight = await js(`document.querySelector('[role=dialog]').getBoundingClientRect().height`);
  for (const part of ['body','eyes','mouth']) {
    await click(`[data-assistant-part="${part}"]`);
    assert.equal(await js(`!!document.querySelector('[data-assistant-option="${part}:none"]')`), false);
    assert.equal(await js(`document.querySelector('[role=dialog]').getBoundingClientRect().height`),partsHeight);
    assert.equal(await js(`!!document.querySelector('[data-assistant-part-preview="${part}"] .mascot-scene-v1-adapter')`),false);
    if(part==='eyes'||part==='mouth') await screenshot('assistant-part-'+part+'-light');
  }
  for (const part of ['headwear','arms','faceSticker']) {
    await click(`[data-assistant-part="${part}"]`);
    await click(`label:has([data-assistant-option="${part}:none"])`);
    assert.equal(await js(`document.querySelector('[role=dialog]').getBoundingClientRect().height`),partsHeight);
  }
  await click('[data-assistant-part="eyewear"]');
  assert.equal(await js(`document.querySelectorAll('[data-assistant-option^="eyewear:"]').length`),7);
  const maskArtwork = '[data-assistant-preview] [data-layer-id="front-plane"] > .mascot-scene-layer-state > svg';
  const glassArtwork = '[data-assistant-preview] [data-layer-id="face-glass-plane"] > .mascot-scene-layer-state > svg';
  for (const eyewear of ['none','classic','goggles']) {
    await click(`label:has([data-assistant-option="eyewear:${eyewear}"])`);
    assert.equal(await js(`!!document.querySelector(${JSON.stringify(maskArtwork)})`),eyewear==='classic');
    assert.equal(await js(`!!document.querySelector(${JSON.stringify(glassArtwork)})`),eyewear==='classic');
    assert.equal(await js(`!!document.querySelector('[data-assistant-preview] [data-layer-id="eyewear-goggles-plane"]')`),eyewear==='goggles');
    assert.equal(await js(`document.querySelectorAll('[data-assistant-preview] [data-layer-id="face-eyes-plane"], [data-assistant-preview] [data-layer-id="face-mouth-plane"]').length`),2);
    assert.equal(await js(`document.querySelector('[role=dialog]').getBoundingClientRect().height`),partsHeight);
    await screenshot('assistant-mask-'+eyewear+'-light');
  }
  assert.equal(await js(`!!document.querySelector('[data-assistant-preview] [data-layer-id=eyewear-goggles-plane]')`),true);
  assert.equal(await js(`document.querySelector('label:has([data-assistant-option="eyewear:goggles"]) [data-assistant-part-preview=eyewear]').querySelectorAll('[data-part-asset]').length`),1);
  await screenshot('assistant-eyewear-light');
  await click('[data-assistant-part="headwear"]'); await click('label:has([data-assistant-option="headwear:antenna"])');
  await click('[data-assistant-part="palette"]'); await click('label:has([data-assistant-option="palette:mint"])');
  await scroll('[name=assistantName]'); await input('[name=assistantName]', '小布同学');
  await click('[data-assistant-save]');
  await waitSaved();
  const beforeFailure = await api('/assistant');
  await openSettings();
  await js(`window.__assistantFetch=window.fetch;window.__assistantFail='before';window.fetch=async(url,init)=>{if(String(url).endsWith('/assistant')&&init?.method==='PUT'&&window.__assistantFail){const phase=window.__assistantFail;window.__assistantFail=null;if(phase==='after')await window.__assistantFetch(url,init);throw new TypeError('fixture lost response')}return window.__assistantFetch(url,init)};true`);
  await input('[name=assistantName]', '小布同学2');
  await click('[data-assistant-save]');
  await waitFor(() => js(`!!document.querySelector('${form} [role=alert]')`), 'failed save');
  assert.deepEqual(await api('/assistant'), beforeFailure);
  assert.equal(await js(`document.querySelector('[name=assistantName]').value`), '小布同学2');
  await js(`window.__assistantFail='after'`); await scroll('[data-assistant-retry]'); await click('[data-assistant-retry]');
  await waitFor(async () => (await api('/assistant')).assistant.revision===beforeFailure.assistant.revision+1, 'lost reply committed');
  await waitFor(() => js(`!!document.querySelector('${form} [role=alert]')`), 'lost reply retained form');
  await scroll('[data-assistant-retry]'); await click('[data-assistant-retry]'); await waitSaved();
  assert.equal(await js(`!!document.querySelector('${form}')`),false,'successful retry closes settings');
  const saved = await api('/assistant');
  assert.equal(saved.assistant.revision, beforeFailure.assistant.revision+1); assert.equal(saved.assistant.sessionID,sessionID);
  assert.equal(saved.assistant.appearance.eyewear,'goggles');
  assert.equal(saved.assistant.appearance.palette,'mint'); assert.equal(saved.assistant.appearance.arms,'none');
  assert.equal(saved.assistant.appearance.faceSticker,'none'); assert.deepEqual(saved.memories, beforeFailure.memories);
  assert.equal(await js(`document.querySelector('[data-rail-assistant]').textContent.trim()`),'小布同学2');
  assert.equal(await js(`document.querySelector('[data-assistant-title]').textContent`),'小布同学2');
  assert.ok(await js(`document.querySelector('[data-assistant-welcome] h2').textContent.includes('小布同学2')`),'welcome uses customized name');
  check('edit icon opens full-width profile; ellipsis keeps find and permissions; failed and lost saves retain changes');

  await input(page+' textarea','助手对话回归');
  await waitFor(() => js(`!document.querySelector('${page} button[type=submit]').disabled`),'send enabled');
  await click(page+' button[type=submit]');
  await waitFor(async () => (await api(`/sessions/${sessionID}/messages`)).messages.some(m=>m.role==='assistant'), 'mock assistant reply');
  await waitFor(async () => !(await api(`/sessions/${sessionID}`)).running, 'reply completed');
  assert.equal(await js(`!!document.querySelector('[data-assistant-welcome]')`),false,'first message removes welcome');
  check('assistant uses existing conversation submission and streaming');
  for (const locale of ['en','zh-TW','zh-CN']) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${JSON.stringify(locale)}))`);
    assert.equal(await js(`document.querySelector('[data-rail-assistant]').textContent.trim()`),'小布同学2');
  }
  await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))`);
  await waitFor(() => js(`document.documentElement.style.colorScheme==='dark'`),'dark theme');
  await screenshot('assistant-chat-dark');
  window.setContentSize(760,820);
  await openSettings(); await click('[data-assistant-part="headwear"]');
  assert.equal(await js(`document.querySelector('[data-assistant-option="headwear:antenna"]').checked`),true);
  await screenshot('assistant-settings-dark-narrow');
  await click('[data-assistant-part="eyes"]');
  await screenshot('assistant-part-eyes-dark');
  await closeDialog(); window.setContentSize(1440,920);
  await click('[data-rail-header-action]');
  await waitFor(() => js(`!document.querySelector('${page}')`),'new conversation remains independent');
  assert.equal(await js(`document.querySelectorAll('.pudding-draft-stage [data-slot="mascot-scene-v1"]').length`),0);
  await screenshot('ordinary-draft-no-mascot');
  await click('[data-rail-assistant]');
  await waitFor(() => js(`!!document.querySelector('${page} textarea')`),'return to assistant');
  await new Promise(resolve=>{window.webContents.once('did-finish-load',resolve);window.webContents.reload()});
  await waitFor(() => js(`!!document.querySelector('${page} textarea')`),'reload restores conversation');
  assert.deepEqual(await api('/assistant'), saved);
  assert.equal((await api('/sessions')).sessions.some(s=>s.id===sessionID), false);
  check('locales, dark narrow layout, switching and renderer reload preserve one identity and conversation');
  for (const eyewear of ['classic','none']) {
    await openSettings(); await click('[data-assistant-part="eyewear"]');
    await click(`label:has([data-assistant-option="eyewear:${eyewear}"])`);
    await screenshot('assistant-mask-'+eyewear+'-dark');
    await save();
    await waitFor(() => js(`!document.querySelector('${form}')`),'mask saved');
    assert.equal((await api('/assistant')).assistant.appearance.eyewear,eyewear);
    await new Promise(resolve=>{window.webContents.once('did-finish-load',resolve);window.webContents.reload()});
    await waitFor(() => js(`!!document.querySelector('${page} textarea')`),'mask restored');
    assert.equal(await js(`!!document.querySelector('[data-rail-assistant] [data-layer-id="front-plane"] > .mascot-scene-layer-state > svg')`),eyewear==='classic');
  }
  check('body excludes mask; classic visor, goggles and none are exclusive and persist across reload');
  const combinations = [
    { eyes: 'curved', mouth: 'smile', headwear: 'hat', arms: 'short', faceSticker: 'freckles' },
    { eyes: 'dots', mouth: 'surprised', headwear: 'beacon', arms: 'orb', faceSticker: 'stars' },
    { eyes: 'wink', mouth: 'grin', headwear: 'crown', arms: 'mitten', eyewear: 'glasses', faceSticker: 'hearts' },
    { eyes: 'sleepy', mouth: 'mew', headwear: 'bow', arms: 'claw', eyewear: 'sunglasses', faceSticker: 'lightning' },
    { eyes: 'mischief', mouth: 'fangs', headwear: 'horns', arms: 'claw', backwear: 'wings', eyewear: 'domino', faceSticker: 'flames' },
  ];
  for (const [index, selections] of combinations.entries()) {
    const theme = index % 2 === 0 ? 'light' : 'dark';
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('${theme}'))`);
    window.setContentSize(index % 2 === 0 ? 1440 : 760, index % 2 === 0 ? 920 : 820);
    await openSettings();
    if (selections.headwear === 'horns') {
      await click('[data-assistant-part=body]');
      await click('label:has([data-assistant-option="body:devil"])');
      await click('[data-assistant-part="palette"]');
      await click('label:has([data-assistant-option="palette:crimson"])');
    }
    for (const [part, option] of Object.entries(selections)) {
      await click(`[data-assistant-part="${part}"]`);
      const selector = `label:has([data-assistant-option="${part}:${option}"])`;
      await scroll(selector); await click(selector);
      assert.equal(await js(`document.querySelector('[role=dialog]').getBoundingClientRect().height`), partsHeight);
      const assets = await js(`Array.from(document.querySelectorAll('${selector} [data-part-asset]'),el=>el.dataset.partAsset)`);
      assert.ok(assets.length > 0);
      for (const asset of assets) assert.equal(await js(`!!document.querySelector('[data-assistant-preview] [data-asset-id="${asset}"] svg')`), true, asset);
      assert.equal(await js(`document.querySelectorAll('[data-assistant-option^="${part}:"]').length`), { eyes:7, mouth:7, eyewear:7, headwear:9, arms:8, backwear:2, faceSticker:9 }[part]);
      const cardLayout = await js(`(() => {const panel=document.querySelector('[data-assistant-parts] [role=tabpanel][data-state=active]');const cards=Array.from(panel.querySelectorAll('label'));return {height:cards[0].getBoundingClientRect().height,contentHeight:panel.scrollHeight,visibleHeight:panel.clientHeight}})()`);
      assert.equal(cardLayout.height,72,'compact part cards');
      assert.ok(cardLayout.contentHeight <= cardLayout.visibleHeight + 1,'all part cards fit without clipping');
      await screenshot(`assistant-new-${part}-${option}-${theme}`);
    }
    await save();
    await waitFor(() => js(`!document.querySelector('${form}')`), 'new parts saved');
    const snapshot = await api('/assistant');
    for (const [part, option] of Object.entries(selections)) assert.equal(snapshot.assistant.appearance[part], option);
    assert.equal(snapshot.assistant.sessionID, sessionID);
    await new Promise(resolve=>{window.webContents.once('did-finish-load',resolve);window.webContents.reload()});
    await waitFor(() => js(`!!document.querySelector('${page} textarea')`), 'new parts restored');
    await openSettings();
    for (const [part, option] of Object.entries(selections)) {
      await click(`[data-assistant-part="${part}"]`);
      assert.equal(await js(`document.querySelector('[data-assistant-option="${part}:${option}"]').checked`), true);
    }
    for (const locale of ['en','zh-TW','zh-CN']) {
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('${locale}'))`);
      assert.equal(await js(`document.querySelector('[data-assistant-option="faceSticker:${selections.faceSticker}"]').getAttribute('aria-label').startsWith('assistant.')`), false);
    }
    await screenshot(`assistant-new-combination-${index}-${theme}`);
    await closeDialog();
  }
  check('all additional parts render independently, preserve panel height, save and restore in light and dark narrow layouts');

  for (const [index, shape] of ['round','square','pudding','hexagon','cat','devil'].entries()) {
    const theme = index % 2 === 0 ? 'light' : 'dark';
    window.setContentSize(index % 2 === 0 ? 1440 : 760, index % 2 === 0 ? 920 : 820);
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('${theme}'))`);
    await openSettings();
    await click('[data-assistant-part="headwear"]'); await click('label:has([data-assistant-option="headwear:hat"])');
    await click('[data-assistant-part="eyewear"]'); await click('label:has([data-assistant-option="eyewear:goggles"])');
    await click('[data-assistant-part="body"]');
    // Palette-specific soft highlights may vary; the accessory material colors stay fixed.
    const accessoryColors = () => js(`Array.from(document.querySelectorAll('[data-assistant-preview] [data-asset-id="headwear-hat"] svg path, [data-assistant-preview] [data-asset-id="eyewear-goggles"] svg path')).filter(p=>p.getAttribute('stroke')!=='var(--mascot-metal-highlight)').map(p=>({fill:getComputedStyle(p).fill,stroke:getComputedStyle(p).stroke}))`);
    const fixedColors = await accessoryColors();
    await click(`label:has([data-assistant-option="body:${shape}"])`);
    assert.equal(await js(`document.querySelectorAll('[data-assistant-option^="body:"]').length`),8);
    const shapeDialogHeight = await js(`document.querySelector('[role=dialog]').getBoundingClientRect().height`);
    assert.equal(await js(`document.querySelectorAll('[data-assistant-option^="palette:"]').length`),0,'shape tab has no colors');
    await click('[data-assistant-part="palette"]');
    assert.equal(await js(`document.querySelector('[role=dialog]').getBoundingClientRect().height`),shapeDialogHeight,'color tab preserves dialog height');
    assert.equal(await js(`document.querySelectorAll('[data-assistant-option^="palette:"]').length`),16);
    const colorLayout = await js(`(() => { const p=document.querySelector('[data-assistant-parts] [role=tabpanel][data-state=active]'); return {height:p.clientHeight,scrollHeight:p.scrollHeight,width:p.clientWidth,scrollWidth:p.scrollWidth}; })()`);
    assert.ok(colorLayout.scrollHeight <= colorLayout.height + 1 && colorLayout.scrollWidth <= colorLayout.width + 1,'all color cards fit');
    for (const palette of ['blue','coral','yellow','violet','crimson','apricot','emerald']) {
      await click(`label:has([data-assistant-option="palette:${palette}"])`);

      assert.equal(await js(`!!document.querySelector('[data-assistant-preview] [data-asset-id="body-${shape}"] svg')`),true);
      assert.equal(await js(`document.querySelector('[data-assistant-preview] .assistant-appearance').dataset.palette`),palette);
      assert.equal(await js(`document.querySelector('[role=dialog]').getBoundingClientRect().height`),partsHeight);
      assert.deepEqual(await accessoryColors(),fixedColors,'red hat and gold goggles do not follow body palette');
      await screenshot(`assistant-body-${shape}-${palette}-${theme}`);
    }
    if (['pudding','hexagon','cat'].includes(shape)) {
      await click('[data-assistant-part="eyewear"]');
      await click('label:has([data-assistant-option="eyewear:classic"])');
      await click('[data-assistant-part="headwear"]');
      await click('label:has([data-assistant-option="headwear:antenna"])');
      await click('[data-assistant-part="body"]');
      await screenshot(`assistant-body-${shape}-classic-visor-${theme}`);
    }
    await click('[data-assistant-part="body"]');
    await click(`label:has([data-assistant-option="body:classic"])`);
    assert.equal(await js(`document.querySelector('[data-assistant-preview] .assistant-appearance').dataset.palette`),'emerald');
    await click(`label:has([data-assistant-option="body:${shape}"])`);
    await save();
    await waitFor(() => js(`!document.querySelector('${form}')`),'shape and color saved');
    const snapshot = await api('/assistant');
    assert.equal(snapshot.assistant.appearance.body,shape);
    assert.equal(snapshot.assistant.appearance.palette,'emerald');
    assert.equal(snapshot.assistant.sessionID,sessionID);
    await new Promise(resolve=>{window.webContents.once('did-finish-load',resolve);window.webContents.reload()});
    await waitFor(() => js(`!!document.querySelector('${page} textarea')`),'shape and color restored');
    assert.equal(await js(`!!document.querySelector('${page} [data-asset-id="body-${shape}"]')`),true);
    await openSettings();
    assert.equal(await js(`document.querySelector('[data-assistant-option="body:${shape}"]').checked`),true);
    assert.equal(await js(`document.querySelector('[data-assistant-preview] .assistant-appearance').dataset.palette`),'emerald');
    await closeDialog();
  }
  check('body shape and sixteen colors are independent, retain panel height and restore in the same assistant conversation');

  await openSettings();
  await scroll('[name=assistantName]'); await input('[name=assistantName]','');
  await click('[data-assistant-save]'); await waitSaved();
  assert.equal((await api('/assistant')).assistant.name,'');
  await openSettings();
  for (const locale of ['en','zh-TW','zh-CN']) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('${locale}'))`);
    const name = locale === 'en' ? 'Puddy' : '小布';
    assert.equal(await js(`document.querySelector('[name=assistantName]').value`),'');
    assert.equal(await js(`document.querySelector('[name=assistantName]').placeholder`),name);
    assert.equal(await js(`document.querySelector('[data-rail-assistant]').textContent.trim()`),name);
    assert.equal(await js(`document.querySelector('[data-assistant-title]').textContent`),name);
  }
  await scroll('[data-assistant-parts]');
  const dialogHeight = await js(`document.querySelector('[role=dialog]').getBoundingClientRect().height`);
  await js(`window.__assistantFetch=window.fetch;window.fetch=async(url,init)=>{if(String(url).endsWith('/assistant')&&init?.method==='PUT')await new Promise(resolve=>window.__assistantRelease=resolve);return window.__assistantFetch(url,init)};true`);
  await click('[data-assistant-part="palette"]');
  await click('label:has([data-assistant-option="palette:yellow"])');
  await click('[data-assistant-save]');
  await waitFor(()=>js(`!!window.__assistantRelease`),'pending explicit save');
  await requestClose();
  assert.equal(await js(`!!document.querySelector('${form}') && !document.querySelector('[role=alertdialog]')`), true, 'an in-flight save cannot be discarded');
  assert.equal(await js(`document.querySelector('[role=dialog]').getBoundingClientRect().height`),dialogHeight);
  assert.equal(await js(`!!document.querySelector('${form} [role=status]')`),false);
  await screenshot('assistant-save-gold-goggles');
  await js(`window.fetch=window.__assistantFetch;window.__assistantRelease();delete window.__assistantRelease`);
  await waitSaved();
  assert.equal(await js(`!!document.querySelector('[role=dialog]')`),false);
  assert.equal(await js(`document.querySelector('[data-rail-assistant] .assistant-appearance').dataset.palette`),'yellow');
  assert.equal(await js(`document.querySelector('${page} .pudding-composer-mascot-anchor .assistant-appearance').dataset.palette`),'yellow');
  const chooseUnsaved = async action => {
    const label = await js(`import('/src/i18n/index.ts').then(m=>m.translate(${JSON.stringify(`common.unsavedChanges.${action}`)}))`);
    await clickText(label, '[role=alertdialog] button');
    await waitFor(() => js(`!document.querySelector('[role=alertdialog]')`), 'unsaved changes confirmation closed');
  };
  await openSettings();
  await scroll('[name=assistantName]'); await input('[name=assistantName]','未保存的名字');
  await requestClose();
  await chooseUnsaved('keepEditing');
  assert.equal(await js(`document.querySelector('[name=assistantName]').value`), '未保存的名字');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await chooseUnsaved('discard');
  await waitFor(() => js(`!document.querySelector('${form}')`), 'editor closes after discarding');
  assert.equal((await api('/assistant')).assistant.name,'','discard does not save the draft name');

  await openSettings();
  await click('[data-assistant-part="palette"]');
  await click('label:has([data-assistant-option="palette:blue"])');
  const outside = {x:8,y:100,button:'left',clickCount:1};
  window.webContents.sendInputEvent({type:'mouseDown',...outside});
  window.webContents.sendInputEvent({type:'mouseUp',...outside});
  await chooseUnsaved('discard');
  await waitFor(() => js(`!document.querySelector('${form}')`), 'editor closes after discarding the appearance');
  assert.equal((await api('/assistant')).assistant.appearance.palette, 'yellow');
  await openSettings();
  await closeDialog();
  check('explicit saves update the sidebar and chat; close, Escape and outside clicks protect unsaved changes; a clean editor closes immediately');

  window.setContentSize(1440,920);
  const work = await api('/sessions','POST',{title:'Ordinary conversation',provider:'assistant-smoke',model:'fixture'});
  const split = await api('/sessions','POST',{title:'Split conversation',provider:'assistant-smoke',model:'fixture'});
  await navigate({session:work.id,split:split.id});
  await waitFor(()=>js(`document.querySelectorAll('[data-chat-pane-role] textarea').length===2`),'ordinary and split composers');
  assert.equal(await js(`document.querySelectorAll('[data-chat-pane-role] [data-slot="mascot-scene-v1"]').length`),0);
  assert.equal(await js(`getComputedStyle(document.querySelector('[data-chat-pane-role=primary] .pudding-conversation')).getPropertyValue('--pudding-composer-bottom-dock-inline-safe').trim()`),'0px');
  await screenshot('ordinary-split-no-mascot');
  const content = await api('/studio/items','POST',{kind:'page',name:'Assistant scope fixture',body:'Ordinary Studio conversation.'});
  await js(`import('/src/state/aiRequestTargetStore.ts').then(m=>m.useAIRequestTargetStore.getState().select('studio:workspace',${JSON.stringify(work.id)}))`);
  await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({presentation:'inline',mode:'full'}))`);
  await navigate({view:'studio',item:content.id});
  await waitFor(()=>js(`!!document.querySelector('[data-studio-conversation] textarea')`),'Studio composer');
  assert.equal(await js(`document.querySelectorAll('[data-studio-conversation] [data-slot="mascot-scene-v1"]').length`),0);
  await screenshot('studio-no-mascot');
  await navigate({view:'assistant'});
  await waitFor(()=>js(`!!document.querySelector('${page} .pudding-composer-mascot-anchor .assistant-appearance')`),'assistant appearance retained');
  assert.equal((await api('/assistant')).assistant.sessionID,sessionID);
  check('ordinary draft, primary, split and Studio conversations omit mascots; assistant retains its avatar and fixed conversation');

};
