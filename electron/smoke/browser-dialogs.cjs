const assert = require('node:assert/strict');
const { runBrowserOperation } = require('../browser-operation.cjs');

async function withDialogDeadline(promise, description) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`browser dialog smoke timed out: ${description}`)), 5000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async ({host, tab, pageBaseURL, waitUntil}) => {
  const target = {sessionID:tab.sessionID, tabID:tab.tabID};
  const contents = host.getSlot(target).webContents;
  await host.loadURL({...target,url:`${pageBaseURL}/dialogs`});
  const inspect = async (scope=target) => (await host.dialog({...scope,action:'inspect'})).result.dialog;
  const respond = async (dialog, accept, promptText, scope=target) => host.dialog({...scope,action:'respond',dialogID:dialog.dialogID,accept,...(promptText === undefined ? {} : {promptText})});
  for (const [type, accept, text, expected] of [
    ['alert',true,undefined,'done'], ['confirm',false,undefined,false], ['confirm',true,undefined,true],
    ['prompt',true,'entered value','entered value'], ['prompt',true,'',''], ['prompt',false,undefined,null],
  ]) {
    await contents.executeJavaScript(`window.result='pending'; window.mode=${JSON.stringify(type)}; void 0`);
    const started = Date.now();
    await assert.rejects(host.click({...target,selector:'#dialog'}), e=>e.code==='browser_dialog_open');
    assert.ok(Date.now()-started < 2500, 'dialog must release the action queue promptly');
    const dialog = await inspect();
    assert.equal(dialog.type,type);
    assert.equal(dialog.message,'fixture message');
    if(type==='prompt') assert.equal(dialog.defaultPrompt,'initial');
    await assert.rejects(host.dialog({...target,action:'respond',dialogID:'stale',accept:true}),e=>e.code==='browser_dialog_expired');
    await respond(dialog,accept,text);
    await waitUntil(async()=>await contents.executeJavaScript('window.result') === expected);
    assert.equal(await inspect(),null);
    await assert.rejects(respond(dialog,true),e=>e.code==='browser_dialog_expired');
  }
  // Keep a real alert open while a different session performs native input.
  // Focusing A interrupts type before insertion, so a resumed stale command
  // would leave observable input after the dialog response.
  await withDialogDeadline(host.loadURL({...target,url:`${pageBaseURL}/form`}), 'load interrupted-input page');
  const peerTarget = {sessionID:`${tab.sessionID}-dialog-peer`,tabID:'dialog-peer'};
  await withDialogDeadline(host.ensure({...peerTarget,url:`${pageBaseURL}/form`}), 'create independent session');
  const peerContents = host.getSlot(peerTarget).webContents;
  await withDialogDeadline(contents.executeJavaScript(`
    window.modalInputValues=[];
    const input=document.querySelector('#plain-target');
    input.addEventListener('input',()=>window.modalInputValues.push(input.value));
    input.addEventListener('focus',()=>{alert('interrupted input');window.modalFocusReturned=true;},{once:true});
    void 0;
  `), 'prepare interrupted input');
  // Attach the expected rejection before waiting for any other browser event.
  await withDialogDeadline(assert.rejects(
    host.type({...target,selector:'#plain-target',text:'must not be replayed',clear:true}),
    {code:'browser_dialog_open'},
  ), 'interrupt typing on alert');
  const heldDialog = await withDialogDeadline(inspect(), 'inspect held alert');
  assert.equal(heldDialog.type,'alert');
  await withDialogDeadline(host.click({...peerTarget,selector:'#target-button'}), 'click while another session has an alert');
  await withDialogDeadline(host.type({...peerTarget,selector:'#plain-target',text:'independent input',clear:true}), 'type while another session has an alert');
  assert.deepEqual(await withDialogDeadline(peerContents.executeJavaScript(`({
    click:document.querySelector('#click-state').textContent,
    trusted:document.querySelector('#click-trust').textContent,
    value:document.querySelector('#plain-target').value
  })`), 'read independent input effects'), {click:'Clicked:1',trusted:'Trusted:true',value:'independent input'});
  assert.equal((await withDialogDeadline(inspect(), 'confirm original alert stayed open')).dialogID,heldDialog.dialogID);
  await withDialogDeadline(respond(heldDialog,true), 'respond to held alert');
  await withDialogDeadline(host.getSlot(target).inputQueue, 'finish interrupted input cleanup');
  await withDialogDeadline(waitUntil(async()=>await contents.executeJavaScript('window.modalFocusReturned') === true), 'resume alert handler');
  assert.deepEqual(await withDialogDeadline(contents.executeJavaScript('window.modalInputValues'), 'check interrupted input was not replayed'), []);
  await withDialogDeadline(host.type({...target,selector:'#plain-target',text:'resumed input'}), 'type after alert closes');
  assert.deepEqual(await withDialogDeadline(contents.executeJavaScript(`({
    value:document.querySelector('#plain-target').value,inputs:window.modalInputValues
  })`), 'check fresh input without stale replay'), {value:'resumed input',inputs:['resumed input']});
  assert.equal(await withDialogDeadline(inspect(), 'confirm alert is closed'),null);
  await withDialogDeadline(host.closeTab(peerTarget), 'close independent session tab');
  await withDialogDeadline(host.loadURL({...target,url:`${pageBaseURL}/dialogs`}), 'restore dialog page');
  console.log('browser dialogs: held alert permits cross-session click/type; interrupted input is not replayed');
  // Consecutive dialogs must never share an ID or consume one response twice.
  await contents.executeJavaScript(`document.querySelector('#dialog').onclick=()=>{alert('first');window.sequenceResult=confirm('second');};void 0`);
  await assert.rejects(host.click({...target,selector:'#dialog'}),{code:'browser_dialog_open'});
  await waitUntil(async()=>Boolean(await inspect()));
  const first=await inspect();await respond(first,true);
  await waitUntil(async()=>(await inspect())?.message==='second');
  const second=await inspect();assert.notEqual(first.dialogID,second.dialogID);
  await assert.rejects(respond(first,true),e=>e.code==='browser_dialog_expired');
  // A real modal suspends the in-flight focus reset. A human/model response
  // can exceed the ordinary 8s CDP deadline without releasing this page early.
  let inputSettled=false;
  const inputCompletion=host.getSlot(target).inputQueue.then(()=>{inputSettled=true;});
  await new Promise(resolve=>setTimeout(resolve,9000));
  assert.equal(inputSettled,false,'focus cleanup must wait for the next modal response');
  await respond(second,false);
  await waitUntil(async()=>await contents.executeJavaScript('window.sequenceResult') === false);
  await inputCompletion;
  // A cancelled response must leave the dialog and site state untouched.
  const pending = contents.executeJavaScript('confirm("cancel request")');
  await waitUntil(async()=>Boolean(await inspect()));
  const dialog=await inspect(), controller=new AbortController();controller.abort();
  await assert.rejects(runBrowserOperation(controller.signal,()=>respond(dialog,true)),e=>e.code==='browser_operation_cancelled');
  assert.equal((await inspect()).dialogID,dialog.dialogID);
  await respond(dialog,false);assert.equal(await pending,false);
  console.log('browser dialogs: main-page cases passed');
  // The same prompt remains usable by a person through its isolated native UI.
  const manual = contents.executeJavaScript('prompt("manual input","default")');
  const {BrowserWindow}=require('electron');
  let promptWindow;
  await waitUntil(()=>{promptWindow=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/browser-prompt.html'));return promptWindow && !promptWindow.webContents.isLoading();});
  await promptWindow.webContents.executeJavaScript(`document.querySelector('input').value='manual answer';document.querySelector('form').requestSubmit();void 0`);
  assert.equal(await manual,'manual answer');assert.equal(await inspect(),null);
  // An OOPIF's native prompt is attached to its owning tab, with frame identity.
  const crossURL = pageBaseURL.replace('127.0.0.1','localhost') + '/dialogs';
  await contents.executeJavaScript(`document.body.insertAdjacentHTML('beforeend','<iframe src="${crossURL}"></iframe>'); void 0`);
  await waitUntil(()=>contents.mainFrame.frames.some(f=>f.url===crossURL));
  const child=contents.mainFrame.frames.find(f=>f.url===crossURL);
  assert.notEqual(child.processId,contents.mainFrame.processId);
  await child.executeJavaScript(`window.mode='prompt'; void 0`);
  const frame=(await host.observe(target)).frames.find(f=>f.url===crossURL);
  await assert.rejects(host.click({...target,frameID:frame.frameID,selector:'#dialog'}),e=>e.code==='browser_dialog_open');
  const framedDialog=await inspect(); assert.equal(framedDialog.frameID,frame.frameID);
  assert.equal(framedDialog.url,crossURL);
  await respond(framedDialog,true,'frame value');
  await waitUntil(async()=>await child.executeJavaScript('window.result') === 'frame value');

  console.log('browser dialogs: OOPIF cases passed');
  await contents.executeJavaScript(`window.open('${pageBaseURL}/dialogs','dialog-popup','width=480,height=360'); void 0`,true);
  await waitUntil(()=>host.listWindows(host.getSlot(target)).length===1);
  const popupTarget={...target,windowID:host.listWindows(host.getSlot(target))[0].windowID};
  const popup=host.getSlot(popupTarget);
  await waitUntil(()=>popup.webContents.getURL()===pageBaseURL+'/dialogs' && !popup.webContents.isLoading());
  await popup.webContents.executeJavaScript(`window.mode='prompt'; void 0`);
  await assert.rejects(host.click({...popupTarget,selector:'#dialog'}),e=>e.code==='browser_dialog_open');
  const popupDialog=await inspect(popupTarget);
  assert.equal(popupDialog.type,'prompt'); assert.equal(await inspect(),null);
  await assert.rejects(respond(popupDialog,true,'wrong window'),e=>e.code==='browser_dialog_expired');
  await assert.rejects(host.dialog({...popupTarget,sessionID:'unrelated-session',action:'inspect'}),/not found/);
  await respond(popupDialog,true,'popup value',popupTarget);
  await waitUntil(async()=>await popup.webContents.executeJavaScript('window.result') === 'popup value');
  console.log('browser dialogs: popup responses passed');
  // Closing the window invalidates the pending modal without affecting the tab.
  await popup.webContents.executeJavaScript(`window.onbeforeunload=e=>{e.preventDefault();e.returnValue=''};void 0`);
  const staying=popup.webContents.executeJavaScript('confirm("stay")');
  await waitUntil(async()=>Boolean(await inspect(popupTarget)));
  await assert.rejects(host.closeTab(popupTarget),{code:'browser_close_cancelled'});
  assert.equal(await staying,false);assert.equal(await inspect(popupTarget),null);
  await popup.webContents.executeJavaScript('window.onbeforeunload=null');
  const closing=popup.webContents.executeJavaScript('confirm("closing")').catch(()=>null);
  await waitUntil(async()=>Boolean(await inspect(popupTarget)));
  console.log('browser dialogs: closing pending dialog');
  await host.closeTab(popupTarget);await closing;
  await assert.rejects(host.dialog({...popupTarget,action:'inspect'}),/not found/);
  assert.equal(await inspect(),null);
  console.log('browser dialogs: OOPIF and popup prompts, session/window scope, close cleanup passed');
  console.log('browser dialogs: alert, confirm accept/cancel, prompt value/empty/cancel, blocked input, consecutive/stale IDs and cancellation passed');
};
