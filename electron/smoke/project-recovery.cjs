// Real UI and Core with disposable projects; only network timing and picker results are injected.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
module.exports=async({api,js,waitFor,click,clickText,input,check,screenshot,window,home,dialog,sessionID,secondaryID,projectID,projectRoot})=>{
 const q=JSON.stringify;
 const directoryRow=folder=>`[role="dialog"] [data-project-directory=${q(folder)}]`;
 const nav=search=>js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
 const invalidate=key=>js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:${q(key)}}))`);
 const doc='[data-project-document]:not([hidden])', save=doc+' button[aria-label="保存文件"]';
 const open=async(name,sid=sessionID)=>{await nav({session:sid});await js(`import('/src/state/projectRevealStore.ts').then(m=>m.requestProjectFileReveal({sessionID:${q(sid)},rootPath:${q(projectRoot)},relativePath:${q(name)}}))`);await waitFor(()=>js(`document.querySelector(${q(doc)})?.dataset.projectDocument.endsWith(':'+${q(name)})&&Boolean(document.querySelector(${q(doc+' .monaco-editor')})?.checkVisibility())`),'source file visible',30000);};
 const read=()=>js(`import('/__workspace_editor.js').then(({editor})=>editor.getEditors().find(e=>e.getDomNode()?.getBoundingClientRect().width>0)?.getValue())`);
 const edit=async(value)=>{await js(`import('/__workspace_editor.js').then(({editor})=>{const e=editor.getEditors().find(e=>e.getDomNode()?.getBoundingClientRect().width>0); e.executeEdits('m05-audit',[{range:e.getModel().getFullModelRange(),text:${q(value)}}]);})`);await waitFor(()=>js(`document.querySelector(${q(doc)})?.innerText.includes('未保存')`),'dirty marker');};
 const closeClean=async(name)=>{await js(`[...document.querySelectorAll('button.pudding-workspace-tab-close')].find(b=>b.getAttribute('aria-label')?.endsWith(${q(' '+name)})).click()`);};
 const fault=async({suffix,method='POST',mode='lost'})=>js(`(()=>{const original=window.fetch.bind(window);window.__auditFetch=original;window.__auditCalls=[];window.__auditStatus=undefined;window.__auditRelease=undefined;window.fetch=async(...args)=>{const url=new URL(typeof args[0]==='string'?args[0]:args[0].url,location.href);if(url.pathname.endsWith(${q(suffix)})&&(args[1]?.method||'GET')===${q(method)}){window.__auditCalls.push(args[1]?.body);if(${q(mode)}==='before')throw new TypeError('M05 simulated connection failure');const response=await original(...args);window.__auditStatus=response.status;if(${q(mode)}==='hold')await new Promise(resolve=>window.__auditRelease=resolve);else throw new TypeError('M05 discarded committed response');return response;}return original(...args)}})()`);
 const restore=()=>js('window.fetch=window.__auditFetch;void 0');
 // Create the project through the actual dialog, lose a committed response, retry.
 await nav({view:'projects'});await waitFor(()=>js(`!!document.querySelector('[data-project-create]')`),'creation entry');
 await click('[data-project-create]');await input('[role="dialog"] input','M05 lost-create');
 await fault({suffix:'/projects'});await click('[role="dialog"] button[type="submit"]');
 await waitFor(()=>js(`window.__auditStatus===201&&!document.querySelector('[role="dialog"] button[type="submit"]').disabled`),'lost response settled');
 assert.equal((await api('/projects')).projects.filter(p=>p.name==='M05 lost-create').length,1);
 assert.equal(await js(`document.querySelector('[role="dialog"] input').value`),'M05 lost-create');
 await restore();await click('[role="dialog"] button[type="submit"]');
 await waitFor(()=>js(`!document.querySelector('[role="dialog"]')`),'retry acknowledges original project');
 assert.equal((await api('/projects')).projects.filter(p=>p.name==='M05 lost-create').length,1);
 await screenshot('single-project-after-retry');
 check('lost project creation reply retries to the original project without duplicates');
 // Folder forms preserve their identity even if a refresh already lists the committed project.
 const folder=path.join(home,'picked-project');fs.mkdirSync(folder);
 await nav({view:'projects'});await click('[data-project-create]');await input('[role="dialog"] input','Picked retry');
 const previousPicker=dialog.showOpenDialog;dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});
 await js(`[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim().startsWith('添加文件夹')).click()`);await waitFor(()=>js(`document.querySelector(${q(directoryRow(folder))})?.innerText.includes(${q(path.basename(folder))})`),'picked folder');dialog.showOpenDialog=previousPicker;
 await fault({suffix:'/projects'});await click('[role="dialog"] button[type="submit"]');await waitFor(()=>js(`window.__auditStatus===201&&!document.querySelector('[role="dialog"] button[type="submit"]').disabled`),'picked creation reply lost');
 await restore();await invalidate(['projects']);await click('[role="dialog"] button[type="submit"]');await waitFor(()=>js(`!document.querySelector('[role="dialog"]')`),'picked form recovered');
 assert.equal((await api('/projects')).projects.filter(p=>p.rootDirs.includes(folder)).length,1);check('folder form retries its original creation after project-list reconciliation');
 // Real Chromium directory drop, including retry after the project has appeared in cache.
 const dropped=path.join(home,'dropped-project');fs.mkdirSync(dropped);await nav({view:'projects'});
 const drop=async()=>{const rect=await js(`document.querySelector('[data-project-landing]').getBoundingClientRect().toJSON()`);const debug=window.webContents.debugger;debug.attach('1.3');try{for(const type of ['dragEnter','dragOver','drop'])await debug.sendCommand('Input.dispatchDragEvent',{type,x:rect.x+rect.width/2,y:rect.y+rect.height/2,data:{items:[],files:[dropped],dragOperationsMask:1}});}finally{debug.detach();}};
 await fault({suffix:'/projects'});await drop();await waitFor(()=>js('window.__auditStatus===201'),'drop committed');await waitFor(()=>js(`[...document.querySelectorAll('[data-sonner-toast]')].some(el=>el.textContent.includes('项目创建失败'))`),'drop failure feedback');await restore();await invalidate(['projects']);await drop();
 await waitFor(()=>js(`import('/src/main.tsx').then(({router})=>router.state.location.search.draft==='1')`),'drop retry opens original project');
 assert.equal((await api('/projects')).projects.filter(p=>p.rootDirs.includes(dropped)).length,1);check('directory-drop retry keeps one project and opens the recovered result');
 // A late acknowledgement updates facts but does not undo the user's navigation.
 await nav({view:'projects'});await click('[data-project-create]');await input('[role="dialog"] input','Late creation');await fault({suffix:'/projects',mode:'hold'});await click('[role="dialog"] button[type="submit"]');await waitFor(()=>js(`typeof window.__auditRelease==='function'`),'creation held');
 await nav({view:'projects',project:projectID});await js('window.__auditRelease();void 0');await waitFor(()=>js(`!document.querySelector('[role="dialog"]')`),'old creation form acknowledged');await restore();
 assert.equal(await js(`import('/src/main.tsx').then(({router})=>router.state.location.search.project)`),projectID);check('late creation acknowledgement closes its form without replacing later navigation');
 // Save pre-commit failure, successful response delayed while user keeps typing.
 const name='audit-save.txt',target=path.join(projectRoot,name);fs.writeFileSync(target,'Original\n');await open(name);await edit('First draft\n');
 await fault({suffix:'/project/file',method:'PUT',mode:'before'});await click(save);await waitFor(()=>js(`window.__auditCalls.length===1&&!document.querySelector(${q(save)}).disabled`),'save failure settled');
 assert.equal(await read(),'First draft\n');assert.equal(fs.readFileSync(target,'utf8'),'Original\n');assert.ok(await js(`document.querySelector('[data-sonner-toast]')?.textContent`));await restore();check('pre-commit save failure retains draft, leaves disk unchanged and shows error');
 await fault({suffix:'/project/file',method:'PUT',mode:'hold'});await click(save);await waitFor(()=>js(`typeof window.__auditRelease==='function'`),'save committed, response held');
 await edit('First draft\nLater input\n');await edit('Original\n');await js('window.__auditRelease();void 0');await waitFor(()=>js(`!document.querySelector(${q(save)}).disabled`),'save response leaves new edits dirty');
 assert.equal(await read(),'Original\n');assert.equal(fs.readFileSync(target,'utf8'),'First draft\n');await restore();check('saving keeps later typing including undo to the old base while committing only the submitted snapshot');
 await edit('First draft\nLater input\n');
 // Switching conversations keeps the existing editor/draft; explicit close prompts.
 await open(name,secondaryID);assert.equal(await read(),'First draft\n');await open(name);assert.equal(await read(),'First draft\nLater input\n');check('conversation switches keep separate unsaved file drafts');
 await closeClean(name);await waitFor(()=>js(`Boolean(document.querySelector('[role="alertdialog"]'))`),'unsaved file close prompt');await clickText('取消','[role="alertdialog"] button');assert.equal(await read(),'First draft\nLater input\n');check('closing an unsaved file asks and cancellation preserves the draft');
 // Edit from project details and remove the root holding a dirty editor.
 // Keep a second root so the roots reconciliation has a nonempty permitted set.
 const extra=path.join(home,'other-root');fs.mkdirSync(extra);await api(`/projects/${projectID}`,'PATCH',{rootDirs:[projectRoot,extra]});await invalidate(['projects']);await invalidate(['session',sessionID,'project']);
 await nav({view:'projects',project:projectID});await waitFor(()=>js(`Boolean(document.querySelector('[data-project-detail] [data-project-edit]'))`),'project detail');
 assert.equal(await js(`import('/__workspace_editor.js').then(({editor})=>editor.getModels().some(m=>m.getValue()==='First draft\\nLater input\\n'))`),true,'project navigation alone retains dirty model');
 await click('[data-project-detail] [data-project-edit]');
 await click('[role="dialog"] button[aria-label="移除目录“project”"]');await click('[role="dialog"] button[type="submit"]');
 await waitFor(()=>js(`!document.querySelector('[role="dialog"]')`),'project edit saved');await nav({session:sessionID});await invalidate(['session',sessionID,'project']);
 await waitFor(()=>js(`document.querySelector(${q(doc+' [data-project-preserved-draft] textarea')})?.value==='First draft\\nLater input\\n'`),'removed-root draft remains visible');
 assert.equal(await js(`document.querySelector(${q(save)}).disabled`),true);
 assert.equal(fs.readFileSync(target,'utf8'),'First draft\n');
 await screenshot('removed-root-retained-draft');
 check('removing a root retains unsaved text in a read-only recovery view and disables saving');
 const retained=()=>js(`document.querySelector(${q(doc+' [data-project-preserved-draft] textarea')})?.value`);
 await api(`/projects/${projectID}`,'PATCH',{rootDirs:[]});await invalidate(['session',sessionID,'project']);
 await waitFor(async()=>await retained()==='First draft\nLater input\n','last root removed, draft retained');
 check('removing the last root also preserves the file buffer');
 await api(`/sessions/${sessionID}`,'PATCH',{projectID:''});await invalidate(['sessions']);await invalidate(['session',sessionID]);
 await waitFor(async()=>await retained()==='First draft\nLater input\n','project unbound, draft retained');
 await api(`/sessions/${sessionID}`,'PATCH',{projectID});await api(`/projects/${projectID}`,'PATCH',{rootDirs:[projectRoot,extra]});await invalidate(['projects']);await invalidate(['sessions']);await invalidate(['session',sessionID]);await open(name);
 assert.equal(await read(),'First draft\nLater input\n');
 check('changing project ownership retains the draft; reauthorizing the original root restores editing');
 // Veto a normal reload, then explicitly permit a reload to prove persistence.
 await edit('Reload-only unsaved\n');const prevented=await js(`(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented})()`);assert.equal(prevented,true);
 await js('window.__beforeProjectReload=true');
 const vetoed=new Promise(resolve=>window.webContents.once('will-prevent-unload',resolve));window.webContents.reload();await vetoed;
 assert.equal(await js('window.__beforeProjectReload'),true);
 let quitPrevented=false;const onQuitPrevented=()=>{quitPrevented=true;};window.webContents.on('will-prevent-unload',onQuitPrevented);
 try{require('electron').app.quit();await waitFor(()=>quitPrevented,'unsaved project file prevents application quit');}finally{window.webContents.off('will-prevent-unload',onQuitPrevented);}
 assert.equal(window.isDestroyed(),false);assert.ok((await api('/projects')).projects.some(p=>p.id===projectID));
 check('unsaved project files prevent application quit and keep the daemon available');
 const loaded=new Promise(resolve=>window.webContents.once('did-finish-load',resolve));window.webContents.once('will-prevent-unload',event=>event.preventDefault());window.webContents.reload();await loaded;
 await waitFor(()=>js(`Boolean(document.querySelector('#root')?.childElementCount)`),'renderer reloaded',30000);await open(name);assert.equal(await read(),'Reload-only unsaved\n');
 assert.equal(fs.readFileSync(target,'utf8'),'First draft\n');
 check('normal refresh is vetoed; explicitly permitted renderer reload restores unsaved content and its revision');
 await click(save);await waitFor(()=>js(`!document.querySelector(${q(doc)})?.innerText.includes('未保存')`),'restored draft saved');assert.equal(fs.readFileSync(target,'utf8'),'Reload-only unsaved\n');
 assert.equal(await js(`import('/src/state/projectFileDrafts.ts').then(m=>m.hasProjectFileDrafts())`),false);
 check('restored draft saves with its original revision and clears the recovery buffer');
 await edit('Discard this draft\n');
 // Close with an explicit discard and ensure a subsequent opening is clean.
 await closeClean(name);await waitFor(()=>js(`Boolean(document.querySelector('[role="alertdialog"]'))`),'discard prompt');
 await clickText('放弃并关闭','[role="alertdialog"] button');await open(name);assert.equal(await read(),'Reload-only unsaved\n');
 check('explicit discard clears the retained buffer instead of resurrecting it on reopen');
 // Project deletion and a target merge both change access while the dirty file stays recoverable.
 await edit('Ownership draft\n');
 for(const action of ['delete','merge']){
   const owner=await api('/projects','POST',{name:'Draft owner '+action,rootDirs:[projectRoot]});
   await api(`/sessions/${sessionID}`,'PATCH',{projectID:owner.id});await invalidate(['projects']);await invalidate(['sessions']);await invalidate(['session',sessionID]);await open(name);
   if(action==='delete')await api(`/projects/${owner.id}`,'DELETE');
   else {const from=await api('/projects','POST',{name:'Other roots',rootDirs:[extra]});await api(`/projects/${owner.id}/merge`,'POST',{sourceProjectID:from.id,name:'Merged owner',rootDirs:[extra],clientRequestID:'draft-merge'});}
   await invalidate(['projects']);await invalidate(['sessions']);await invalidate(['session',sessionID]);await waitFor(async()=>await retained()==='Ownership draft\n',action+' retains inaccessible draft');
   assert.equal(await js(`document.querySelector(${q(save)}).disabled`),true);
   await api(`/sessions/${sessionID}`,'PATCH',{projectID});await invalidate(['sessions']);await invalidate(['session',sessionID]);await open(name);assert.equal(await read(),'Ownership draft\n');
 }
 check('project removal and merge preserve inaccessible drafts without extending access');
 await closeClean(name);await clickText('放弃并关闭','[role="alertdialog"] button');
 // Actual merge: source sessions move once; lost reply leaves the old dialog retrying a deleted source.
 const mergeRoot=path.join(home,'merge-root');fs.mkdirSync(mergeRoot);
 const source=await api('/projects','POST',{name:'M05 merge source',rootDirs:[mergeRoot]});
 const dest=await api('/projects','POST',{name:'M05 merge target',rootDirs:[]});
 const moved=await api('/sessions','POST',{title:'Source history',provider:'mock',model:'mock',projectID:source.id});
 await invalidate(['projects']);await invalidate(['sessions']);await nav({view:'projects',project:dest.id});
 await waitFor(()=>js(`document.querySelector('[data-project-detail]')?.dataset.projectDetail===${q(dest.id)}`),'merge target detail');await click('[data-project-detail] [data-project-edit]');
 const originalPicker=dialog.showOpenDialog;dialog.showOpenDialog=async()=>({canceled:false,filePaths:[mergeRoot]});
 await js(`[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim().startsWith('添加文件夹')).click()`);await waitFor(()=>js(`document.querySelector(${q(directoryRow(mergeRoot))})?.innerText.includes(${q(path.basename(mergeRoot))})`),'picked merge folder');dialog.showOpenDialog=originalPicker;
 await input('[role="dialog"] input','M05 merge source');await fault({suffix:`/projects/${dest.id}/merge`,mode:'before'});await click('[role="dialog"] button[type="submit"]');
 await waitFor(()=>js(`window.__auditCalls.length===1&&!document.querySelector('[role="dialog"] button[type="submit"]').disabled`),'pre-commit merge failure');
 assert.equal((await api(`/sessions/${moved.id}`)).projectID,source.id);assert.ok((await api('/projects')).projects.some(p=>p.id===source.id));assert.equal(await js(`document.querySelector('[role="dialog"] input').value`),'M05 merge source');await restore();
 check('pre-commit merge failure preserves its form, source project and conversation ownership');
 await fault({suffix:`/projects/${dest.id}/merge`});await click('[role="dialog"] button[type="submit"]');
 await waitFor(()=>js(`window.__auditStatus===200&&!document.querySelector('[role="dialog"] button[type="submit"]').disabled`),'lost merge response');
 assert.equal((await api('/projects')).projects.some(p=>p.id===source.id),false);assert.equal((await api(`/sessions/${moved.id}`)).projectID,dest.id);
 await restore();
 await api(`/projects/${dest.id}`,'PATCH',{name:'Later project name',rootDirs:[extra]});await invalidate(['projects']);await invalidate(['sessions']);
 await click('[role="dialog"] button[type="submit"]');await waitFor(()=>js(`!document.querySelector('[role="dialog"]')`),'merge retry finishes original intent');
 const latest=await api(`/projects/${dest.id}`);assert.equal(latest.name,'Later project name');assert.deepEqual(latest.rootDirs,[extra]);
 assert.equal((await api(`/sessions/${moved.id}`)).projectID,dest.id);
 await screenshot('merge-recovered-current-project');
 check('merge retry survives deleted source and refreshed caches, preserves history and later target edits');
 // Close isolated dialogs to finish.
 await js(`import('/src/state/projectFileDrafts.ts').then(m=>m.clearProjectFileDrafts())`);
};
