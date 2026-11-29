const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
module.exports = async ({ api, js, waitFor, click, check, screenshot, token }) => {
  const q = JSON.stringify;
  const hash = s => createHash('sha256').update(s).digest('hex');
  const files = {
    'widget.json': JSON.stringify({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),
    'src/App.tsx': 'export default function App(){return <main>Identity fixture</main>}',
  };
  const titles = {en:'Sticky Notes','zh-CN':'便签','zh-TW':'便利貼'};
  const pkg = JSON.stringify({kind:'pudding.widget.source-package',schemaVersion:2,id:'test/hub/widgets/notes',version:'1.0.0',title:titles,description:{en:'Notes'},icon:'data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="orange"/></svg>').toString('base64'),requires:{protocolVersion:24,sdkVersion:'1'},source:{files},fileHashes:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,hash(v)]))});
  let item = await api('/studio/items/install','POST',{packageJSON:pkg,packageHash:hash(pkg),registryURL:'https://test.invalid/widgets/registry.json',packageID:'test/hub/widgets/notes',version:'1.0.0',mode:'install',clientRequestID:randomUUID(),locale:'en'});
  assert.deepEqual(item.origin.titles,titles);
  const built = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
  assert.equal(built.ok,true,JSON.stringify(built.diagnostics));
  item = await api(`/studio/items/${item.id}/activate`,'POST',{expectedRevision:item.revision,revisionHash:item.headRevision});
  await api(`/studio/items/${item.id}/data`,'PUT',{revisionHash:item.activeRevision,expectedVersion:0,data:{notes:['Keep me']}});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
  for (const [locale,name] of Object.entries(titles)) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
    await waitFor(()=>js(`document.querySelector('[data-studio-detail-tab="${item.id}"] h2')?.textContent===${q(name)} && document.querySelector('[data-studio-list]')?.textContent.includes(${q(name)})`),'localized sidebar and detail '+locale);
    const labels = await js(`import('/src/i18n/index.ts').then(m=>({appearance:m.translate('studio.appearance'),more:m.translate('studio.moreActions')}))`);
    assert.equal(await js(`!!document.querySelector('[data-studio-list] button[aria-label=${q(labels.appearance)}]')`),false,'installed widget has no rail appearance action');
    await click(`[data-studio-detail-tab="${item.id}"] button[aria-label=${q(labels.more)}]`);
    await waitFor(()=>js(`!!document.querySelector('[role="menu"]')`),'detail menu opens');
    assert.equal(await js(`document.querySelector('[role="menu"]')?.textContent.includes(${q(labels.appearance)})`),false);
    await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await waitFor(()=>js(`!document.querySelector('[role="menu"]')`),'menu closes');
    assert.equal((await api(`/studio/items/${item.id}`)).name,'Sticky Notes','language switch does not overwrite name');
  }
  assert.deepEqual((await api(`/studio/items/${item.id}/data`)).data,{notes:['Keep me']});
  check('installed widget follows English, Simplified and Traditional Chinese in Studio; appearance actions stay hidden and language changes preserve stored name/data');
  const session=await api('/sessions','POST',{provider:'mock',model:'mock',title:'Widget identity session'});
  const mount=await api(`/sessions/${session.id}/studio/items/${item.id}/open`,'POST',{});
  assert.deepEqual(mount.origin.titles,titles);
  await js(`(async()=>{const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(session.id)},true);w.setWorkspaceActiveTab(${q(session.id)},${q('studio:'+mount.id)});const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{session:${q(session.id)}}})})()`);
  for (const [locale,name] of Object.entries(titles)) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
    await waitFor(()=>js(`Array.from(document.querySelectorAll('.pudding-workspace-content-tab')).some(el=>el.textContent.includes(${q(name)}))`),'localized conversation tab '+locale);
  }
  await screenshot('widget-localized-identity');
  check('conversation mounts retain package translations and their tab title follows all three languages');
};
