const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {dialog,webContents}=require('electron');
const policy=require('../core-contracts.cjs').loadCoreContract('widget.json');

// An isolated real Core, native folder watch, actual SDK and storage bridge.
module.exports=async({api,js,waitFor,click,check,screenshot,reportDir})=>{
 const directory=path.join(reportDir,'local-widget'),source=path.join(directory,'source');
 fs.rmSync(directory,{recursive:true,force:true});
 fs.mkdirSync(source,{recursive:true});
 const app=version=>`import {pudding,useStorage} from '@pudding/widget';
 export default function App(){const saved=useStorage();return <main style={{padding:24}}>
 <p data-generation="${version}">${version}</p><p data-count>{Number(saved.data?.data.count??0)}</p>
 <button data-save disabled={!saved.data} onClick={()=>{if(saved.data)return pudding.storage.write({expectedVersion:saved.data.version,data:{count:Number(saved.data.data.count||0)+1}})}}>Increment</button>
 </main>}`;
 fs.mkdirSync(path.join(source,'src'),{recursive:true});
 fs.writeFileSync(path.join(source,'widget.json'),JSON.stringify({schemaVersion:1,sdkVersion:policy.sdkVersion,entry:'src/App.tsx',sources:{},operations:{}}));
 fs.writeFileSync(path.join(source,'src/App.tsx'),app(1));
 fs.writeFileSync(path.join(source,'src/unused.ts'),'export const unused=1');
 const original=dialog.showOpenDialog;
 dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});
 await js(`window.__widgetDevelopmentEvents=[];window.puddingElectronDesktop.widgetDevelopment.onUpdated(e=>window.__widgetDevelopmentEvents.push({kind:e.kind,id:e.id}));void 0`);
 const navigate=search=>js(`import('/src/main.tsx').then(m=>m.router.navigate({to:'/',search:${JSON.stringify(search)}}))`);
 const setting=async()=>{
  await navigate({view:'settings'});
  await waitFor(()=>js(`!!document.querySelector('[data-settings-section="advanced"]')`),'advanced settings navigation');
  await click('[data-settings-section="advanced"]');
  await waitFor(()=>js(`!!document.querySelector('#pudding-widget-local-development')&&!document.querySelector('#pudding-widget-local-development').disabled`),'local development toggle');
  await js(`document.querySelector('#pudding-widget-local-development').scrollIntoView({block:'center',behavior:'instant'});void 0`);
  await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
 };
 const status=()=>js(`document.querySelector('[data-widget-development]')?.getAttribute('data-widget-development-status')`);
 const guest=async id=>{
  const selector=`webview[data-session-id="library"][data-widget-guest^="${id}:"][data-widget-ready="true"]`;
  await waitFor(()=>js(`!!document.querySelector(${JSON.stringify(selector)})`),'development guest ready');
  return webContents.fromId(await js(`document.querySelector(${JSON.stringify(selector)}).getWebContentsId()`));
 };
 try{
  await navigate({view:'studio'});
  await waitFor(()=>js(`!!document.querySelector('[data-studio-list]')`),'Studio sidebar');
  assert.equal(await js(`!!document.querySelector('[data-widget-development-open]')`),false);
  await setting();await click('#pudding-widget-local-development');
  await waitFor(()=>js(`window.puddingElectronDesktop.widgetDevelopment.state().then(s=>s.enabled)`),'opt-in persists through native bridge');
  await navigate({view:'studio'});
  await waitFor(()=>js(`!!document.querySelector('[data-widget-development-open]')`),'debug menu is enabled');
  await click('[data-widget-development-open]');
  await waitFor(async()=>{
   if(await status()==='error') throw Error(await js(`document.querySelector('[data-widget-development] pre')?.textContent`));
   return await status()==='watching';
  },'first compile and activation');
  const id=await js(`document.querySelector('[data-widget-development]').getAttribute('data-widget-development')`);
  const item=await api(`/studio/items/${id}`);
  assert.equal(item.origin,undefined,'development copy is independent of catalog originals');
  let page=await guest(id);
  await waitFor(()=>page.executeJavaScript(`!document.querySelector('[data-save]').disabled`),'storage initialized');
  await page.executeJavaScript(`document.querySelector('[data-save]').click()`,true);
  await waitFor(()=>page.executeJavaScript(`document.querySelector('[data-count]').textContent==='1'`),'durable data saved');
  const workingContents=page.id;
  fs.writeFileSync(path.join(source,'src/App.tsx'),'export default ()=> <');
  await waitFor(async()=>await status()==='error','compile failure is visible');
  assert.equal((await api(`/studio/items/${id}`)).activeRevision,item.activeRevision,'compile failure cannot activate');
  assert.equal((await guest(id)).id,workingContents,'the working guest is not reloaded on compile failure');
  assert.equal(await page.executeJavaScript(`document.querySelector('[data-generation]').dataset.generation`),'1');
  await screenshot('widget-development-build-error');
  fs.unlinkSync(path.join(source,'src/unused.ts'));
  fs.writeFileSync(path.join(source,'src/App.tsx'),app(2));
  await waitFor(async()=>await status()==='watching'&&(await api(`/studio/items/${id}`)).activeRevision!==item.activeRevision,'corrected save switches to the new build');
  page=await guest(id);
  await waitFor(()=>page.executeJavaScript(`document.querySelector('[data-generation]')?.dataset.generation==='2'&&document.querySelector('[data-count]')?.textContent==='1'`),'new source preserves storage');
  const updated=await api(`/studio/items/${id}`);
  const revision=await api(`/studio/items/${id}/revisions/${updated.headRevision}`);
  assert.equal(Object.hasOwn(revision.package.files,'src/unused.ts'),false,'file removal reaches the committed draft');
  check('local source loads through the real compiler; errors keep the working page; repair and file removal preserve independent storage');
  await screenshot('widget-development-synchronized');
  const ui=await require('./ui-text.cjs')(js,{close:'studio.closeTab'});
  await click(`button[aria-label=${JSON.stringify(ui.text.close+' '+item.name)}]`);
  await waitFor(()=>js(`window.__widgetDevelopmentEvents.some(e=>e.kind==='stopped')`),'closing the tab releases the native watcher');
  fs.writeFileSync(path.join(source,'src/App.tsx'),app(3));
  await new Promise(r=>setTimeout(r,700));
  assert.equal((await api(`/studio/items/${id}`)).headRevision,updated.headRevision,'closing the development page stops automatic synchronization');
  const before=(await api('/studio/items')).items.length;
  await navigate({view:'studio'});await click('[data-widget-development-open]');
  await waitFor(async()=>await status()==='watching'&&(await api(`/studio/items/${id}`)).headRevision!==updated.headRevision,'reopen selected directory');
  assert.equal(await js(`document.querySelector('[data-widget-development]').getAttribute('data-widget-development')`),id);
  assert.equal((await api('/studio/items')).items.length,before,'reopening a directory reuses its development item');
  const latest=await api(`/studio/items/${id}`);
  await setting();await click('#pudding-widget-local-development');
  await waitFor(()=>js(`window.puddingElectronDesktop.widgetDevelopment.state().then(s=>!s.enabled)`),'disable local debugging');
  fs.writeFileSync(path.join(source,'src/App.tsx'),app(4));await new Promise(r=>setTimeout(r,700));
  assert.equal((await api(`/studio/items/${id}`)).headRevision,latest.headRevision,'switching off stops watches');
  await navigate({view:'studio',item:id});
  await waitFor(()=>js(`!!document.querySelector('[data-studio-list]')`),'Studio restored');
  assert.equal(await js(`!!document.querySelector('[data-widget-development-open]')`),false);
  page=await guest(id);await waitFor(()=>page.executeJavaScript(`document.querySelector('[data-count]')?.textContent==='1'`),'data remains after opt-out');
  check('the setting controls the Studio entry; close/disable stop watching; reselecting the directory reuses its item and data');
 }catch(error){
  await screenshot('widget-development-failure-before-cleanup');
  error.message+=`\n${await js(`document.querySelector('[data-widget-development] pre')?.textContent||document.body.innerText`)} `;
  throw error;
 }finally{
  dialog.showOpenDialog=original;
  await js(`window.puddingElectronDesktop.widgetDevelopment.setEnabled(false)`);
 }
};
