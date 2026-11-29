const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
module.exports=async({api,js,waitFor,click,check,screenshot,token,home})=>{
 const q=JSON.stringify;
 let item=await api('/studio/items','POST',{kind:'widget',name:'Unsupported SDK fixture'});
 let draft=await api(`/studio/items/${item.id}/draft`,'POST',{});
 const files={'widget.json':JSON.stringify({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),'src/App.tsx':'export default function App(){return <h1>Must not execute</h1>}'};
 for(const [path,content] of Object.entries(files))draft=await api(`/studio/items/${item.id}/draft/file`,'PUT',{path,content,expectedDraftHash:draft.draftHash});
 item=await api(`/studio/items/${item.id}/draft/commit`,'POST',{expectedDraftHash:draft.draftHash,clientRequestID:randomUUID()});
 const build=await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);assert.equal(build.ok,true);
 item=await api(`/studio/items/${item.id}/activate`,'POST',{revisionHash:item.headRevision,expectedRevision:item.revision});
 try{
  // Simulate a previously installed revision rejected by Core after an SDK change.
  await js(`(()=>{const previous=window.fetch;window.__compatibilityFetch=previous;window.fetch=(input,...args)=>String(input).includes('/studio/items/${item.id}/revisions/${item.headRevision}')?Promise.resolve(new Response(JSON.stringify({error:'widget_sdk_incompatible'}),{status:409,headers:{'content-type':'application/json'}})):previous(input,...args)})()`);
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
  const panel='[data-widget-error="compatibility"]';
  await waitFor(()=>js(`!!document.querySelector(${q(panel)})`),'persistent SDK incompatibility');
  assert.equal(await js(`!!document.querySelector('webview[data-widget-guest^="${item.id}:"]')`),false);
  assert.equal(await js(`!!document.querySelector('${panel} [data-widget-error-dismiss]')`),false);
  for(const locale of ['en','zh-CN','zh-TW']){
   await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
   const label=await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.widgetError.compatibility'))`);
   await waitFor(()=>js(`document.querySelector(${q(panel)}).getAttribute('aria-label')===${q(label)}`),'localized SDK blocker '+locale);
  }
  const retained=await api(`/studio/items/${item.id}`);assert.equal(retained.headRevision,item.headRevision);
  await screenshot('installed-widget-incompatible-sdk');
  check('installed incompatible widget is blocked, localized and preserved without mounting executable code');
 }finally{await js('window.fetch=window.__compatibilityFetch;delete window.__compatibilityFetch')}
 // Read the actual on-disk plugin through the running daemon, not a fabricated list.
 const directory=path.join(home,'plugins','incompatible-api');fs.mkdirSync(directory,{recursive:true});
 const yaml='id: incompatible-api\nname: Incompatible API fixture\nversion: 1.0.0\napi_version: 2.0.0\n';fs.writeFileSync(path.join(directory,'plugin.yaml'),yaml);
 const plugins=await api('/plugins');const plugin=plugins.plugins.find(p=>p.id==='incompatible-api');assert.equal(plugin.apiVersion,'2.0.0');assert.equal(plugin.enabled,false);
 await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'plugins'}})})()`);
 await waitFor(()=>js(`!!document.querySelector('[data-plugins-item="incompatible-api"]')`),'installed plugin appears after disk change');
 await click('[data-plugins-item="incompatible-api"]');
 await waitFor(()=>js(`Array.from(document.querySelectorAll('[role="alert"]')).some(e=>e.textContent.includes('Plugin API'))`),'installed plugin incompatibility warning');
 assert.equal(await js("document.querySelector('button[role=\"switch\"]')?.disabled"),true);
 assert.equal(fs.readFileSync(path.join(directory,'plugin.yaml'),'utf8'),yaml);
 await screenshot('installed-plugin-incompatible-api');
 check('installed incompatible plugin stays visible with an update instruction and disabled enable control; files remain intact');
 // Discover a PR-added source, save its stable reference, then move its catalog.
 const hubURL='https://teatak.github.io/pudding-hub/index.json';
 const reference=hubURL+'?source=example%2Fcommunity';
 const index={kind:'pudding.hub.index',schemaVersion:1,sources:[{id:'example/community',title:{en:'Community fixture','zh-TW':'社群來源','zh-CN':'社区来源'},repository:'https://github.com/example/community',catalogs:[{type:'plugin',schemaVersion:2,url:'https://community.test/first/registry.json'}]}]};
 try{
  await js(`(()=>{const previous=window.fetch;window.__hubFetch=previous;window.__hubCatalog='https://community.test/first/registry.json';window.__hubReads=[];window.fetch=(input,...args)=>{const url=String(input);if(url===${q(hubURL)}){const index=${q(index)};index.sources[0].catalogs[0].url=window.__hubCatalog;return Promise.resolve(new Response(JSON.stringify(index)))}if(url===window.__hubCatalog){window.__hubReads.push(url);return Promise.resolve(new Response(JSON.stringify({kind:'pudding.plugin.registry',schema_version:2,title:{en:'Community fixture'},items:[]})))}return previous(input,...args)}})()`);
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.navigate({to:'/',search:{view:'plugins'}})})()`);
  await click('[data-plugins-sources]');
  await waitFor(()=>js(`!!document.querySelector('[data-hub-source-id="example/community"] button')`),'PR-added source is discoverable');
  await screenshot('hub-third-party-source');
  await click('[data-hub-source-id="example/community"] button');
  await waitFor(()=>js(`window.__hubReads.includes('https://community.test/first/registry.json')`),'source catalog is loaded after addition');
  await waitFor(async()=> (await api('/plugins/sources')).sources.some(s=>s.url===reference),'source reference persisted');
  const before=await api('/plugins/sources');assert.ok(before.sources.some(s=>s.url===reference));
  await js(`(async()=>{window.__hubCatalog='https://community.test/second/registry.json';const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries()})()`);
  await waitFor(()=>js(`window.__hubReads.includes('https://community.test/second/registry.json')`),'new catalog address resolved through index');
  const after=await api('/plugins/sources');assert.deepEqual(after,before);
  check('a PR-added source is selected explicitly and catalog migration preserves the saved source ID/reference');
 }finally{await js('if(window.__hubFetch){window.fetch=window.__hubFetch;delete window.__hubFetch}')}

};
