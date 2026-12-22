const assert = require('node:assert/strict');

module.exports = async ({api,js,waitFor,input,check,screenshot,root,sessionID}) => {
  const q=JSON.stringify, selector=root+' textarea';
  const settle=()=>js('new Promise(r=>setTimeout(r,120))');
  const width=value=>js(`document.querySelector(${q(root)}).style.width=${q(value+'px')}`);
  const originalWidth=await js(`document.querySelector(${q(root)}).style.width`);
  await js(`window.__fitInput=document.querySelector(${q(selector)})`);
  const hasActions=raw=>js(`import('/src/i18n/index.ts').then(({translate})=>{
    const actions=document.querySelector(${q(root)}).querySelector('[data-composer-toolbar-actions]');
    const buttons=[...actions.querySelectorAll('button')];
    const find=key=>buttons.find(button=>button.getAttribute('aria-label')===translate(key));
    const mic=find('voice.inputASROff'), wave=find('voice.inputRawOff'), send=find('composer.send');
    const group=actions.querySelector('[role="group"][aria-label="'+translate('voice.controls')+'"]');
    if(!mic || !send) return false;
    if(!${raw}) return !wave && !group;
    return !!wave && group?.contains(mic) && group.contains(wave) && !group.contains(send) && group.querySelectorAll('button').length===2;
  })`);
  const metrics=()=>js(`(()=>{const p=document.querySelector(${q(root)}),el=p.querySelector('textarea');
    const editor=p.querySelector('[data-composer-editor]').getBoundingClientRect(),leading=p.querySelector('[data-composer-toolbar-leading]').getBoundingClientRect(),actions=p.querySelector('[data-composer-toolbar-actions]').getBoundingClientRect();
    return {panel:p.getBoundingClientRect().toJSON(),height:el.getBoundingClientRect().height,scrollHeight:el.scrollHeight,line:parseFloat(getComputedStyle(el).lineHeight),editor:editor.toJSON(),leading:leading.toJSON(),actions:actions.toJSON(),sameInput:el===window.__fitInput}})()`);
  const twoRows=m=>{
    assert.ok(m.editor.bottom<=Math.min(m.leading.top,m.actions.top)+1,JSON.stringify(m));
    assert.ok(Math.abs((m.leading.top+m.leading.bottom)/2-(m.actions.top+m.actions.bottom)/2)<2,JSON.stringify(m));
    assert.ok(m.editor.left<=m.leading.left && m.editor.right>=m.actions.right,JSON.stringify(m));
    assert.ok(m.leading.left>=m.panel.left && m.actions.right<=m.panel.right,JSON.stringify(m));
    assert.ok(m.sameInput,'layout changes retain the input instance');
  };
  for(const locale of ['zh-CN','zh-TW','en']) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
    for(const model of ['mock','raw']) {
      await api(`/sessions/${sessionID}`,'PATCH',{provider:'mock',model});
      await js(`import('/src/main.tsx').then(({router})=>Promise.all([['sessions'],['session',${q(sessionID)}]].map(queryKey=>router.options.context.queryClient.invalidateQueries({queryKey}))))`);
      await waitFor(()=>hasActions(model==='raw'),'audio buttons reflect the selected model alongside send');
      for(const size of [280,400,640]) {
        await width(size); await settle();
        const empty=await metrics(); twoRows(empty);
        assert.ok(empty.height<=empty.line+1,`${locale}/${model}: placeholder fits the input row`);
        for(const text of ['A','中文','']) {
          await input(selector,text); await settle();
          assert.ok(await hasActions(model==='raw'),`${locale}/${model}: typing and clearing keep audio actions separate from send`);
          const current=await metrics(); twoRows(current);
          assert.ok(Math.abs(current.editor.top-empty.editor.top)<1,`${locale}/${model}: typing and clearing preserve the input position`);
          assert.ok(Math.abs(current.actions.top-empty.actions.top)<1,`${locale}/${model}: typing and clearing preserve the toolbar position`);
        }
      }
    }
  }
  await width(400); await settle();
  const empty=await metrics();
  const draft='A real draft that should use the full input width.\n第二行草稿保留。';
  await input(selector,draft); await settle();
  twoRows(await metrics());
  assert.equal(await js(`document.querySelector(${q(selector)}).value`),draft);
  await input(selector,Array.from({length:12},(_,i)=>`第 ${i+1} 行：长文本在输入区内滚动。`).join('\n')); await settle();
  const long=await metrics(); twoRows(long);
  assert.ok(long.height<=long.line*4+1 && long.scrollHeight>long.height,JSON.stringify(long));
  assert.ok(long.editor.top<empty.editor.top,'long drafts grow upward');
  assert.ok(Math.abs(long.actions.bottom-empty.actions.bottom)<1,'long drafts retain the toolbar baseline');
  await screenshot(root.includes('data-focus-conversation')?'conversation-fixed-two-rows':'studio-fixed-two-rows');
  await input(selector,''); await settle();
  const cleared=await metrics(); twoRows(cleared);
  assert.ok(Math.abs(cleared.editor.top-empty.editor.top)<1,'clearing a long draft restores the initial input position');
  await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))`);
  await js(`document.querySelector(${q(root)}).style.width=${q(originalWidth)};delete window.__fitInput`);
  await settle();
  check(`${root.includes('data-focus-conversation')?'Conversation':'Studio'} composer keeps two rows across widths, locales, audio models, typing and clearing; long drafts scroll after four lines`);
};
