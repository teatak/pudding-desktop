const assert=require('node:assert/strict');
const http=require('node:http');
const path=require('node:path');
const fs=require('node:fs');
const {app,BrowserWindow}=require('electron');
const {showBrowserPermission}=require('../browser-permission-prompt.cjs');
const {nativeText}=require('../native-i18n.cjs');
const mediaReady=async predicate=>{const deadline=Date.now()+5000;while(Date.now()<deadline){if(await predicate()) return;await new Promise(resolve=>setTimeout(resolve,50));}throw new Error('media result timed out');};

async function checkDockBadge(target,{worker=false}={}) {
  if (process.platform!=='darwin') return;
  const previous=app.getBadgeCount();
  try {
    app.setBadgeCount(7);
    assert.equal(app.getBadgeCount(),7,'host can set its own Dock badge');
    await target.executeJavaScript('navigator.setAppBadge(4)');
    assert.equal(app.getBadgeCount(),7,'page cannot replace the host badge');
    await target.executeJavaScript('navigator.clearAppBadge()');
    assert.equal(app.getBadgeCount(),7,'page cannot clear the host badge');
    if (worker) {
      await target.executeJavaScript(`(async()=>{
        const registration=await navigator.serviceWorker.register('/badge.js');
        await navigator.serviceWorker.ready;
        await registration.unregister();
      })()`);
      assert.equal(app.getBadgeCount(),7,'service worker cannot replace the host badge');
    }
  } finally {app.setBadgeCount(previous);}
}

module.exports=async({host,tab,waitUntil,smokeHome})=>{
  const server=http.createServer((req,res)=>{
    if (req.url==='/badge.js') {
      res.setHeader('Content-Type','application/javascript');
      res.end("self.addEventListener('install',event=>event.waitUntil(navigator.setAppBadge(4)))");
      return;
    }
    res.setHeader('Content-Type','text/html');
    res.end(`<!doctype html><button id="capture">Capture</button><div id="result"></div><script>
      window.count=0;window.result='';
      window.capture=()=>{count++;navigator.mediaDevices.getUserMedia({audio:true,video:true}).then(stream=>{
        window.stream=stream;result='capturing';
      },error=>{result=error.name;window.resultError=error.message;});};
      document.querySelector('#capture').onclick=capture;
    </script>`);
  });
  await new Promise(resolve=>server.listen(0,'0.0.0.0',resolve));
  const base=`http://127.0.0.1:${server.address().port}`,cross=base.replace('127.0.0.1','localhost');
  const request={sessionID:tab.sessionID,tabID:tab.tabID};
  const prompts=[];
  host.permissions.prompt=(_contents,data,signal)=>new Promise(resolve=>{
    prompts.push({data,signal,resolve});signal.addEventListener('abort',()=>resolve(false),{once:true});
  });
  let step='load';
  try {
    await host.loadURL({...request,url:base});
    const contents=host.getSlot(request).webContents;
    step='dock-badge';
    await checkDockBadge(contents,{worker:true});
    const result=async expected=>mediaReady(async()=>await contents.executeJavaScript('window.result')===expected).catch(async error=>{console.error('media diagnostics',await contents.executeJavaScript('({result:window.result,error:window.resultError})'),host.permissions.list());throw error;});
    step='initial-denial';
    const clicked=host.click({...request,selector:'#capture'}).catch(error=>{assert.equal(error.code,'browser_permission_required')});
    await waitUntil(()=>prompts.length===1);
    assert.deepEqual(prompts[0].data.permissions.slice().sort(),['camera','microphone']);
    await assert.rejects(host.click({...request,selector:'#capture'}),{code:'browser_permission_required'});
    prompts[0].resolve(false);await clicked;await result('NotAllowedError');
    step='repeated-denial';
    await contents.executeJavaScript('window.result="";capture();void 0');await result('NotAllowedError');
    assert.equal(prompts.length,1,'denial must not create a prompt loop');
    step='reload-after-denial';
    await host.reload(request);
    step='allow-media';
    await contents.executeJavaScript('capture();void 0');await waitUntil(()=>prompts.length===2);
    prompts[1].resolve(true);await result('capturing');
    assert.deepEqual(await contents.executeJavaScript('[stream.getAudioTracks().length,stream.getVideoTracks().length]'),[1,1]);
    const decisions=host.permissions.list();assert.equal(decisions.length,2);
    await contents.executeJavaScript('window.onbeforeunload=()=>true;void 0',true);
    step='revoke-with-beforeunload';
    await host.permissions.revoke(decisions[0].id);
    assert.deepEqual(host.permissions.list(),[]);assert.equal(await contents.executeJavaScript('typeof window.stream'),'undefined');

    step='cross-origin';
    await contents.executeJavaScript(`document.body.insertAdjacentHTML('beforeend','<iframe id="frame" allow="camera; microphone" src="${cross}/frame"></iframe>')`);
    let frame;
    await waitUntil(()=>{frame=contents.mainFrame.frames.find(frame=>frame.url===cross+'/frame');return frame && !frame.detached;});
    assert.notEqual(frame.processId,contents.mainFrame.processId);
    await waitUntil(async()=>await frame.executeJavaScript('typeof capture')==='function');
    await checkDockBadge(frame);
    await frame.executeJavaScript('capture();void 0',true);await waitUntil(()=>prompts.length===3);
    assert.equal(prompts[2].data.origin,cross);assert.equal(prompts[2].data.topOrigin,base);
    prompts[2].resolve(true);await mediaReady(async()=>await frame.executeJavaScript('window.result')==='capturing');
    assert.equal(host.permissions.list().filter(record=>record.origin===cross).length,2);
    await contents.executeJavaScript('document.querySelector("#frame").remove()');
    await waitUntil(()=>host.permissions.list().length===0);
    await contents.executeJavaScript(`document.body.insertAdjacentHTML('beforeend','<iframe id="frame" allow="camera; microphone" src="${cross}/pending"></iframe>')`);
    await waitUntil(()=>{frame=contents.mainFrame.frames.find(frame=>frame.url===cross+'/pending');return frame && !frame.detached;});
    await waitUntil(async()=>await frame.executeJavaScript('typeof capture')==='function');
    await frame.executeJavaScript('capture();void 0',true);await waitUntil(()=>prompts.length===4);
    await contents.executeJavaScript('document.querySelector("#frame").remove()');
    await waitUntil(()=>prompts[3].signal.aborted);prompts[3].resolve(true);assert.deepEqual(host.permissions.list(),[]);

    await contents.executeJavaScript(`window.open(${JSON.stringify(base+'/popup')},'permissions-popup','width=440,height=320');void 0`,true);
    await waitUntil(()=>host.listWindows(host.getSlot(request)).length===1);
    const windowID=host.listWindows(host.getSlot(request))[0].windowID,popup={...request,windowID};
    const popupContents=host.getSlot(popup).webContents;
    await waitUntil(()=>!popupContents.isLoading());
    await checkDockBadge(popupContents);
    await popupContents.executeJavaScript('capture();void 0',true);await waitUntil(()=>prompts.length===5);
    await host.closeTab(popup);await waitUntil(()=>prompts[4].signal.aborted);
    prompts[4].resolve(true);assert.deepEqual(host.permissions.list(),[]);

    await host.getSlot(request).sendCDP('Emulation.setGeolocationOverride',{latitude:1,longitude:2,accuracy:10});
    await contents.executeJavaScript(`window.locationResult=null;navigator.geolocation.getCurrentPosition(p=>locationResult=[p.coords.latitude,p.coords.longitude],e=>locationResult=e.code);void 0`);
    await waitUntil(()=>prompts.length===6);assert.deepEqual(prompts[5].data.permissions,['location']);
    prompts[5].resolve(true);
    await waitUntil(async()=>await contents.executeJavaScript('locationResult!==null'));
    assert.deepEqual(await contents.executeJavaScript('locationResult'),[1,2]);
    await host.permissions.revoke(host.permissions.list()[0].id);

    // Exercise the real isolated permission chooser, including safe default and
    // localized copy. The only media source in this process is Chromium's fake device.
    host.permissions.prompt=(contents,data,signal)=>showBrowserPermission(contents,data,signal,'zh-CN');
    await contents.executeJavaScript('capture();void 0',true);
    let chooser;
    await waitUntil(()=>{chooser=BrowserWindow.getAllWindows().find(window=>window.webContents.getURL().endsWith('/browser-prompt.html'));return chooser?.isVisible();});
    const ui=await chooser.webContents.executeJavaScript('({text:document.body.innerText,hidden:document.querySelector("input").hidden,focused:document.activeElement.id})');
    assert.ok(ui.text.includes(nativeText('zh-CN','browserPermissionAllow')));assert.ok(ui.text.includes(base));
    assert.equal(ui.hidden,true);assert.equal(ui.focused,'cancel');
    fs.writeFileSync('/tmp/pudding-browser-permission-prompt.png',(await chooser.webContents.capturePage()).toPNG());
    console.log('permission prompt screenshot:','/tmp/pudding-browser-permission-prompt.png');
    await chooser.webContents.executeJavaScript('document.querySelector("#accept").click()');await result('capturing');
    await host.closeTab(request);assert.deepEqual(host.permissions.list(),[]);
    console.log('website permissions: actual fake media, refusal, per-visit grants, revocation reload, OOPIF origin, detached frame, popup close, mocked geolocation, localized chooser and automation pause passed');
  } catch(error) {console.error('permission smoke step:',step);throw error;} finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
};
