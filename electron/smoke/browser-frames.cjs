const assert = require('node:assert/strict');
const { runBrowserOperation } = require('../browser-operation.cjs');

module.exports = async ({host, tab, pageBaseURL, waitUntil, window}) => {
  const target = {sessionID:tab.sessionID, tabID:tab.tabID};
  const contents = host.getSlot(target).webContents;
  // A committed frame URL precedes DOM parsing. Wait for its actual document
  // before installing the fixture, including newly created OOPIFs.
  const ready=frame=>waitUntil(()=>frame.executeJavaScript('document.readyState !== "loading" && Boolean(document.body)'));
  const crossURL = pageBaseURL.replace('127.0.0.1', 'localhost') + '/one';
  await contents.executeJavaScript(`document.body.innerHTML = '<h1>Parent</h1><div id="frame-host"><iframe id="cross" slot="frame" style="margin:70px;border:8px solid; width:450px;height:350px;transform:scale(.8);transform-origin:top left" src="${crossURL}"></iframe></div>';
    document.querySelector('#frame-host').attachShadow({mode:'open'}).innerHTML='<form id="frame-wrapper"><input type="hidden" name="parentElement"><slot name="frame"></slot></form>'; void 0;`);
  await waitUntil(() => contents.mainFrame.frames.some(f => f.url === crossURL));
  let child = contents.mainFrame.frames.find(f => f.url === crossURL);
  await ready(child);
  assert.notEqual(child.processId, contents.mainFrame.processId, 'fixture must use a real out-of-process iframe');
  // CDP auto-attach is configured separately on the page and on each OOPIF.
  const workerReply = frame => frame.executeJavaScript(`new Promise(resolve => {
    const url = URL.createObjectURL(new Blob(['postMessage("ready")'], {type:'text/javascript'}));
    const worker = new Worker(url);
    const finish = result => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(result);
    };
    const timer = setTimeout(() => finish('timeout'), 5000);
    worker.onmessage = event => finish(event.data);
    worker.onerror = event => finish(event.message);
  })`);
  assert.deepEqual(await Promise.all([contents.mainFrame, child].map(workerReply)), ['ready', 'ready'],
    'dedicated workers must start in both the main document and cross-site iframe');
  await child.executeJavaScript(`document.body.innerHTML = '<button id="go">Frame button</button><input id="name"><select id="choice"><option value="a">A</option><option value="b">B</option></select><p id="result"></p><div style="height:1500px"></div>';
    window.clicks=0; document.querySelector('#go').onclick=e=>{window.clicks++;document.querySelector('#result').textContent=e.isTrusted?'trusted':'untrusted'};
    document.querySelector('#name').onkeydown=e=>{if(e.key==='Enter') document.querySelector('#result').textContent='entered'}; void 0;`);
  const observed = await host.observe(target);
  const frameID = observed.frames.find(f => f.url === crossURL).frameID;
  const framed = {...target, frameID};
  const details = await host.observe(framed);
  assert.equal(details.coordinateSpace, 'frame_viewport_css_pixels');
  assert.doesNotMatch(observed.text, /Frame button/);
  assert.ok(details.text.includes('Frame button'));
  const framePage = await host.observe({...framed, textMode:'viewport', textOffset:6, maxTextChars:6});
  assert.equal(framePage.text, 'button');
  assert.equal(framePage.frameID, frameID);
  const button = details.elements.find(el => el.text === 'Frame button');
  assert.ok(button.ref);
  const match = await host.observe({...framed, include:'controls', query:'frame button'});
  assert.deepEqual(match.elements.map(el => el.ref), [button.ref]);
  await child.executeJavaScript(`document.querySelector('#go').onmouseenter=e=>{document.querySelector('#result').textContent=e.isTrusted?'hovered':'synthetic'}; void 0;`);
  await window.webContents.executeJavaScript('document.querySelector("#host-composer").focus(); void 0');
  const parentY = await contents.executeJavaScript("document.body.style.minHeight='200vh'; scrollTo(0, 70); scrollY");
  assert.ok(parentY > 0);
  await host.hover({...framed, selector:button.ref});
  await host.wait({...framed, condition:'text', selector:'#result', text:'hovered'});
  assert.equal(await child.executeJavaScript('window.clicks'), 0, 'hover never clicks');
  assert.equal(await window.webContents.executeJavaScript('document.activeElement.id'), 'host-composer');
  await host.click({...framed, selector:button.ref});
  assert.equal((await host.wait({...framed, condition:'text', selector:'#result', text:'trusted'})).result.matched, true);
  assert.equal(await contents.executeJavaScript('scrollY'), parentY, 'a reachable frame button must not recenter its owner');
  await host.type({...framed, selector:'#name', text:'cross origin', clear:true});
  await host.pressKey({...framed, selector:'#name', key:'Enter'});
  await host.wait({...framed, condition:'text', text:'entered'});
  await host.pressKey({...framed, selector:'#name', sequence:[{key:'End'},{key:'Backspace',repeat:6},{text:'frame'}]});
  assert.equal(await child.executeJavaScript('document.querySelector("#name").value'), 'cross frame');
  await host.select({...framed, selector:'#choice', value:'b'});
  assert.equal(await child.executeJavaScript('document.querySelector("#choice").value'), 'b');
  assert.equal(await contents.executeJavaScript('scrollY'), parentY, 'visible frame inputs must not recenter their owner');
  // Only the lower button is exposed in the parent. Both points are in the child viewport.
  await child.executeJavaScript(`window.presses=0; document.onpointerdown=()=>presses++;
    document.querySelector('#go').style.transform='translateY(180px)';void 0`);
  const clippedY = await contents.executeJavaScript("scrollBy(0,document.querySelector('#cross').getBoundingClientRect().top+80);scrollY");
  const drag = { ...framed, source:{selector:'#go'}, target:{selector:'#name'} };
  await assert.rejects(host.drag(drag), {message:/browser frame is obscured/});
  await assert.rejects(host.drag({...drag, source:drag.target, target:drag.source}), {message:/browser frame is obscured/});
  assert.equal(await contents.executeJavaScript('scrollY'), clippedY);
  assert.equal(await child.executeJavaScript('presses'), 0, 'a clipped drag must not press the mouse');
  await child.executeJavaScript("document.onpointerdown=null; document.querySelector('#go').style.removeProperty('transform')");
  assert.ok(await contents.executeJavaScript("scrollTo(0, innerHeight); document.querySelector('#cross').getBoundingClientRect().bottom < 0"));
  await host.type({...framed, selector:'#name', text:'revealed', clear:true});
  await waitUntil(() => contents.executeJavaScript("document.querySelector('#cross').getBoundingClientRect().bottom > 0"));
  assert.equal(await child.executeJavaScript('document.querySelector("#name").value'), 'revealed');
  await contents.executeJavaScript("scrollTo(0, 0); document.body.style.removeProperty('min-height')");
  await host.scroll({...framed, deltaY:450});
  assert.ok(await child.executeJavaScript('scrollY > 0'));

  // Parent overlays must be checked as well as the iframe's own hit target.
  await contents.executeJavaScript(`document.body.insertAdjacentHTML('beforeend','<div id="cover" style="position:fixed;inset:0;z-index:100;background:white"></div>')`);
  await assert.rejects(host.click({...framed, selector:button.ref}), /obscured/);
  await assert.rejects(host.hover({...framed, selector:button.ref}), /obscured/);
  assert.equal(await child.executeJavaScript('window.clicks'), 1);
  await contents.executeJavaScript('document.querySelector("#cover").remove()');
  for (const style of ['rotate:15deg', 'scale:-1 1', 'perspective:300px']) {
    await contents.executeJavaScript(`document.querySelector('#cross').style.cssText += ${JSON.stringify(';' + style)}`);
    await assert.rejects(host.click({...framed, selector:button.ref}), /not supported/);
    await contents.executeJavaScript(`document.querySelector('#cross').style.removeProperty(${JSON.stringify(style.split(':')[0])})`);
  }
  await contents.executeJavaScript('document.querySelector("#frame-host").shadowRoot.querySelector("#frame-wrapper").style.rotate="0.1deg";void 0');
  await assert.rejects(host.click({...framed, selector:button.ref}), /not supported/);
  await contents.executeJavaScript('document.querySelector("#frame-host").shadowRoot.querySelector("#frame-wrapper").style.removeProperty("rotate");void 0');
  assert.equal(await child.executeJavaScript('window.clicks'), 1, 'unsupported transforms must never dispatch a click');
  await assert.rejects(host.click({...target, selector:button.ref}), /reference expired/);

  await require('./browser-complex-interactions.cjs')({host,target:framed,contents:child,waitUntil});

  // Nested frame crosses back to the parent's origin; coordinates still walk
  // both native frame owners (including borders and CSS scale).
  await child.executeJavaScript(`document.body.innerHTML='<iframe src="${pageBaseURL}/one" style="border:5px solid;width:300px;height:180px"></iframe>'`);
  await waitUntil(() => child.frames.length && child.frames[0].url === pageBaseURL+'/one');
  const nested = child.frames[0];
  await ready(nested);
  await nested.executeJavaScript(`document.body.innerHTML='<button id="nested">Nested</button><p id="done"></p>'; document.querySelector('#nested').onclick=e=>document.querySelector('#done').textContent=e.isTrusted?'yes':'no'; void 0;`);
  const nestedID = (await host.observe(target)).frames.find(f=>f.parentFrameID===frameID).frameID;
  await host.click({...target, frameID:nestedID, selector:'#nested'});
  await host.wait({...target, frameID:nestedID, condition:'text', text:'yes'});

  // Same frame URL cannot revive a removed frame or an old document's refs.
  const navigationURL = pageBaseURL + '/two';
  const waitedURL = host.wait({...framed, condition:'url', url:navigationURL, timeoutMs:3000});
  const waitedText = host.wait({...framed, condition:'text', selector:'main', text:'Page two', timeoutMs:3000});
  await contents.executeJavaScript(`setTimeout(()=>document.querySelector('#cross').src='${navigationURL}',100); void 0;`);
  const navigationResults = await Promise.all([waitedURL, waitedText]);
  const navigated = (await host.observe(target)).frames.find(frame=>frame.url===navigationURL);
  assert.notEqual(navigated.frameID, frameID, 'fixture must swap iframe renderer');
  assert.ok(navigationResults.every(result=>result.result.frameID===navigated.frameID));
  assert.equal((await host.wait({...framed, condition:'url', url:navigationURL})).result.matched, true, 'a wait also follows navigation completed before it started');
  await assert.rejects(host.click({...framed, selector:button.ref}), /expired|changed/);
  await contents.executeJavaScript('document.querySelector("#cross").remove()');
  await assert.rejects(host.observe(framed), /expired/);
  await assert.rejects(host.wait({...framed, condition:'visible', selector:'main'}), /expired/);

  // Native named popup keeps opener semantics and is not duplicated as a tab.
  const tabCount = host.listTabs(target).tabs.length;
  await contents.executeJavaScript(`window.messages=[]; window.addEventListener('message', e=>window.messages.push(e.data)); window.popupRef=window.open('${pageBaseURL}/one','automation-popup','width=480,height=420'); void 0;`, true);
  await waitUntil(()=>host.listWindows(host.getSlot(target)).length===1);
  const windowID = host.listWindows(host.getSlot(target))[0].windowID;
  const foundWindow = await host.wait({...target, condition:'newWindow', knownIDs:[], timeoutMs:1000});
  assert.equal(foundWindow.result.targets[0].windowID, windowID, 'find popup created before wait was called');
  await assert.rejects(host.wait({...target, condition:'newWindow', knownIDs:[windowID], timeoutMs:30}), {code:'browser_wait_timeout'});
  const popupTarget = {...target, windowID};
  const popup = host.getSlot(popupTarget);
  await waitUntil(()=>popup.webContents.getURL()===pageBaseURL+'/one' && !popup.webContents.isLoading());
  await popup.webContents.executeJavaScript(`document.body.innerHTML='<input id="value"><button id="send">Send</button><p id="done"></p>'; document.querySelector('#send').onclick=e=>{opener.postMessage(document.querySelector('#value').value, '*');document.querySelector('#done').textContent=e.isTrusted?'sent':'untrusted'}; void 0;`);
  assert.equal((await host.observe(target)).windows[0].windowID, windowID);
  const popupObserved = await host.observe(popupTarget);
  assert.equal(popupObserved.windowID, windowID);
  assert.equal(host.listTabs(target).tabs.length, tabCount);
  // A live debugger disconnect must invalidate the old controls, not close the popup.
  const oldSend = popupObserved.elements.find(el=>el.selector==='#send').ref;
  const interrupted = assert.rejects(host.wait({...popupTarget, condition:'visible', selector:'#never-created'}),
    {code:'browser_debugger_detached'});
  popup.webContents.debugger.detach();
  await interrupted;
  const reconnected = await host.observe(popupTarget);
  assert.notEqual(reconnected.elements.find(el=>el.selector==='#send').ref, oldSend);
  await assert.rejects(host.click({...popupTarget, selector:oldSend}), /target reference expired/);
  assert.deepEqual(await contents.executeJavaScript('window.messages'), []);
  window.show();
  window.focus();
  await host.type({...popupTarget, selector:'#value', text:'popup message'});
  assert.equal(window.isFocused(), true, 'popup automation leaves the original native window focused');
  await host.pressKey({...popupTarget, selector:'#value', key:'Tab'});
  await host.pressKey({...popupTarget, key:'Enter'});
  await host.wait({...popupTarget, condition:'text', text:'sent'});
  await waitUntil(async () => (await contents.executeJavaScript('window.messages.length')) === 1);
  assert.deepEqual(await contents.executeJavaScript('window.messages'), ['popup message']);
  const capture = await host.screenshot(popupTarget);
  popup.popupWindow.minimize();
  await waitUntil(() => popup.popupWindow.isMinimized());
  const backgroundCapture = await host.screenshot(popupTarget);
  assert.ok(backgroundCapture.size > 0);
  assert.equal(popup.popupWindow.isMinimized(), true, 'screenshot must not restore a minimized popup');
  await host.type({...popupTarget, selector:'#value', text:'background', clear:true});
  assert.equal(await popup.webContents.executeJavaScript('document.querySelector("#value").value'), 'background');
  assert.equal(popup.popupWindow.isMinimized(), true, 'editing must not restore a minimized popup');
  popup.popupWindow.restore();
  assert.equal(capture.windowID, windowID);
  assert.ok(capture.width>0 && capture.dataBase64.length>100);
  await assert.rejects(host.observe({...popupTarget, sessionID:'unrelated-session'}), /popup not found/);
  await popup.webContents.executeJavaScript(`document.body.insertAdjacentHTML('beforeend','<iframe src="${crossURL}"></iframe>')`);
  await waitUntil(()=>popup.webContents.mainFrame.frames.some(frame=>frame.url===crossURL));
  const popupFrame = popup.webContents.mainFrame.frames.find(frame=>frame.url===crossURL);
  await ready(popupFrame);
  await popupFrame.executeJavaScript(`document.body.innerHTML='<button id="inside">Inside popup</button><p id="done"></p>'; document.querySelector('#inside').onclick=e=>document.querySelector('#done').textContent=e.isTrusted?'clicked':'untrusted'; void 0;`);
  const popupFrameID = (await host.observe(popupTarget)).frames.find(frame=>!frame.main).frameID;
  await popupFrame.executeJavaScript(`document.querySelector('#inside').onmouseenter=e=>document.querySelector('#done').textContent=e.isTrusted?'hovered':'synthetic'; void 0;`);
  await host.hover({...popupTarget, frameID:popupFrameID, selector:'#inside'});
  await host.wait({...popupTarget, frameID:popupFrameID, condition:'text', text:'hovered'});
  await host.click({...popupTarget, frameID:popupFrameID, selector:'#inside'});
  await host.wait({...popupTarget, frameID:popupFrameID, condition:'text', text:'clicked'});

  // Cancellation while queued must not produce another popup action.
  let release;
  host.inputQueue = new Promise(resolve=>{release=resolve});
  const controller = new AbortController();
  const pending = runBrowserOperation(controller.signal, ()=>host.click({...popupTarget, selector:'#send'}));
  controller.abort(); release();
  await assert.rejects(pending, {code:'browser_operation_cancelled'});
  assert.deepEqual(await contents.executeJavaScript('window.messages'), ['popup message']);
  // Install the independent complex-interaction DOM only after the popup's
  // original frame/message/cancellation assertions have finished.
  await require('./browser-complex-interactions.cjs')({host,target:popupTarget,contents:popup.webContents,waitUntil});
  await popup.webContents.executeJavaScript(`window.onbeforeunload=e=>{e.preventDefault();e.returnValue=''}; void 0;`);
  await assert.rejects(host.closeTab(popupTarget), {code:'browser_close_cancelled'});
  assert.equal(host.getSlot(popupTarget).webContents.isDestroyed(), false);
  assert.equal((await host.observe(popupTarget)).windowID, windowID, 'cancelled close keeps the popup operable');
  await popup.webContents.executeJavaScript('window.onbeforeunload=null');
  await host.closeTab(popupTarget);
  assert.equal((await host.observe(target)).windows.length, 0);
  assert.equal(await contents.executeJavaScript('window.popupRef.closed'), true);
  await assert.rejects(host.observe(popupTarget), /popup not found/);

  const knownTabs = host.listTabs(target).tabs.map(tab=>tab.tabID);
  const pendingTab = host.wait({...target, condition:'newTab', knownIDs:knownTabs, url:pageBaseURL+'/two', timeoutMs:5000});
  await contents.executeJavaScript(`setTimeout(()=>window.open('${pageBaseURL}/two','_blank'),100); void 0;`, true);
  const tabResult = await pendingTab;
  assert.equal(tabResult.result.targets.length, 1);
  const openedTab = tabResult.result.targets[0];
  assert.equal((await host.observe({sessionID:target.sessionID,tabID:openedTab.tabID})).url, pageBaseURL+'/two');
  await host.closeTab({sessionID:target.sessionID,tabID:openedTab.tabID});
  await contents.executeJavaScript(`window.open('about:blank','detached','noopener,width=300,height=300'); void 0;`, true);
  await waitUntil(()=>host.listWindows(host.getSlot(target)).length===1);
  const detachedID = host.listWindows(host.getSlot(target))[0].windowID;
  const detachedWindow = host.getSlot({...target,windowID:detachedID}).popupWindow;
  await host.closeSession(target);
  assert.equal(detachedWindow.isDestroyed(), true, 'session cleanup also releases noopener windows');
  console.log('Cross-origin OOPIF, cross-navigation waits, frame/popup hover, new-target waits, popup lifecycle, isolation and cancellation passed');
};
