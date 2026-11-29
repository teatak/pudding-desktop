const assert = require('node:assert/strict');

module.exports = async ({ api, js, waitFor, click, check, screenshot, window }) => {
  const notice = '[data-assistant-seasonal]';
  const visible = () => js(`!!document.querySelector('${notice}')`);
  const composerGeometry = () => js(`(() => {
    const input=document.querySelector('[data-assistant-page] textarea');
    const rect=input.getBoundingClientRect();
    const form=input.closest('form').getBoundingClientRect();
    return {top:rect.top,height:rect.height,formTop:form.top,formHeight:form.height};
  })()`);

  const date = async (year, month, day) => {
    await js(`(() => {
      const RealDate = window.__halloweenRealDate ||= Date;
      window.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [${year},${month - 1},${day},12])); } };
      window.dispatchEvent(new Event('focus'));
    })()`);
    await js(`new Promise(r=>setTimeout(r,80))`);
  };
  const reload = async () => {
    await new Promise(resolve => { window.webContents.once('did-finish-load', resolve); window.webContents.reload(); });
    await waitFor(() => js(`!!document.querySelector('[data-assistant-page] textarea')`), 'assistant restored');
  };
  await waitFor(() => js(`!!document.querySelector('[data-rail-assistant]')`), 'assistant entry');
  await api('/providers', 'POST', { id:'holiday-smoke', displayName:'Fixture', protocol:'openai-compatible', baseURL:'http://127.0.0.1:9/v1', apiKey:'fixture', models:[{id:'fixture'}] });
  await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['providers']}))`);
  await date(2026, 10, 25);
  await click('[data-rail-assistant]');
  await waitFor(() => js(`!!document.querySelector('[data-assistant-page] textarea')`), 'assistant ready');
  assert.equal(await visible(), false);
  const hiddenGeometry=await composerGeometry();
  await date(2026, 10, 26);
  await waitFor(visible, 'October 26 reminder');
  assert.deepEqual(await composerGeometry(),hiddenGeometry,'showing the notice does not move or resize the composer');
  await date(2026, 10, 31); assert.equal(await visible(), true);
  await date(2026, 11, 1); assert.equal(await visible(), false);
  await date(2026, 10, 26);
  check('reminder appears October 26–31, expires November 1 and updates when an open window regains focus');
  for (const [locale, theme, width] of [['zh-CN','light',1440],['en','dark',760],['zh-TW','light',760]]) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('${locale}'))`);
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('${theme}'))`);
    window.setContentSize(width, 920);
    await js(`new Promise(r=>setTimeout(r,250))`);
    const bounds = await js(`(() => {
      const n=document.querySelector('${notice}').getBoundingClientRect();
      const c=document.querySelector('[data-assistant-page] textarea').getBoundingClientRect();
      const mascot=document.querySelector('[data-assistant-page] .pudding-composer-mascot-anchor').getBoundingClientRect();
      const parent=document.querySelector('${notice}').parentElement.getBoundingClientRect();
      return {right:n.right, width:innerWidth, bottom:n.bottom, composer:c.top, mascotLeft:mascot.left, height:n.height, center:(n.left+n.right)/2, parentCenter:(parent.left+parent.right)/2,position:getComputedStyle(document.querySelector('${notice}')).position,parentTop:parent.top};
    })()`);
    assert.ok(bounds.right <= bounds.width);
    assert.ok(Math.abs(bounds.center - bounds.parentCenter) < 1, 'notice is centered');
    assert.ok(bounds.height <= 32, 'notice stays compact at wide and narrow widths');
    assert.equal(bounds.position,'absolute');
    assert.ok(bounds.bottom <= bounds.parentTop-7,'notice floats above the composer column');
    assert.ok(bounds.bottom <= bounds.composer);
    assert.ok(bounds.right <= bounds.mascotLeft, 'notice does not cover the mascot');
    await screenshot(`halloween-${locale}-${theme}`);
  }
  const beforeCloseGeometry=await composerGeometry();
  const beforeClose = await api('/assistant');
  await click('[data-seasonal-dismiss]');
  assert.equal(await visible(), false);
  assert.deepEqual(await composerGeometry(),beforeCloseGeometry,'dismissal does not move or resize the composer');
  assert.deepEqual((await api('/assistant')).assistant.appearance, beforeClose.assistant.appearance);
  await reload(); await date(2026, 10, 26);
  assert.equal(await visible(), false);
  await date(2027, 10, 26); await waitFor(visible, 'next year reminder');
  check('notice floats without moving or resizing the composer on show, close or dress; closing persists after renderer restart');

  await js(`(() => { window.__holidayFetch=window.fetch; window.fetch=(url,init)=> {
    if(new URL(String(url),location.href).pathname.endsWith('/assistant') && init?.method==='PUT')
      return Promise.resolve(new Response(JSON.stringify({error:{code:'test_failure',message:'Fixture failure'}}),{status:500,headers:{'Content-Type':'application/json'}}));
    return window.__holidayFetch(url,init);
  }; })()`);
  await click('[data-seasonal-dress]');
  await waitFor(() => js(`!!document.querySelector('[data-sonner-toast]') && !document.querySelector('[data-seasonal-dress]').disabled`), 'failure feedback');
  assert.equal(await visible(), true);
  assert.deepEqual((await api('/assistant')).assistant.appearance, beforeClose.assistant.appearance);
  await js(`void (window.fetch=window.__holidayFetch)`);
  const fresh = await api('/assistant');
  await api('/assistant', 'PUT', {expectedRevision:fresh.assistant.revision, name:'小南', userName:'测试用户', communicationPreference:'请简短回答', appearance:fresh.assistant.appearance});
  const beforeDressGeometry=await composerGeometry();
  await click('[data-seasonal-dress]');
  await waitFor(async () => !(await visible()), 'outfit saved and notice hidden');
  assert.deepEqual(await composerGeometry(),beforeDressGeometry,'dressing does not move or resize the composer');
  const saved = await api('/assistant');
  assert.deepEqual(saved.assistant.appearance, {version:1,palette:'crimson',body:'hexagon',eyes:'mischief',mouth:'fangs',headwear:'horns',arms:'claw',backwear:'wings',eyewear:'domino',faceSticker:'flames'});
  assert.equal(saved.assistant.name, '小南');
  assert.equal(saved.assistant.userName, '测试用户');
  assert.equal(saved.memories.find(m=>m.id==='communication_preference').content, '请简短回答');
  assert.equal(saved.assistant.sessionID, beforeClose.assistant.sessionID);
  await click('[data-assistant-profile-trigger]');
  await waitFor(()=>js(`!!document.querySelector('[data-assistant-settings]')`),'devil profile');
  await click('[data-assistant-editor-tab="outfit"]');
  await click('[data-assistant-part="arms"]');
  window.setContentSize(1440,920);
  for (const theme of ['light','dark']) {
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('${theme}'))`);
    await js(`new Promise(r=>setTimeout(r,250))`);
    const fills=await js(`Array.from(document.querySelectorAll('[data-assistant-preview] [data-asset-id$="back-wing"] svg g > path:first-child'),p=>getComputedStyle(p).fill)`);
    assert.deepEqual(fills,['rgb(36, 36, 43)','rgb(36, 36, 43)']);
    await screenshot(`devil-wings-${theme}`);
  }
  await click('[role=dialog] button[data-slot=dialog-close]');
  check('devil keeps crimson skin with black back wings and separate claws in both themes');
  // Changing back manually must not bring the reminder back after a successful dressing.
  await api('/assistant','PUT',{expectedRevision:saved.assistant.revision,name:saved.assistant.name,userName:saved.assistant.userName,communicationPreference:'请简短回答',appearance:beforeClose.assistant.appearance});
  await reload(); await date(2027,10,26);
  assert.equal(await visible(), false);
  check('failed save remains retryable; successful dressing preserves latest profile fields and stays dismissed even after changing back and restarting');
  await date(2027,12,19); assert.equal(await visible(),false);
  await date(2027,12,20); await waitFor(visible,'Christmas starts');
  assert.equal(await js(`document.querySelector('${notice}').dataset.assistantSeasonal`),'christmas');
  await date(2027,12,25); assert.equal(await visible(),true);
  await date(2027,12,26); assert.equal(await visible(),false);
  await date(2027,12,20);
  for (const [locale,theme] of [['zh-CN','light'],['en','dark'],['zh-TW','light']]) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('${locale}'))`);
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('${theme}'))`);
    await js(`new Promise(r=>setTimeout(r,250))`);
    await screenshot(`christmas-notice-${locale}-${theme}`);
  }
  await click('[data-seasonal-dismiss]');
  await reload(); await date(2027,12,20); assert.equal(await visible(),false);
  await date(2028,10,26); await waitFor(visible,'independent Halloween reminder');
  await date(2028,12,20); await waitFor(visible,'next Christmas reminder');
  await click('[data-seasonal-dress]');
  await waitFor(async()=>!(await visible()),'Santa outfit saved');
  const santa=await api('/assistant');
  assert.deepEqual(santa.assistant.appearance,{palette:'apricot',body:'plump',eyes:'jolly',mouth:'laugh',headwear:'santa',arms:'santa',eyewear:'halfmoon',faceSticker:'beard'});
  assert.equal(santa.assistant.name,'小南');
  assert.equal(santa.assistant.sessionID,beforeClose.assistant.sessionID);
  await reload(); await date(2028,12,20); assert.equal(await visible(),false);
  await click('[data-assistant-profile-trigger]');
  await waitFor(()=>js(`!!document.querySelector('[data-assistant-settings]')`),'Santa profile');
  window.setContentSize(1440,920);
  for (const theme of ['light','dark']) {
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('${theme}'))`);
    for (const [part,option] of Object.entries({body:'plump',eyes:'jolly',mouth:'laugh',headwear:'santa',arms:'santa',eyewear:'halfmoon',faceSticker:'beard'})) {
      await click(`[data-assistant-part="${part}"]`);
      const selector=`label:has([data-assistant-option="${part}:${option}"])`;
      await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
      assert.equal(await js(`document.querySelector('[data-assistant-option="${part}:${option}"]').checked`),true);
      assert.equal(await js(`document.querySelector('[data-assistant-option="${part}:${option}"]').getAttribute('aria-label').startsWith('assistant.')`),false);
      await js(`new Promise(r=>setTimeout(r,150))`);
      await screenshot(`santa-${part}-${theme}`);
    }
  }
  await click('[role=dialog] button[data-slot=dialog-close]');
  check('Christmas starts December 20, ends December 25, remembers close and dressing separately from Halloween; all Santa parts restore and render in both themes');
  const springOutfit={palette:'gold',body:'classic',eyes:'curved',mouth:'grin',headwear:'tang',arms:'greeting',eyewear:'none',faceSticker:'papercut'};
  const beforeSpring=await api('/assistant');
  await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))`);
  await date(2027,1,30); assert.equal(await visible(),false);
  await date(2027,1,31); await waitFor(visible,'five days before Spring Festival Eve');
  assert.equal(await js(`document.querySelector('${notice}').dataset.assistantSeasonal`),'springFestival');
  await date(2027,2,10); assert.equal(await visible(),true);
  await date(2027,2,11); assert.equal(await visible(),false);
  await date(2027,1,31);
  for (const [locale,theme] of [['zh-CN','light'],['en','dark'],['zh-TW','light'],['zh-CN','dark']]) {
    window.setContentSize(760,920);
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('${locale}'))`);
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('${theme}'))`);
    await js(`new Promise(r=>setTimeout(r,150))`);
    assert.equal(await visible(),locale!=='en','Spring Festival reminder supports both Chinese locales');
    if(locale!=='en') {
      const bounds=await js(`(()=>{const n=document.querySelector('${notice}').getBoundingClientRect();const p=document.querySelector('${notice}').parentElement.getBoundingClientRect();return {height:n.height,right:n.right,width:innerWidth,center:(n.left+n.right)/2,parentCenter:(p.left+p.right)/2}})()`);
      assert.ok(bounds.right<=bounds.width && bounds.height<=32);
      assert.ok(Math.abs(bounds.center-bounds.parentCenter)<1);
    }
    await screenshot(`spring-notice-${locale}-${theme}`);
  }
  await click('[data-seasonal-dismiss]');
  assert.deepEqual((await api('/assistant')).assistant.appearance,beforeSpring.assistant.appearance);
  await reload(); await date(2027,1,31); assert.equal(await visible(),false);
  await date(2028,1,20); await waitFor(visible,'Spring Festival renews next year');
  const setAppearance=async appearance=>{
    const current=(await api('/assistant')).assistant;
    await api('/assistant','PUT',{expectedRevision:current.revision,name:current.name,userName:current.userName,communicationPreference:'请简短回答',appearance});
    await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['assistant']}))`);
  };
  await setAppearance(springOutfit);
  await waitFor(async()=>!(await visible()),'already dressed Spring Festival hidden');
  await setAppearance({...springOutfit,headwear:'none'});
  await waitFor(visible,'incomplete Spring Festival outfit still offered');
  await click('[data-seasonal-dress]');
  await waitFor(async()=>!(await visible()),'Spring Festival outfit saved');
  const spring=await api('/assistant');
  assert.deepEqual(spring.assistant.appearance,springOutfit);
  assert.equal(spring.assistant.name,'小南');
  assert.equal(spring.assistant.sessionID,beforeSpring.assistant.sessionID);
  await reload(); await date(2028,1,20); assert.equal(await visible(),false);
  await click('[data-assistant-profile-trigger]');
  await waitFor(()=>js(`!!document.querySelector('[data-assistant-settings]')`),'Spring Festival profile');
  window.setContentSize(1440,920);
  for (const theme of ['light','dark']) {
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('${theme}'))`);
    for (const [part,option] of Object.entries({body:'classic',palette:'gold',headwear:'tang',arms:'greeting',faceSticker:'papercut'})) {
      await click(`[data-assistant-part="${part}"]`);
      await js(`document.querySelector('[data-assistant-option="${part}:${option}"]').closest('label').scrollIntoView({block:'nearest'})`);
      assert.equal(await js(`document.querySelector('[data-assistant-option="${part}:${option}"]').checked`),true);
      assert.equal(await js(`document.querySelector('[data-assistant-option="${part}:${option}"]').getAttribute('aria-label').startsWith('assistant.')`),false);
      await js(`new Promise(r=>setTimeout(r,150))`);
      await screenshot(`spring-${part}-${theme}`);
    }
  }
  // New accessories can be selected individually, persisted and restored.
  await click('label:has([data-assistant-option="faceSticker:none"])');
  await waitFor(async()=>(await api('/assistant')).assistant.appearance.faceSticker==='none','paper cuts removed');
  await click('label:has([data-assistant-option="faceSticker:papercut"])');
  await waitFor(async()=>(await api('/assistant')).assistant.appearance.faceSticker==='papercut','paper cuts restored');
  await click('[role=dialog] button[data-slot=dialog-close]');
  await setAppearance(beforeSpring.assistant.appearance);
  await reload(); await date(2028,1,20); assert.equal(await visible(),false);
  check('Spring Festival lunar boundaries, both Chinese locales and no English notice with live language switching, persistent close/dress, existing outfit suppression and editable accessories in both themes');
  await date(2029,10,26); await waitFor(visible,'future reminder');
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{}}))`);
  await waitFor(()=>js(`!document.querySelector('[data-assistant-page]')`),'ordinary conversation');
  assert.equal(await visible(),false);
  check('ordinary conversations never display the seasonal assistant reminder');
};
