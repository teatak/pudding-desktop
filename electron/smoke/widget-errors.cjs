const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { webContents, clipboard } = require('electron');

module.exports = async ({ api, js, waitFor, click, check, screenshot, token, window }) => {
  const q = JSON.stringify;
  const long = 'Readable failure summary\n' + 'X'.repeat(16000) + '\n' + Array.from({length:260},(_,i)=>`frame ${i}: src/App.tsx:${i+1}`).join('\n');
  const source = `import {useState} from 'react';
  export default function App(){const [broken,setBroken]=useState(false);if(broken)throw new Error(${q(long)});
  return <main><h1>Working widget</h1><button id="reject" onClick={()=>{void Promise.reject(new Error(${q(long)}))}}>Reject request</button><button id="crash" onClick={()=>setBroken(true)}>Render crash</button></main>}`;
  const create = async (name, code, valid = true) => {
    let item=await api('/studio/items','POST',{kind:'widget',name});
    let draft=await api(`/studio/items/${item.id}/draft`,'POST',{});
    for(const [path,content] of Object.entries({'widget.json':JSON.stringify({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),'src/App.tsx':code}))
      draft=await api(`/studio/items/${item.id}/draft/file`,'PUT',{path,content,expectedDraftHash:draft.draftHash});
    item=await api(`/studio/items/${item.id}/draft/commit`,'POST',{expectedDraftHash:draft.draftHash,clientRequestID:randomUUID()});
    if(valid){
      const build=await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
      assert.equal(build.ok,true,JSON.stringify(build.diagnostics));
      item=await api(`/studio/items/${item.id}/activate`,'POST',{revisionHash:item.headRevision,expectedRevision:item.revision});
    }
    return item;
  };
  const open=async item=>js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
  const panel='[data-widget-error]';
  const visiblePanel=`${panel}:not([hidden])`;
  const activePanel=()=>js(`(()=>{const p=[...document.querySelectorAll(${q(panel)})].find(e=>e.getClientRects().length);return p?.dataset.widgetError})()`);
  const bounds=()=>js(`(()=>{const p=[...document.querySelectorAll(${q(panel)})].find(e=>e.getClientRects().length),d=p?.querySelector('[data-widget-error-details]');const r=p?.getBoundingClientRect();let a=p?.parentElement;while(a&&a.getBoundingClientRect().height===0)a=a.parentElement;const parent=a?.getBoundingClientRect();return {height:r?.height,parentHeight:parent?.height,detailsHeight:d?.clientHeight,detailsScroll:d?.scrollHeight,detailsWidth:d?.clientWidth,detailsScrollWidth:d?.scrollWidth,overflow:document.documentElement.scrollWidth>innerWidth+1}})()`);
  const assertLayout=async expanded=>{
    const b=await bounds();
    assert.equal(b.overflow,false,JSON.stringify(b));
    assert.ok(b.height<=Math.min(288,b.parentHeight*.4)+2,JSON.stringify(b));
    if(expanded){assert.ok(b.detailsHeight>0);assert.ok(b.detailsScroll>b.detailsHeight);assert.ok(b.detailsScrollWidth<=b.detailsWidth+1);}
    else assert.ok(b.height<=48,JSON.stringify(b));
  };
  const previousClipboard=await clipboard.readText();
  try {
    const item=await create('Widget error fixture',source);
    await open(item);
    const selector=`webview[data-widget-ready="true"][data-session-id="library"][data-widget-guest^="${item.id}:"]`;
    await waitFor(()=>js(`!!document.querySelector(${q(selector)})`),'healthy widget ready');
    const guest=webContents.fromId(await js(`document.querySelector(${q(selector)}).getWebContentsId()`));
    await guest.executeJavaScript(`document.querySelector('#reject').click()`);
    await waitFor(async()=>await activePanel()==='runtime','unhandled rejection reaches the host error panel');
    assert.equal(await js(`!!document.querySelector('[data-widget-error-details]')`),false);
    assert.ok((await js(`document.querySelector('${panel} [role="alert"]').textContent`)).length<250);
    await assertLayout(false);
    await click('[data-widget-error-toggle]');
    await waitFor(()=>js(`!!document.querySelector('[data-widget-error-details]')`),'error details expand');
    const full=await js(`document.querySelector('[data-widget-error-details]').textContent`);
    assert.ok(full.includes(long));
    await assertLayout(true);
    await click('[data-widget-error-copy]');
    await waitFor(async()=>await clipboard.readText()===full,'native clipboard receives exact full stack');
    await js(`document.querySelector('[data-widget-error-details]').scrollTop=10000`);
    assert.ok(await js(`document.querySelector('[data-widget-error-details]').scrollTop>0`));
    check('unhandled runtime errors use a short host summary with expandable, scrollable, fully copyable stack details');

    for(const locale of ['en','zh-CN','zh-TW']){
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      const label=await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.widgetError.runtime'))`);
      await waitFor(()=>js(`document.querySelector(${q(panel)}).getAttribute('aria-label')===${q(label)}`),'localized error panel '+locale);
    }
    const original=window.getBounds();window.setSize(800,520);
    await waitFor(async()=>{const b=await bounds();return !b.overflow&&b.detailsHeight>0},'narrow viewport settles');
    await assertLayout(true);
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))`);
    await waitFor(()=>js(`document.documentElement.classList.contains('dark')&&document.documentElement.style.colorScheme==='dark'`),'native theme switches to dark');
    await assertLayout(true);
    await waitFor(()=>js(`(()=>{const b=document.querySelector('[data-widget-error-toggle]');getComputedStyle(b).backgroundColor;return !b.getAnimations().some(a=>a.playState==='running')})()`),'error controls finish their theme transition');
    await screenshot('widget-error-long-dark');
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('light'))`);
    await waitFor(()=>js(`!document.documentElement.classList.contains('dark')`),'native theme returns to light');
    window.setBounds(original);
    await guest.executeJavaScript(`document.querySelector('#crash').click()`);
    await waitFor(()=>js(`document.querySelector('[data-widget-error-details]')===null`),'new render failure resets expanded details');
    assert.equal(await guest.executeJavaScript(`document.querySelectorAll('pre').length`),0,'guest does not duplicate raw stack output');
    await click('[data-widget-error-toggle]');
    await assertLayout(true);
    await screenshot('widget-error-render');
    // Refresh now lives in the shared Studio toolbar portal, outside the detail tab.
    const refreshLabel=await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.refresh'))`);
    await click(`button[aria-label=${q(refreshLabel)}]`);
    await waitFor(()=>js(`!!document.querySelector(${q(selector)})&&!document.querySelector(${q(panel)})`),'refresh clears old errors and restores widget');
    check('render failures avoid raw guest dumps; three locales, dark mode and narrow layout work; refresh recovers without a stale error');

    const boot=await create('Widget boot failure',`export default function App(){throw new Error(${q(long)});return <main/>}`);
    await open(boot);
    await waitFor(async()=>await activePanel()==='runtime','render error before port connection is delivered');
    await assertLayout(false);
    const broken=await create('Widget compilation failure',Array.from({length:40},(_,i)=>`const invalid${i}: string = ${i};`).join('\n')+'\nexport default function App(){return <p>Compile failure</p>}',false);
    await open(broken);
    await waitFor(async()=>await activePanel()==='build','compilation diagnostics use same error panel');
    await assertLayout(false);
    await click('[data-widget-error-toggle]');
    await assertLayout(true);
    assert.match(await js(`document.querySelector('[data-widget-error-details]').textContent`),/src\/App.tsx:1/);
    await screenshot('widget-error-build');
    check('errors during initial render and multi-diagnostic compilation use the same bounded error display');

    const init=await create('Widget initialization failure','export default function App(){return <h1>Initialized</h1>}');
    await js(`(()=>{const previous=window.fetch;window.__widgetErrorFetch=previous;window.fetch=(input,...args)=>{const url=String(input);return url.includes('/studio/items/${init.id}/pages')&&!url.endsWith('/select')?Promise.reject(new Error(${q('Initialization failed\n'+long)})):previous(input,...args)}})()`);
    await open(init);
    await waitFor(async()=>await activePanel()==='runtime','host initialization failure uses same panel');
    await click('[data-widget-error-toggle]');
    await assertLayout(true);
    await js(`window.fetch=window.__widgetErrorFetch;delete window.__widgetErrorFetch`);
    await click(`button[aria-label=${q(refreshLabel)}]`);
    await waitFor(()=>js(`!!document.querySelector('webview[data-widget-ready="true"][data-widget-guest^="${init.id}:"]')&&!Array.from(document.querySelectorAll(${q(visiblePanel)})).some(e=>e.getClientRects().length)`),'host initialization retry recovers');
    check('long host initialization failures stay bounded and a successful refresh clears their details');

    const incompatible=await create('Widget incompatible SDK','export default function App(){return <h1>Must not execute</h1>}');
    await js(`(()=>{const previous=window.fetch;window.__widgetErrorFetch=previous;window.fetch=(input,...args)=>String(input).includes('/studio/items/${incompatible.id}/revisions/${incompatible.headRevision}')?Promise.resolve(new Response(JSON.stringify({error:'widget_sdk_incompatible'}),{status:409,headers:{'content-type':'application/json'}})):previous(input,...args)})()`);
    await open(incompatible);
    await waitFor(async()=>await activePanel()==='compatibility','installed incompatible SDK has an explicit blocking message');
    assert.equal(await js(`document.querySelector('[data-widget-error="compatibility"] [data-widget-error-dismiss]')===null`),true,'incompatibility cannot be dismissed into a blank page');
    assert.equal(await js(`!!document.querySelector('webview[data-widget-guest^="${incompatible.id}:"]')`),false,'incompatible source never mounts a guest');
    for(const locale of ['en','zh-CN','zh-TW']){
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      const label=await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.widgetError.compatibility'))`);
      await waitFor(()=>js(`document.querySelector('[data-widget-error="compatibility"]').getAttribute('aria-label')===${q(label)}`),'localized SDK incompatibility '+locale);
    }
    const retained=await api(`/studio/items/${incompatible.id}`);
    assert.equal(retained.headRevision,incompatible.headRevision,'incompatibility preserves installed source');
    await screenshot('widget-error-incompatible-sdk');
    await js(`window.fetch=window.__widgetErrorFetch;delete window.__widgetErrorFetch`);
    check('installed incompatible widgets show a persistent update instruction in all locales without executing or changing their source');

  } finally {
    await js(`if(window.__widgetErrorFetch){window.fetch=window.__widgetErrorFetch;delete window.__widgetErrorFetch}`);
    await clipboard.writeText(previousClipboard);
  }
};
