const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {webContents} = require('electron');

// Self-contained catalog fixtures: no Hub checkout, accounts, or game rules.
module.exports = async ({api,js,waitFor,check,screenshot}) => {
  const q=JSON.stringify, hash=value=>createHash('sha256').update(value).digest('hex');
  const base='https://teatak.github.io/pudding-hub/', catalogURL=base+'extensions/widgets/registry.json';
  const files={}, ids=['a','b','c','d'].map(name=>'teatak/pudding-hub/widgets/catalog-'+name);
  function release(id,version){
    const source={
      'widget.json':q({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),
      'src/App.tsx':`import {useState} from 'react';export default function App(){const [count,setCount]=useState(0);return <button id="counter" data-version="${version}" onClick={()=>setCount(count+1)}>{count}</button>}`,
    };
    const pkg={kind:'pudding.widget.source-package',schemaVersion:2,id,version,title:{en:'Catalog '+id.at(-1).toUpperCase()},description:{en:'Catalog acceptance fixture'},requires:{protocolVersion:24,sdkVersion:'1'},source:{files:source},fileHashes:Object.fromEntries(Object.entries(source).map(([file,text])=>[file,hash(text)]))};
    const url=base+`fixtures/${id.at(-1)}-${version}.json`;files[url]=q(pkg);
    return {version,package:url,packageHash:hash(files[url]),requires:pkg.requires};
  }
  const stable=ids.map(id=>release(id,'1.0.0')), newer=ids.map(id=>release(id,'2.0.0'));
  const registry={kind:'pudding.widget.registry',schemaVersion:2,name:'catalog-fixture',title:{en:'Widgets'},items:ids.map((id,i)=>({id,title:{en:'Catalog '+id.at(-1).toUpperCase()},description:{en:'Fixture'},releases:[stable[i]]}))};
  files[catalogURL]=q(registry);
  files[base+'index.json']=q({kind:'pudding.hub.index',schemaVersion:1,sources:[{id:'teatak/pudding-hub',title:{en:'Pudding'},repository:'https://github.com/teatak/pudding-hub',catalogs:[{type:'widget',url:catalogURL,schemaVersion:2}]}]});
  await js(`(()=>{const original=window.fetch.bind(window),state=window.__catalogUpdates={files:${q(files)},hold:${q(stable[0].package)},held:false,fail:null};window.fetch=(input,init)=>{const url=typeof input==='string'?input:input.url;if(!(url in state.files))return original(input,init);if(url===state.hold){state.held=true;return new Promise(resolve=>{state.release=()=>{state.hold=null;resolve(new Response(state.files[url]))}})}if(url===state.fail){state.fail=null;return Promise.resolve(new Response('Fixture download unavailable',{status:503}))}return Promise.resolve(new Response(state.files[url],{headers:{'content-type':'application/json'}}))}})()`);
  const navigate=search=>js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
  const browse=async()=>{await navigate({view:'studio',widgetLibrary:'browse'});await waitFor(()=>js(`document.querySelectorAll('[data-hub-widget]').length===4`),'fixture catalog ready');};
  const button=(id,action)=>`[data-hub-widget="${id}"] [data-hub-${action}]`;
  const click=selector=>js(`document.querySelector(${q(selector)}).click()`);
  const find=async id=>(await api('/studio/items')).items.find(item=>item.origin?.packageID===id&&!item.origin.copy);
  const installed=async(id,version)=>{const item=await find(id);return item?.origin.version===version&&item.activeRevision===item.headRevision;};
  await browse();
  for (const locale of ["en","zh-CN"]) {
    const title=await js(`import('/src/i18n/index.ts').then(m=>{m.setLocale(${q(locale)});return m.translate('studio.hub.title',${q(locale)})})`);
    await waitFor(()=>js(`document.querySelector('[data-widget-library]')?.querySelector('h1,h2')?.textContent===${q(title)}`),"widget center heading follows host language");
  }
  await click(button(ids[0],'install'));
  await waitFor(()=>js('window.__catalogUpdates.held'),'first package download held');
  assert.equal(await js(`document.querySelector(${q(button(ids[0],'install'))}).disabled`),true);
  assert.equal(await js(`document.querySelector(${q(button(ids[1],'install'))}).disabled`),false);
  await click(button(ids[1],'install'));
  await waitFor(()=>js(`document.querySelector(${q(button(ids[1],'install'))}).disabled`),'second package queued');
  assert.equal(await js(`document.querySelector(${q(button(ids[2],'install'))}).disabled`),false);
  await js('window.__catalogUpdates.release()');
  await waitFor(async()=>await installed(ids[0],'1.0.0')&&await installed(ids[1],'1.0.0'),'both queued packages compiled and activated',60000);
  await browse();await click(button(ids[2],'install'));
  await waitFor(()=>installed(ids[2],'1.0.0'),'third package installed',60000);
  check('Installing one widget locks only that source/package; another can be queued while unrelated install buttons stay usable');

  // Keep the third page alive to prove updates change defaults without reload.
  const c=await find(ids[2]);let guest;
  await waitFor(async()=>{const id=await js(`document.querySelector('webview[data-widget-guest^="${c.id}:"][data-widget-ready="true"]')?.getWebContentsId()`);if(id)guest=webContents.fromId(id);return !!guest;},'installed counter page');
  await guest.executeJavaScript("document.querySelector('#counter').click()");
  await waitFor(()=>guest.executeJavaScript("document.querySelector('#counter').textContent==='1'"),'counter has unsaved local state');
  const guestID=guest.id;
  const firstUpdate=(await api('/studio/items')).items.find(item=>ids.slice(0,3).includes(item.origin?.packageID));
  registry.items.forEach((item,i)=>item.releases=[newer[i],stable[i]]);
  await js(`(()=>{const state=window.__catalogUpdates;state.files[${q(catalogURL)}]=${q(q(registry))};state.hold=${q(newer[ids.indexOf(firstUpdate.origin.packageID)].package)};state.held=false;state.fail=${q(newer[1].package)};})()`);
  await browse();
  await js("import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['widget-catalog']}))");
  await waitFor(()=>js("!!document.querySelector('[data-widget-update-all]')"),'three eligible updates');
  assert.equal(await js("document.querySelectorAll('[data-hub-update]').length"),3);
  assert.equal(await js("!!document.querySelector('[data-widget-catalog] [data-update-dot]')"),true);
  assert.equal(await js("document.querySelectorAll('[data-hub-widget] [data-update-dot]').length"),3);
  await click('[data-widget-update-all]');
  await waitFor(()=>js('window.__catalogUpdates.held'),'batch download held');
  await waitFor(()=>js("Array.from(document.querySelectorAll('[data-hub-update]')).every(b=>b.disabled)"),"queued updates render their individual locks");
  assert.equal(await js(`document.querySelector(${q(button(ids[3],'install'))}).disabled`),false);
  assert.equal(await js("document.querySelector('[data-widget-sources]').disabled"),false);
  await screenshot('widget-catalog-update-queue');
  await js('window.__catalogUpdates.release()');
  await waitFor(async()=>await installed(ids[0],'2.0.0')&&await installed(ids[2],'2.0.0'),'batch continues after failed package',60000);
  await waitFor(()=>js("document.querySelector('[data-widget-update-all]')?.getAttribute('aria-busy')==='false'"),'partial result offers remaining update');
  assert.equal((await find(ids[1])).origin.version,'1.0.0');
  assert.equal(await js("document.querySelectorAll('[data-hub-update]').length"),1);
  assert.equal(await js("document.querySelectorAll('[data-hub-widget] [data-update-dot]').length"),1);
  assert.equal(await js("!!document.querySelector('[data-widget-catalog] [data-update-dot]')"),true);
  assert.equal(guest.isDestroyed(),false);
  assert.equal(guest.id,guestID);
  assert.equal(await guest.executeJavaScript("document.querySelector('#counter').textContent"),'1');
  assert.equal(await guest.executeJavaScript("document.querySelector('#counter').dataset.version"),'1.0.0');
  check('Update all continues after one failed download, retains successful upgrades and does not reload or reset existing widget pages');
  await click('[data-widget-update-all]');
  await waitFor(()=>installed(ids[1],'2.0.0'),'failed package retries successfully',60000);
  await waitFor(()=>js("!document.querySelector('[data-widget-update-all]')"),'no eligible updates remain');
  await waitFor(()=>js("!document.querySelector('[data-widget-catalog] [data-update-dot]')&&!document.querySelector('[data-hub-widget] [data-update-dot]')"),'sidebar and card update dots clear together');
  assert.equal((await api('/studio/items')).items.filter(item=>ids.includes(item.origin?.packageID)).length,3);
  await screenshot('widget-center-updated');
  check('Retry updates only the remaining package, with no duplicate installation and no navigation away from the widget center');
};
