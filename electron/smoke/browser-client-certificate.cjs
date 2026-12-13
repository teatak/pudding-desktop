const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),https=require('node:https');
const {X509Certificate}=require('node:crypto');
const {BrowserWindow}=require('electron');
const {showBrowserNetworkAuth}=require('../browser-network-auth-prompt.cjs');
const {clickAuthControl}=require('./browser-auth-input.cjs');

module.exports=async({host,tab,waitUntil})=>{
  assert.ok(process.env.PUDDING_MTLS_FIXTURE,'Launch with scripts/browser-mtls-smoke.cjs');
  const file=name=>fs.readFileSync(path.join(process.env.PUDDING_MTLS_FIXTURE,name));
  const request={sessionID:tab.sessionID,tabID:tab.tabID},contents=host.getSlot(request).webContents,session=contents.session;
  const serverCert=new X509Certificate(file('server.crt'));
  const clients=[0,1].map(index=>new X509Certificate(file(`client${index}.crt`)));
  const oldPrompt=host.networkAuth.prompt,prompts=[],servers=[];
  host.networkAuth.prompt=(contents,data,signal)=>{prompts.push({data,signal});return showBrowserNetworkAuth(contents,data,signal,'zh-CN');};
  session.setCertificateVerifyProc((details,callback)=>callback(details.hostname==='127.0.0.1' && new X509Certificate(details.certificate.data).fingerprint256===serverCert.fingerprint256 ? 0 : -3));
  const dialog=async()=>{
    let window;
    await waitUntil(async()=>{window=BrowserWindow.getAllWindows().find(item=>item.webContents.getURL().endsWith('/browser-network-auth.html'));
      return window && await window.webContents.executeJavaScript('document.querySelectorAll("input[name=certificate]").length===2');});
    return window;
  };
  const serve=async protocol=>{
    const accepted=[],errors=[];
    const server=https.createServer({key:file('server.key'),cert:file('server.crt'),ca:file('ca.crt'),
      requestCert:true,rejectUnauthorized:true,minVersion:protocol,maxVersion:protocol},(req,res)=>{
      if(req.url==='/handshake') accepted.push({authorized:req.socket.authorized,peer:req.socket.getPeerCertificate().fingerprint256,protocol:req.socket.getProtocol()});
      res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><title>mTLS accepted</title><p id="result">authenticated</p>');
    });
    server.on('tlsClientError',error=>errors.push(error.code));servers.push(server);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    return {url:`https://127.0.0.1:${server.address().port}/handshake`,accepted,errors};
  };
  try {
    for(const [protocol,index] of [['TLSv1.2',1],['TLSv1.3',0]]) {
      const target=await serve(protocol);
      const opening=host.loadURL({...request,url:target.url}).catch(error=>assert.equal(error.code,'browser_authentication_required'));
      const window=await dialog();await opening;
      assert.equal(prompts.at(-1).data.kind,'certificate');assert.equal(prompts.at(-1).data.origin,new URL(target.url).origin);
      const choices=prompts.at(-1).data.certificates;
      assert.deepEqual(choices.map(cert=>cert.subject).sort(),clients.map(cert=>cert.subject.replace(/^CN=/,'')).sort());
      assert.equal(target.accepted.length,0,'Server must not accept a request before certificate selection');
      assert.equal(await window.webContents.executeJavaScript('document.querySelector("#accept").disabled'),true);
      const selection=choices.findIndex(cert=>cert.subject===clients[index].subject.replace(/^CN=/,''));assert.ok(selection>=0);
      await clickAuthControl(window,`input[name=certificate][value="${selection}"]`);
      await waitUntil(()=>window.webContents.executeJavaScript('!document.querySelector("#accept").disabled'));
      await clickAuthControl(window,'#accept');
      await waitUntil(()=>window.isDestroyed());
      await waitUntil(()=>target.accepted.length===1);
      await waitUntil(()=>contents.getTitle()==='mTLS accepted');
      assert.deepEqual(target.accepted,[{authorized:true,peer:clients[index].fingerprint256,protocol}]);
      assert.equal(await contents.executeJavaScript('document.querySelector("#result").textContent'),'authenticated');
      assert.equal(window.isDestroyed(),true);
      console.log(`mtls handshake: ${protocol}, selected client ${index===0?'A':'B'}, server verified certificate chain + private-key proof, protected page loaded`);
      await session.closeAllConnections();
    }
    const target=await serve('TLSv1.3');
    const failed=contents.loadURL(target.url).then(()=>null,error=>error);
    const window=await dialog();
    await clickAuthControl(window,'#cancel');
    await waitUntil(()=>window.isDestroyed());
    const error=await failed;
    assert.ok(error,'Cancelling the certificate must fail this required-mTLS connection');
    assert.equal(target.accepted.length,0);await waitUntil(()=>target.errors.length>0);
    assert.equal(prompts.at(-1).signal.aborted,true);
    console.log('mtls cancellation: required-client-certificate handshake rejected; no protected HTTP request reached the server');
  } finally {
    for(const window of BrowserWindow.getAllWindows()) if(window.webContents.getURL().endsWith('/browser-network-auth.html')) window.destroy();
    host.networkAuth.prompt=oldPrompt;session.setCertificateVerifyProc(null);await session.closeAllConnections();
    for(const server of servers) {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  }
};
