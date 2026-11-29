const assert=require('node:assert/strict');
const http=require('node:http'),https=require('node:https'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {X509Certificate}=require('node:crypto');
const {BrowserWindow,ipcMain}=require('electron');
const {showBrowserNetworkAuth}=require('../browser-network-auth-prompt.cjs');
const {nativeText}=require('../native-i18n.cjs');

module.exports=async({host,tab,waitUntil,smokeHome})=>{
  const request={sessionID:tab.sessionID,tabID:tab.tabID},contents=host.getSlot(request).webContents,session=contents.session;
  const authorization='Basic '+Buffer.from('fixture-user:fixture-secret').toString('base64');
  const prompts=[];const oldPrompt=host.networkAuth.prompt;
  host.networkAuth.prompt=(contents,data,signal)=>{prompts.push({contents,data,signal});return showBrowserNetworkAuth(contents,data,signal,'zh-CN');};
  const server=http.createServer((req,res)=>{
    res.setHeader('Content-Type','text/html');
    if(req.url==='/public' || req.url==='/favicon.ico') {res.end('<!doctype html><title>public</title><button id="action">OK</button>');return;}
    if(req.headers.authorization!==authorization) {
      res.writeHead(401,{'WWW-Authenticate':`Basic realm="fixture${req.url}"`});res.end('<title>cancelled</title>');return;
    }
    res.end('<!doctype html><title>authenticated</title><button id="action">OK</button>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  let proxy,tls,step='basic';
  const dialog=async()=>{
    let window;await waitUntil(async()=>{window=BrowserWindow.getAllWindows().find(item=>item.webContents.getURL().endsWith('/browser-network-auth.html'));
      return window && await window.webContents.executeJavaScript('Boolean(document.querySelector("h1").textContent)');});return window;
  };
  const click=async(window,selector)=>{
    // An auth response destroys this renderer. Dispatch native input instead
    // of awaiting executeJavaScript after it closes its own window; subsequent
    // page/prompt assertions verify that the response actually completed.
    const point=await window.webContents.executeJavaScript(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
    window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
  };
  const submit=async(window,password='fixture-secret')=>{
    await window.webContents.executeJavaScript(`document.querySelector('#username').value='fixture-user';document.querySelector('#password').value=${JSON.stringify(password)};void 0`);
    await click(window,'#accept');
    await waitUntil(()=>window.isDestroyed());
  };
  const title=expected=>waitUntil(async()=>contents.getTitle()===expected);
  try {
    const opening=host.loadURL({...request,url:base+'/basic'}).catch(error=>{assert.equal(error.code,'browser_authentication_required');});
    let window=await dialog();await opening;
    assert.equal(prompts.at(-1).data.kind,'http');assert.equal(prompts.at(-1).data.origin,base);
    assert.equal(await window.webContents.executeJavaScript('document.querySelector("#password").type'),'password');
    assert.equal(await window.webContents.executeJavaScript('document.querySelector("#warning").hidden'),false);
    await assert.rejects(host.click({...request,selector:'#action'}),{code:'browser_authentication_required'});
    // A website renderer cannot submit this native dialog's IPC response.
    ipcMain.emit('pudding:browser:auth-response',{sender:contents,senderFrame:contents.mainFrame},{accept:false});
    assert.equal(window.isDestroyed(),false);
    ipcMain.emit('pudding:browser:auth-response',{sender:window.webContents,senderFrame:contents.mainFrame},{accept:false});
    assert.equal(window.isDestroyed(),false);
    fs.writeFileSync('/tmp/pudding-browser-network-auth.png',(await window.webContents.capturePage()).toPNG());
    await submit(window,'incorrect');window=await dialog();
    await waitUntil(()=>prompts.length===2);assert.equal(prompts[1].data.retry,true);
    assert.equal(await window.webContents.executeJavaScript('document.querySelector("#password").value'),'');
    await submit(window);await title('authenticated');
    assert.equal(host.getSlot(request).interactions.read(),null);
    console.log('network auth: real HTTP 401, rejected password retry, native masked input, trusted-frame IPC and automation gate passed');

    step='cancel';await session.clearAuthCache();
    console.log('network auth: cancellation challenge starting');
    const cancelled=contents.loadURL(base+'/cancel');window=await dialog();
    console.log('network auth: cancellation dialog ready');
    await click(window,'#cancel');
    await waitUntil(()=>window.isDestroyed());
    console.log('network auth: cancellation dispatched');
    await cancelled;await title('cancelled');
    console.log('network auth: cancelled response loaded');
    step='navigation';await session.clearAuthCache();
    const stale=contents.loadURL(base+'/stale').catch(error=>assert.equal(error.code,'ERR_ABORTED'));
    window=await dialog();const pending=prompts.at(-1);
    await contents.loadURL(base+'/public');await stale;assert.equal(pending.signal.aborted,true);assert.equal(window.isDestroyed(),true);
    console.log('network auth: cancel returns 401; new document closes pending authentication');

    step='fetch';await session.clearAuthCache();
    await contents.executeJavaScript(`window.fetchResult='';fetch('/fetch').then(response=>response.text()).then(body=>window.fetchResult=body);void 0`);
    window=await dialog();await submit(window);await waitUntil(()=>contents.executeJavaScript('window.fetchResult.includes("authenticated")'));
    step='stop';await session.clearAuthCache();
    // Auth cancellation and navigation stop race inside Chromium: either failure
    // is valid, but the request must never authenticate or retain a prompt.
    const stopped=contents.loadURL(base+'/stop').catch(error=>assert.ok(['ERR_FAILED','ERR_ABORTED'].includes(error.code),error.code));
    window=await dialog();const stoppedPrompt=prompts.at(-1);host.stop(request);await stopped;
    assert.equal(window.isDestroyed(),true);assert.equal(stoppedPrompt.signal.aborted,true);assert.notEqual(contents.getTitle(),'authenticated');
    await contents.loadURL(base+'/public');
    console.log('network auth: post-load fetch authenticates; explicit Stop cancels the pending dialog');

    step='popup';await session.clearAuthCache();
    await contents.executeJavaScript(`window.open(${JSON.stringify(base+'/popup')},'auth-fixture','popup,width=500,height=400');void 0`,true);
    window=await dialog();const popupPrompt=prompts.at(-1);assert.notEqual(popupPrompt.contents,contents);
    await submit(window);await waitUntil(()=>popupPrompt.contents.getTitle()==='authenticated');
    const popup=[...host.popupTargets.values()].find(target=>target.webContents===popupPrompt.contents);
    assert.ok(popup);popup.popupWindow.destroy();
    console.log('network auth: managed popup authenticates its own webContents');

    step='proxy';let proxyAuthorized=false;
    proxy=http.createServer((req,res)=>{
      if(req.headers['proxy-authorization']!==authorization) {res.writeHead(407,{'Proxy-Authenticate':'Basic realm="fixture proxy"'});res.end();return;}
      proxyAuthorized=true;res.setHeader('Content-Type','text/html');res.end('<title>proxy authenticated</title>');
    });
    await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
    await session.setProxy({proxyRules:`http=127.0.0.1:${proxy.address().port}`,proxyBypassRules:'<-loopback>'});await session.closeAllConnections();
    const proxied=contents.loadURL('http://fixture-target.invalid/proxy');window=await dialog();
    const proxyData=prompts.at(-1).data;assert.equal(proxyData.kind,'proxy');assert.equal(proxyData.host,'127.0.0.1');assert.equal(proxyData.port,proxy.address().port);
    assert.equal(await window.webContents.executeJavaScript('document.querySelector("#notice").textContent'),nativeText('zh-CN','browserAuth.proxyNotice'));
    await submit(window);await proxied;assert.equal(proxyAuthorized,true);await title('proxy authenticated');
    await session.setProxy({mode:'direct'});await session.closeAllConnections();await session.clearAuthCache();
    console.log('network auth: real proxy 407 and Proxy-Authorization handshake passed');

    step='certificate-picker';await contents.loadURL(base+'/public');
    // Exercise actual production dialog/preload/IPC with native event candidates.
    // No keychain mutation or real user's identity is used by this fixture.
    const certs=[0,1].map(index=>({subjectName:`Fixture ${index}`,issuerName:'Fixture CA',serialNumber:String(index+1),validStart:Date.now()/1000-1000,validExpiry:Date.now()/1000+86400,data:'not passed to dialog'}));
    const selected=[];let prevented=false;
    contents.emit('select-client-certificate',{preventDefault:()=>{prevented=true;}},'mtls.fixture:443',certs,cert=>selected.push(cert));
    window=await dialog();assert.equal(prevented,true);assert.equal(await window.webContents.executeJavaScript('document.querySelector("#accept").disabled'),true);
    fs.writeFileSync('/tmp/pudding-browser-client-certificate.png',(await window.webContents.capturePage()).toPNG());
    ipcMain.emit('pudding:browser:auth-response',{sender:window.webContents,senderFrame:window.webContents.mainFrame},{accept:true,index:99});assert.equal(window.isDestroyed(),false);
    await click(window,'input[name=certificate][value="1"]');
    await click(window,'#accept');
    await waitUntil(()=>selected.length===1);assert.equal(selected[0],certs[1]);
    contents.emit('select-client-certificate',{preventDefault(){}},'mtls.fixture:443',certs,cert=>selected.push(cert));
    window=await dialog();window.close();await waitUntil(()=>selected.length===2);assert.equal(selected[1],undefined);
    contents.emit('select-client-certificate',{preventDefault(){}},'mtls.fixture:443',[],cert=>selected.push(cert));
    window=await dialog();assert.equal(await window.webContents.executeJavaScript('document.querySelector("#empty").hidden'),false);
    assert.equal(await window.webContents.executeJavaScript('document.querySelector("#accept").disabled'),true);window.close();await waitUntil(()=>selected.length===3);
    console.log('network auth: native certificate selection, no auto-selection, invalid index, window close and empty-list handling passed');

    step='mutual-tls-empty';
    const key=path.join(smokeHome,'auth.key'),cert=path.join(smokeHome,'auth.crt'),config=path.join(smokeHome,'auth.cnf');
    fs.writeFileSync(config,'[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=extensions\n[dn]\nCN=Pudding Auth Fixture\n[extensions]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\n');
    execFileSync('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','2','-config',config,'-keyout',key,'-out',cert],{stdio:'ignore'});
    const pem=fs.readFileSync(cert),fingerprint=new X509Certificate(pem).fingerprint256;
    let receivedCertificate=false;
    tls=https.createServer({key:fs.readFileSync(key),cert:pem,ca:pem,requestCert:true,rejectUnauthorized:false},(req,res)=>{
      receivedCertificate=Boolean(req.socket.getPeerCertificate().raw);res.end('<title>no client identity</title>');
    });
    await new Promise(resolve=>tls.listen(0,'127.0.0.1',resolve));
    session.setCertificateVerifyProc((details,callback)=>callback(details.hostname==='127.0.0.1' && new X509Certificate(details.certificate.data).fingerprint256===fingerprint?0:-3));
    // Cancel a real certificate event if Chromium emits one for an empty store.
    host.networkAuth.prompt=async(_contents,data)=>{assert.equal(data.kind,'certificate');assert.equal(data.certificates.length,0);return {accept:false};};
    await contents.loadURL(`https://127.0.0.1:${tls.address().port}`);assert.equal(receivedCertificate,false);await title('no client identity');
    console.log('network auth: real TLS request without a matching identity sends no certificate; use scripts/browser-mtls-smoke.cjs for successful private-key handshakes');
  } catch(error) {error.message=`${step}: ${error.message}`;throw error;}
  finally {
    host.networkAuth.prompt=oldPrompt;session.setCertificateVerifyProc(null);await session.setProxy({mode:'direct'});await session.closeAllConnections();
    for(const window of BrowserWindow.getAllWindows()) if(window.webContents.getURL().endsWith('/browser-network-auth.html')) window.destroy();
    for(const item of [server,proxy,tls]) if(item) {item.closeAllConnections();await new Promise(resolve=>item.close(resolve));}
  }
};
