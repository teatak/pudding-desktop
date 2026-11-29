const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ api, js, click, clickText, waitFor, check, screenshot, window, home }) => {
  const ui = await require('./ui-text.cjs')(js, {"archive": "studio.archive", "more": "studio.moreActions", "nativeMore": "editor.more", "closeTab": "studio.closeTab", "closeFailed": "studio.closeSaveFailed", "undoArchive": "common.undoArchive", "unsaved": "studio.archiveSaveFailed", "latest": "editor.loadLatest", "clear": "studio.archivesClear"});
  const navigate = search => js(`(async()=>{const {router}=await import('/src/main.tsx');const {invalidateStudioItems}=await import('/src/studio/client.ts');await invalidateStudioItems(router.options.context.queryClient);await router.navigate({to:'/',search:${JSON.stringify(search)}})})()`);
  const archived = async id => (await api('/studio/items?scope=archived')).items.find(item => item.id === id);
  const archiveItem = async id => {
    // Opened-list rows now close tabs. Archiving belongs to the content menu.
    await navigate({view:'studio',item:id});
    const menu = `[data-studio-toolbar] [data-editor-file-menu], [data-studio-toolbar] button${ui.aria.nativeMore}`;
    await click(menu);
    await clickText(ui.text.archive,'[role=menuitem]');
  };
  const row = id => `[data-studio-archived-item="${id}"]`;
  const noConfirmation = async () => assert.equal(await js("!!document.querySelector('[role=alertdialog]')"), false);
  const archiveReady = async id => {
    await waitFor(async()=>!!await archived(id), 'resource archived');
    await waitFor(()=>js(`!document.querySelector('[data-studio-list-item="${id}"]')`),'active list removes archive');
    await noConfirmation();
  };
  const archivesPage = async () => {
    await navigate({view:'settings',section:'archives'});
    await click('[data-studio-archives-tab]');
    await waitFor(()=>js("!!document.querySelector('[data-studio-archives]')"),'Studio archives settings');
  };
  const doc = await api('/studio/items','POST',{kind:'page',name:'归档文档',body:'Original text.\n'});
  const table = await api('/studio/items','POST',{kind:'sheet',name:'归档表格',body:{columns:[{id:'name',name:'名称',type:'text'}],rows:[{id:'row',cells:{name:'Original'}}]}});
  const widget = await api('/studio/items','POST',{kind:'widget',name:'归档小组件'});
  const asset = path.join(home,'studio',doc.id,'content','assets','fixture.txt');
  fs.mkdirSync(path.dirname(asset),{recursive:true});fs.writeFileSync(asset,'retained attachment');
  await navigate({view:'studio',item:doc.id});
  const editor=`[data-page="${doc.id}"] .pudding-crepe-content[contenteditable=true]`;
  await waitFor(()=>js(`!!document.querySelector(${JSON.stringify(editor)})`),'document editor');
  // Hold an actual editor save while the user requests archive.
  await js(`(()=>{const original=window.fetch;window.__restoreArchiveSave=()=>window.fetch=original;window.fetch=async(...args)=>{if(String(args[0]).includes('/studio/items/${doc.id}/content') && args[1]?.method==='PUT') await new Promise(resolve=>window.__releaseArchiveSave=resolve);return original(...args);};})()`);
  await js(`(()=>{const e=document.querySelector(${JSON.stringify(editor)});e.focus();const r=document.createRange();r.selectNodeContents(e);getSelection().removeAllRanges();getSelection().addRange(r)})()`);
  await window.webContents.insertText('Saved before archive.\n');
  await waitFor(()=>js("typeof window.__releaseArchiveSave==='function'"),'editor save in flight');
  await click('[data-studio-toolbar] [data-editor-file-menu]');
  await clickText(ui.text.archive,'[role=menuitem]');
  await noConfirmation();
  await waitFor(()=>js(`!!document.querySelector(${JSON.stringify(editor)})?.closest('[inert]')`),'all document views block new input while archive is pending');
  assert.equal(await archived(doc.id),undefined,'archive waits for saving');
  await js("window.__restoreArchiveSave();window.__releaseArchiveSave()");
  await archiveReady(doc.id);
  assert.equal(fs.readFileSync(asset,'utf8'),'retained attachment');
  check('document menu archives without confirmation after the in-flight editor save, retaining attachments');

  const undoNotice = `[data-testid="studio-archive-${doc.id}"]:not([data-removed="true"])`;
  await waitFor(()=>js(`document.querySelector(${JSON.stringify(undoNotice)})?.textContent.includes(${JSON.stringify(ui.text.undoArchive)})`),'archive toast offers undo');
  assert.equal(await js(`document.querySelector('[data-sonner-toaster]')?.getAttribute('data-y-position')`), 'top');
  assert.equal(await js(`document.querySelector('[data-sonner-toaster]')?.getAttribute('data-x-position')`), 'center');
  await screenshot('studio-archive-undo');
  await js(`(()=>{const original=window.fetch;window.__archiveUndoResponses=[];window.__restoreUndoFetch=()=>{window.fetch=original;};window.fetch=async(...args)=>{const response=await original(...args);if(String(args[0]).includes('/studio/items/${doc.id}')&&!response.ok)window.__archiveUndoResponses.push({status:response.status,error:await response.clone().text()});return response;};})()`);
  await js(`document.querySelector(${JSON.stringify(undoNotice)}).querySelector('[data-action]').click()`);
  try { await waitFor(async()=>!await archived(doc.id),'toast undo restores archived document'); }
  catch(error) { console.info('[archive-undo]',await js(`window.__archiveUndoResponses`)); throw error; }
  finally { await js(`window.__restoreUndoFetch()`); }
  assert.equal((await api(`/studio/items/${doc.id}/content`)).body,'Saved before archive.\n');
  assert.equal(fs.readFileSync(asset,'utf8'),'retained attachment');
  await navigate({view:'studio',item:doc.id});
  await waitFor(()=>js(`!!document.querySelector(${JSON.stringify(editor)})`),'undone document can reopen');
  await archiveItem(doc.id); await archiveReady(doc.id);
  check('top-center archive toast restores the exact resource and attachments after the editor unmounts');

  await navigate({view:'studio',item:table.id});
  const cell=`[data-native-sheet="${table.id}"] [data-cell-input]`;
  await waitFor(()=>js(`!!document.querySelector(${JSON.stringify(cell)})`),'table editor');
  await js(`(()=>{const e=document.querySelector(${JSON.stringify(cell)});e.focus();e.select()})()`);
  await window.webContents.insertText('Saved table cell');
  await archiveItem(table.id);
  await archiveReady(table.id);
  check('table content-menu archive saves pending cell edits without confirmation');

  await navigate({view:'studio',item:widget.id});
  await click(`button${ui.aria.more}`);
  await clickText(ui.text.archive,'[role=menuitem]');
  await archiveReady(widget.id);
  check('widget toolbar uses the same archive action');
  await archivesPage();
  for (const item of [doc,table,widget]) await waitFor(()=>js(`!!document.querySelector('${row(item.id)}')`),'archived item visible');
  await screenshot('studio-archives');
  await click(`${row(doc.id)} [data-studio-restore]`);
  await waitFor(async()=>!await archived(doc.id),'document restored');
  assert.ok((await api(`/studio/items/${doc.id}/content`)).body.includes('Saved before archive.'));
  assert.equal(fs.readFileSync(asset,'utf8'),'retained attachment');
  await click(`${row(table.id)} [data-studio-restore]`);
  await waitFor(async()=>!await archived(table.id),'table restored');
  assert.equal((await api(`/studio/items/${table.id}/content`)).body.rows[0].cells.name,'Saved table cell');
  await noConfirmation();
  check('settings restores document content, table edits and attachments without confirmation');
  await navigate({view:'studio',item:doc.id});
  await waitFor(()=>js(`!!document.querySelector(${JSON.stringify(editor)})`),'restored editor ready');
  const base = await api(`/studio/items/${doc.id}/content`);
  await js(`(()=>{const e=document.querySelector(${JSON.stringify(editor)});e.focus();const r=document.createRange();r.selectNodeContents(e);getSelection().removeAllRanges();getSelection().addRange(r)})()`);
  await window.webContents.insertText('Unresolved local text.\n');
  await api(`/studio/items/${doc.id}/content`,'PUT',{clientRequestID:'archive-conflict',expectedHash:base.contentHash,body:'External text.\n'});
  await waitFor(()=>js(`!!document.querySelector('[data-page="${doc.id}"] [data-page-conflict]')`),'save conflict');
  const closeLabel = await js(`${JSON.stringify(ui.text.closeTab)}+' '+document.querySelector('[data-studio-list-item="${doc.id}"]').textContent.trim()`);
  await click(`li:has([data-studio-list-item="${doc.id}"]) button[aria-label=${JSON.stringify(closeLabel)}]`);
  await waitFor(()=>js(`[...document.querySelectorAll('[data-sonner-toast]')].some(e=>e.textContent.includes(${JSON.stringify(ui.text.closeFailed)}))`),'conflict prevents closing unsaved content');
  assert.equal(await js(`new URL(location.href).searchParams.get('item')`),doc.id);
  assert.equal(await js(`document.querySelector(${JSON.stringify(editor)}).textContent.includes('Unresolved local text.')`),true);
  await archiveItem(doc.id);
  await waitFor(()=>js(`[...document.querySelectorAll('[data-sonner-toast]')].some(e=>e.textContent.includes(${JSON.stringify(ui.text.unsaved)}))`),'archive explains unresolved edits');
  assert.equal(await archived(doc.id),undefined,'conflicted resource stays active');
  await noConfirmation();
  await navigate({view:'studio',item:doc.id});
  await waitFor(()=>js(`document.querySelector(${JSON.stringify(editor)})?.textContent.includes('Unresolved local text.')`),'draft survives rejected close and archive');
  await clickText(ui.text.latest,`[data-page="${doc.id}"] [data-page-conflict] button`);
  await waitFor(()=>js(`!document.querySelector('[data-page="${doc.id}"] [data-page-conflict]')`),'conflict resolved by preserving draft');
  const revisions = await api(`/studio/items/${doc.id}/revisions`);
  const bodies = await Promise.all(revisions.revisions.map(r=>api(`/studio/items/${doc.id}/revisions/${r.hash}`)));
  assert.ok(bodies.some(r=>r.revision.body.includes('Unresolved local text.')),'local conflict preserved in history');
  await archiveItem(doc.id);await archiveReady(doc.id);
  await archivesPage();
  await click(`${row(doc.id)} [data-studio-restore]`);
  await waitFor(async()=>!await archived(doc.id),'conflict-resolved document restored');
  assert.equal((await api(`/studio/items/${doc.id}/content`)).body,'External text.\n');
  check('conflicting drafts block close and archive until resolved; local and external versions remain in history');
  await click(`${row(widget.id)} [data-studio-purge]`);
  await waitFor(()=>js("!!document.querySelector('[data-studio-purge-confirm]')"),'permanent deletion confirmation');
  assert.ok(await archived(widget.id),'confirmation has not deleted anything');
  await click('[data-studio-purge-confirm]');
  await waitFor(async()=>!await archived(widget.id),'widget permanently deleted');
  check('only permanent deletion requires confirmation');

  // Delayed archive completion must not steal a later navigation.
  await navigate({view:'studio',item:doc.id});
  await js(`(()=>{const original=window.fetch;window.__restoreArchiveRequest=()=>window.fetch=original;window.fetch=async(...args)=>{if(String(args[0]).endsWith('/studio/items/${doc.id}/archive')) await new Promise(resolve=>window.__releaseArchiveRequest=resolve);return original(...args);};})()`);
  await archiveItem(doc.id);
  await waitFor(()=>js("typeof window.__releaseArchiveRequest==='function'"),'archive request delayed');
  await navigate({view:'studio',item:table.id});
  await js("window.__restoreArchiveRequest();window.__releaseArchiveRequest()");
  await archiveReady(doc.id);
  assert.equal(await js("new URL(location.href).searchParams.get('item')"),table.id);
  await archiveItem(table.id);await archiveReady(table.id);
  await archivesPage();
  await clickText(ui.text.clear,'[data-studio-archives] button');
  await waitFor(()=>js("!!document.querySelector('[data-studio-purge-confirm]')"),'clear confirmation');
  // A partial network failure should leave only remaining items available to retry.
  await js(`(()=>{const original=window.fetch;window.__restorePurgeRequest=()=>window.fetch=original;window.fetch=async(...args)=>{if(String(args[0]).endsWith('/studio/items/${table.id}') && args[1]?.method==='DELETE') throw new Error('Simulated purge failure');return original(...args);};})()`);
  await click('[data-studio-purge-confirm]');
  await waitFor(async()=>!await archived(doc.id),'successful part cleared');
  await waitFor(()=>js("!document.querySelector('[data-studio-purge-confirm]')"),'failed clear returns to refreshed list');
  assert.ok(await archived(table.id),'failed item remains available');
  await js("void window.__restorePurgeRequest()");
  await clickText(ui.text.clear,'[data-studio-archives] button');
  await click('[data-studio-purge-confirm]');
  await waitFor(async()=>(await api('/studio/items?scope=archived')).items.length===0,'remaining archive cleared');
  assert.equal(fs.existsSync(path.join(home,'studio',doc.id)),false,'permanent cleanup removes files');
  check('delayed archive preserves later navigation; clear archives confirms and removes associated files');
};
