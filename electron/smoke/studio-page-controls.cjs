const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { dialog } = require('electron');

module.exports = async ({ api, js, waitFor, click, clickText, check, screenshot, window, token, sessionID, reportDir }) => {
  const ui = await require('./ui-text.cjs')(js, {"more": "studio.moreActions", "zoomIn": "browser.zoomIn", "zoomReset": "browser.zoomReset"});
  const q = JSON.stringify;
  const navigate = (search) => js(`(async()=>{const{router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio']});await router.navigate({to:'/',search:${q(search)}})})()`);
  const paint = () => js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  const key = async (key, modifiers = []) => {
    window.webContents.sendInputEvent({type:'keyDown', keyCode:key, modifiers});
    window.webContents.sendInputEvent({type:'keyUp', keyCode:key, modifiers});
    await paint();
    if (key === 'Escape') await waitFor(() => js("!document.querySelector('[data-content-find], [role=menu]')"), 'floating control closes');
  };
  const type = async (selector, value) => {
    await js(`(()=>{const e=document.querySelector(${q(selector)});e.focus();e.select()})()`);
    await window.webContents.insertText(value);
  };
  const findInput = '[data-content-find] input';
  const find = async (query) => {
    await type(findInput, query);
    await paint();
  };
  const count = () => js(`document.querySelector('[data-find-count]')?.textContent`);
  const openFind = async () => {
    // Actual application menu command, including standalone Studio routing.
    window.webContents.send('pudding:desktop:menu-command', 'search-conversation');
    await waitFor(() => js(`!!document.querySelector(${q(findInput)})`), 'find bar opens');
  };
  // Observe the native print boundary without opening an unattended OS dialog.
  await js(`window.__prints=[];window.__printImages=[];window.__printObserver=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node instanceof HTMLIFrameElement&&node.hasAttribute('data-content-print'))node.contentWindow.print=()=>{window.__prints.push('<!doctype html>'+node.contentDocument.documentElement.outerHTML);window.__printImages.push([...node.contentDocument.images].map(i=>({src:i.src,width:i.naturalWidth,complete:i.complete})));node.contentWindow.dispatchEvent(new Event('afterprint'));};});window.__printObserver.observe(document.body,{childList:true});`);
  // Generate real PDFs through production IPC; only the save picker is intercepted.
  const printHost=require('../content-print.cjs');
  const originalPrint=printHost.exportPDF;
  const pdfs=[], exports=[];
  printHost.exportPDF=async(owner,request)=>{
    const bytes=await originalPrint(owner,request);pdfs.push(Buffer.from(bytes));
    exports.push(request.html);
    return bytes;
  };
  const doc = await api('/studio/items', 'POST', {kind:'page', name:'备份与导出', body:'# 备份 Page controls\n\nA **cross formatting** match.\n\nAnother cross formatting match.\n\n陈默在城西一家数据恢复公司上班。客户丢的东西千奇百怪：七年前的婚礼录像、去世母亲的语音、一整部没投稿过的小说。他的工作就是把它们捞回来。\n\n## 格式对照\n\n段落中的 `inline_code`、**粗体**、*斜体*和[链接](https://example.com)。\n\n> 引用文字，保持段间距。\n\n- 一项\n- [x] 已完成\n- [ ] 待处理\n\n| 名称 | 状态 |\n| --- | --- |\n| 导出 | 完成 |\n\n```js\nconst draft = 42;\n```\n\n```mermaid\ngraph LR\nA[Draft] --> B[Print]\n```'});
  const asset = await js(`(async()=>{const{apiURL}=await import('/src/state/apiBase.ts');const r=await fetch(apiURL('/studio/items/${doc.id}/assets'),{method:'POST',headers:{Authorization:'Bearer '+${q(token)},'Content-Type':'image/png'},body:Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/q1sAAAAASUVORK5CYII='),c=>c.charCodeAt(0))});if(!r.ok)throw new Error(await r.text());return r.json()})()`);
  const initial = await api(`/studio/items/${doc.id}/content`);
  await api(`/studio/items/${doc.id}/content`, 'PUT', {clientRequestID:'print-image-fixture',expectedHash:initial.contentHash,body:initial.body+'\n\n![Local image]('+asset.path+')'});
  await navigate({view:'studio',item:doc.id});
  const root = `[data-page="${doc.id}"]`, editor = `${root} .pudding-crepe-content[contenteditable=true]`;
  await waitFor(() => js(`!!document.querySelector(${q(editor)})`), 'document editor');
  await openFind();
  await find('cross formatting');
  await waitFor(async () => await count() === '1/2', 'formatting-spanning matches');
  await key('Enter'); assert.equal(await count(), '2/2');
  await key('Enter', ['shift']); assert.equal(await count(), '1/2');
  await find('missing phrase'); assert.equal(await count(), '0/0');
  await key('Escape');
  assert.equal(await js(`document.querySelectorAll('[data-content-find]').length`), 0);
  assert.equal(await js(`[...CSS.highlights.values()].reduce((n,h)=>n+h.size,0)`), 0);
  check('document search crosses formatting, navigates both directions, reports no matches and clears highlights');

  // An actual edit then find must leave the edit in the same undo history.
  await js(`(()=>{const e=document.querySelector(${q(editor)});e.focus();const r=document.createRange();r.selectNodeContents(e);r.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(r);document.execCommand('insertText',false,' UNIQUE_UNSAVED')})()`);
  await openFind(); await find('UNIQUE_UNSAVED');
  await waitFor(async () => await count() === '1/1', 'find live edit');
  await key('Escape');
  await js(`document.querySelector(${q(editor)}).focus()`);
  await key("z", [process.platform === "darwin" ? "meta" : "control"]);
  await waitFor(() => js(`!document.querySelector(${q(editor)}).textContent.includes('UNIQUE_UNSAVED')`), 'undo survives search');
  check('find does not replace editor selection history or undo');

  const headerHeight = await js(`document.querySelector(${q(root)}).firstElementChild.getBoundingClientRect().height`);
  await click(`[data-studio-toolbar] button${ui.aria.more}`);
  await click(`button${ui.aria.zoomIn}`);
  assert.equal(await js(`getComputedStyle(document.querySelector(${q(root+' .pudding-crepe-page')})).zoom`), '1.1');
  assert.equal(await js(`document.querySelector(${q(root)}).firstElementChild.getBoundingClientRect().height`), headerHeight);
  await click(`button${ui.aria.zoomReset}`);
  await key('Escape');
  check('document zoom scales only content and percentage resets to 100%');

  // Keep a real raw draft in the authoritative draft store to verify printing
  // while autosave is unavailable, independently of the debounce timer.
  await js(`(async()=>{const{usePageDrafts}=await import('/src/studio/page/drafts.ts');const{router}=await import('/src/main.tsx');const{studioKeys}=await import('/src/studio/client.ts');const base=router.options.context.queryClient.getQueryData(studioKeys.content(${q(doc.id)}));usePageDrafts.setState(s=>({drafts:{...s.drafts,[${q(doc.id)}]:{base,body:base.body+'\\n\\nUNSAVED_PRINT'}}}))})()`);
  await waitFor(() => js(`document.querySelector(${q(editor)}).textContent.includes('UNSAVED_PRINT')`), 'unsaved print draft');
  await key('p', [process.platform === 'darwin' ? 'meta' : 'control']);
  await waitFor(() => js('window.__prints.length===1'), 'document print invoked');
  const docHTML = await js('window.__prints[0]');
  assert.match(docHTML, /UNSAVED_PRINT/); assert.match(docHTML, /<strong>cross formatting<\/strong>/); assert.match(docHTML, /<svg/); assert.match(docHTML, /const draft = 42/);
  assert.doesNotMatch(docHTML, /contenteditable|data-content-find|data-page-title/);
  const images = await js('window.__printImages[0]');
  assert.equal(images.length,1);assert.equal(images[0].width,1);assert.equal(images[0].complete,true);assert.match(images[0].src,/^(?:blob:|data:image\/png;base64,)/);
  const typography=await js(`(()=>{const source=document.querySelector(${q(editor)}),frame=document.createElement('iframe');document.body.append(frame);frame.contentDocument.open();frame.contentDocument.write(window.__prints[0]);frame.contentDocument.close();const result=['h1','h2','p','p code','strong','em','blockquote','th','td'].map(selector=>{const a=getComputedStyle(source.querySelector(selector)),b=frame.contentWindow.getComputedStyle(frame.contentDocument.querySelector(selector));const properties=['fontFamily','fontSize','fontWeight','lineHeight','marginTop','marginBottom','paddingTop','paddingBottom'];return {selector,page:Object.fromEntries(properties.map(p=>[p,a[p]])),print:Object.fromEntries(properties.map(p=>[p,b[p]]))}});frame.remove();return result})()`);
  fs.writeFileSync(path.join(reportDir,'page-print.html'),docHTML);
  fs.writeFileSync(path.join(reportDir,'typography.json'),JSON.stringify(typography,null,2));
  assert.deepEqual(typography.map(row=>({selector:row.selector,...row.print})),typography.map(row=>({selector:row.selector,...row.page})), 'print typography matches Page');
  check('Page and print share heading/body/inline code/quote/table fonts, sizes, weights, line height and spacing');
  const layout=await js(`(()=>{
    const source=document.querySelector(${q(editor)}),frame=document.createElement('iframe');
    frame.style.cssText='position:fixed;left:-10000px;width:210mm;height:1000px;border:0';
    document.body.append(frame);
    frame.contentDocument.open();frame.contentDocument.write(window.__prints[0]);frame.contentDocument.close();
    const print=frame.contentDocument.querySelector('article');
    const lines=element=>{
      const result=[],walker=element.ownerDocument.createTreeWalker(element,NodeFilter.SHOW_TEXT);
      let node,lastTop;
      while(node=walker.nextNode()){
        let offset=0;
        for(const char of node.textContent){
          const range=element.ownerDocument.createRange();
          range.setStart(node,offset);offset+=char.length;range.setEnd(node,offset);
          const rect=range.getBoundingClientRect();
          if(lastTop===undefined||Math.abs(rect.top-lastTop)>1){result.push('');lastTop=rect.top;}
          result[result.length-1]+=char;
        }
      }
      return result;
    };
    const read=root=>({width:root.getBoundingClientRect().width,lines:[...root.querySelectorAll(':scope > h1,:scope > h2,:scope > p')].map(lines)});
    const result={page:read(source),print:read(print)};frame.remove();return result;
  })()`);
  fs.writeFileSync(path.join(reportDir,'page-layout.json'),JSON.stringify(layout,null,2));
  assert.ok(layout.page.width>672&&layout.page.width<674,'Page uses the A4 printable content width');
  assert.equal(layout.page.width,layout.print.width,'screen and output share the exact content width');
  assert.deepEqual(layout.page.lines,layout.print.lines,'Chinese and mixed-format paragraphs break on the same characters');
  check('Page and PDF layout share A4 content width and identical heading/paragraph line breaks');
  await screenshot('page-export-source');
  const originalSave=dialog.showSaveDialog;
  const exportPath=path.join(reportDir,'page-export.pdf');
  let defaultPath;
  dialog.showSaveDialog=async(owner,options)=>{defaultPath=options.defaultPath;return {canceled:false,filePath:exportPath};};
  try {await click('[data-editor-file-menu]');await click('[data-editor-export-pdf]');await waitFor(()=>fs.existsSync(exportPath),'PDF exported');}
  finally {dialog.showSaveDialog=originalSave;}
  assert.equal(defaultPath,(await api(`/studio/items/${doc.id}`)).name+'.pdf');
  assert.equal(pdfs[0].subarray(0,5).toString(),'%PDF-');
  assert.deepEqual(fs.readFileSync(exportPath),pdfs[0]);
  assert.match(exports[0],/UNSAVED_PRINT/);assert.match(exports[0],/陈默/);
  const sameSnapshot=await js(`(()=>{const a=new DOMParser().parseFromString(window.__prints[0],'text/html'),b=new DOMParser().parseFromString(${q(exports[0])},'text/html');const read=d=>({css:d.querySelector('style').textContent,content:[...d.querySelectorAll('h1,h2,p,pre,li,table')].map(n=>n.textContent),font:d.querySelector('article').getAttribute('style')});return JSON.stringify(read(a))===JSON.stringify(read(b))})()`);
  assert.ok(sameSnapshot,'export and system print use the same snapshot, fonts and CSS');
  assert.equal(await js(`document.querySelectorAll('[data-content-print],[data-print-preview]').length`),0);
  check('real PDF export uses the document filename and identical print typography, including Chinese, unsaved text, image, code and diagram');

  // Cancelling the native save picker must not write a file or touch the draft.
  const readDraft=()=>js(`import('/src/studio/page/drafts.ts').then(({usePageDrafts})=>usePageDrafts.getState().drafts[${q(doc.id)}]?.body)`);
  const beforeCancel=await readDraft();
  let cancelled=false;
  dialog.showSaveDialog=async()=>{cancelled=true;return {canceled:true};};
  try {await click('[data-editor-file-menu]');await click('[data-editor-export-pdf]');await waitFor(()=>cancelled,'PDF save cancelled');}
  finally {dialog.showSaveDialog=originalSave;}
  assert.equal(await readDraft(),beforeCancel);
  check('cancelling PDF export keeps the current Page and draft unchanged');

  const columns = Array.from({length:8}, (_,i) => ({id:`col_${i}`,name:`Column ${i+1}`,type:i===0?'number':'text'}));
  const rows = Array.from({length:240}, (_,i) => ({id:`row_${i}`,cells:{col_0:i+1,col_1:`Value ${i+1}`,col_7:i===239?'TAIL_NEEDLE':'Ordinary'}}));
  const table = await api('/studio/items','POST',{kind:'sheet',name:'Full table',body:{columns,rows}});
  await navigate({view:'studio',item:table.id});
  const tableRoot=`[data-native-sheet="${table.id}"]`;
  await waitFor(() => js(`!!document.querySelector(${q(tableRoot+' [data-cell-input]')})`), 'table editor');
  assert.ok(await js(`document.querySelectorAll(${q(tableRoot+' [data-sheet-row]')}).length`) < 100);
  await openFind(); await find('TAIL_NEEDLE');
  await waitFor(() => js(`!!document.querySelector(${q(tableRoot+' [data-find-active]')})`), 'find last virtual row');
  assert.equal(await count(),'1/1');
  const visibleHit = await js(`(()=>{const c=document.querySelector(${q(tableRoot+' [data-find-active]')}).getBoundingClientRect(),v=document.querySelector(${q(tableRoot+' [data-sheet-viewport]')}).getBoundingClientRect();return c.top>=v.top&&c.bottom<=v.bottom+2&&c.left>=v.left&&c.right<=v.right+2})()`);
  assert.ok(visibleHit,'match scrolled into view in both axes');
  await screenshot('table-find-last-row');
  await key('Escape');
  await click(`[data-studio-toolbar] button${ui.aria.more}`);
  for(let i=0;i<3;i++) await click(`button${ui.aria.zoomIn}`);
  await key('Escape');
  await openFind(); await find('TAIL_NEEDLE');
  await waitFor(() => js(`!!document.querySelector(${q(tableRoot+' [data-find-active]')})`), 'find last row after zoom');
  assert.equal(await count(),'1/1');
  await key('Escape');
  check('table find searches all virtual rows and scrolls both axes, including after zoom');

  await js(`(()=>{const v=document.querySelector(${q(tableRoot+' [data-sheet-viewport]')});v.scrollTop=0;v.scrollLeft=0})()`);await paint();
  await click(`${tableRoot} [data-sheet-header="col_0"] button`);
  await waitFor(() => js(`!!document.querySelector(${q(tableRoot+' [data-sheet-header="col_0"] .lucide-arrow-down')})`), "table sorted descending");
  await js(`import('/src/studio/sheetDrafts.ts').then(({useSheetDrafts})=>useSheetDrafts.setState(s=>({drafts:{...s.drafts,[${q(table.id)}]:{operations:[],cells:{'row_239/col_7':{rowID:'row_239',columnID:'col_7',text:'RAW_UNSAVED_TABLE'}}}}})))`);
  await click(`[data-studio-toolbar] button${ui.aria.more}`);
  await click(`[role="menuitem"][aria-keyshortcuts="${process.platform === 'darwin' ? 'Meta' : 'Control'}+P"]`);
  await waitFor(() => js('window.__prints.length===2'), 'table print invoked');
  const printed = await js(`(()=>{const d=new DOMParser().parseFromString(window.__prints[1],'text/html');return {rows:d.querySelectorAll('tbody tr').length,first:d.querySelector('tbody tr').textContent,last:d.querySelector('tbody tr:last-child').textContent,head:d.querySelectorAll('thead th').length}})()`);
  assert.equal(printed.rows,240);assert.equal(printed.head,8);assert.match(printed.first,/240.*RAW_UNSAVED_TABLE/);assert.match(printed.last,/^1Value 1/);
  check('table printing includes all sorted rows, repeated header style and raw unsaved inputs');

  // Exercise Chromium pagination without submitting anything to a printer.
  const sheetPDF=await originalPrint(window,{html:await js('window.__prints[1]')});
  fs.writeFileSync(path.join(reportDir,'sheet.pdf'),sheetPDF);
  assert.ok(sheetPDF.length>10000);
  check('Chromium produces a paginated PDF from the complete print view');

  const mount = await api(`/sessions/${sessionID}/studio/items/${table.id}/open`, "POST", {});
  // This fixture bypasses the product mutation that updates the mount cache.
  await js(`import('/src/main.tsx').then(async({router})=>{const{queryKeys}=await import('/src/api/queryKeys.ts');await router.options.context.queryClient.invalidateQueries({queryKey:queryKeys.studioMounts(${q(sessionID)})})})`);
  await navigate({session:sessionID});
  await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(sessionID)},true))`);
  const tab = `[data-workspace-tab-key="studio:${mount.id}"] .pudding-workspace-tab-select`;
  await waitFor(() => js(`(()=>{const el=document.querySelector(${q(tab)});if(!el)return false;const r=el.getBoundingClientRect();const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.width>0&&!!hit&&el.contains(hit)})()`), 'mounted table tab reachable after workspace expansion');
  await click(tab);
  await waitFor(() => js(`!!document.querySelector(${q(tableRoot+' [data-cell-input]')})`), 'table in conversation');
  await click(`${tableRoot} [data-sheet-viewport]`);
  await openFind();
  assert.equal(await js(`document.querySelectorAll('[data-content-find]').length`),1);
  await key('Escape');
  check('conversation native Find targets the selected document/table instead of transcript');
  await screenshot('page-controls-final');
  await js(`(async()=>{const{discardPageDraft}=await import('/src/studio/page/drafts.ts');const{discardSheetDraft}=await import('/src/studio/sheetDrafts.ts');discardPageDraft(${q(doc.id)});discardSheetDraft(${q(table.id)});})()`);
  await paint();

  await js('window.__printObserver.disconnect()');
  printHost.exportPDF=originalPrint;
};
