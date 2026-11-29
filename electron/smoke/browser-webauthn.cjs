const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {BrowserWindow}=require('electron');

module.exports=async({host,tab,pageBaseURL,waitUntil})=>{
  const target={sessionID:tab.sessionID,tabID:tab.tabID};
  const url=pageBaseURL.replace('127.0.0.1','localhost')+'/one';
  await host.loadURL({...target,url});
  const slot=host.getSlot(target), contents=slot.webContents;
  await host.ensureDebugger(slot);
  const cdp=(method,params)=>contents.debugger.sendCommand(method,params);
  // Test-only virtual authenticator. Product code never enables this domain.
  await cdp('WebAuthn.enable');
  const {authenticatorId}=await cdp('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,
    hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:false}});
  const setup=`
    document.body.innerHTML='<button id="register">Register</button><button id="login">Log in</button><button id="other">Other</button>';
    window.starts=0;window.otherClicks=0;window.outcome=null;window.credential=null;
    const b64=buffer=>btoa(String.fromCharCode(...new Uint8Array(buffer)));
    document.querySelector('#other').onclick=()=>window.otherClicks++;
    window.begin=async(kind)=>{
      window.starts++;window.outcome=null;window.authAbort=new AbortController();
      const challenge=crypto.getRandomValues(new Uint8Array(32));window.challenge=b64(challenge);
      try {
        const credential=kind==='create'
          ? await navigator.credentials.create({signal:authAbort.signal,publicKey:{challenge,rp:{id:'localhost',name:'Fixture'},
              user:{id:new Uint8Array([1,2,3]),name:'alice@example.test',displayName:'Alice'},
              pubKeyCredParams:[{type:'public-key',alg:-7}],
              authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'},attestation:'none',timeout:60000}})
          : await navigator.credentials.get({signal:authAbort.signal,publicKey:{challenge,rpId:'localhost',userVerification:'required',timeout:60000}});
        const r=credential.response;
        window.credential={id:credential.id,client:b64(r.clientDataJSON),
          publicKey:r.getPublicKey?b64(r.getPublicKey()):null,
          signature:r.signature?b64(r.signature):null,authData:r.authenticatorData?b64(r.authenticatorData):null};
        window.outcome='ok';
      } catch(error) {window.outcome=error.name;}
    };
    document.querySelector('#register').onclick=()=>begin('create');
    document.querySelector('#login').onclick=()=>begin('get');void 0;
  `;
  await contents.executeJavaScript(setup);
  await assert.rejects(host.click({...target,selector:'#register'}),{code:'browser_authentication_required'});
  await assert.rejects(host.click({...target,selector:'#other'}),{code:'browser_authentication_required'});
  assert.equal(await contents.executeJavaScript('window.starts'),1);
  assert.equal(await contents.executeJavaScript('window.otherClicks'),0);
  await cdp('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId,enabled:true});
  await waitUntil(async()=>await contents.executeJavaScript('window.outcome')==='ok');
  await host.inputQueue;
  const registration=await contents.executeJavaScript('window.credential');
  const registrationClient=JSON.parse(Buffer.from(registration.client,'base64'));
  assert.equal(registrationClient.type,'webauthn.create');
  assert.equal(registrationClient.origin,new URL(url).origin);
  assert.equal(registrationClient.challenge,Buffer.from(await contents.executeJavaScript('window.challenge'),'base64').toString('base64url'));
  assert.ok(registration.publicKey);

  // Reload recreates the document/preload while retaining the authenticator.
  await host.reload(target);
  await contents.executeJavaScript(setup);

  await cdp('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId,enabled:false});
  await assert.rejects(host.click({...target,selector:'#login'}),{code:'browser_authentication_required'});
  await cdp('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId,enabled:true});
  // Resident credentials use Electron's actual account-selection event and UI.
  let picker;
  await waitUntil(()=>{picker=BrowserWindow.getAllWindows().find(window=>window.webContents.getURL().endsWith('/browser-webauthn-picker.html'));return picker && !picker.webContents.isLoading();});
  await waitUntil(async()=>await picker.webContents.executeJavaScript('document.querySelectorAll("option").length')===1);
  await picker.webContents.executeJavaScript('document.querySelector("select").selectedIndex=0;document.querySelector("form").requestSubmit();void 0');
  await waitUntil(async()=>await contents.executeJavaScript('window.outcome')==='ok');
  await host.inputQueue;
  const assertion=await contents.executeJavaScript('window.credential');
  assert.equal(assertion.id,registration.id);
  const client=JSON.parse(Buffer.from(assertion.client,'base64'));
  assert.equal(client.type,'webauthn.get');assert.equal(client.origin,new URL(url).origin);
  assert.equal(client.challenge,Buffer.from(await contents.executeJavaScript('window.challenge'),'base64').toString('base64url'));
  const authData=Buffer.from(assertion.authData,'base64');
  assert.deepEqual(authData.subarray(0,32),crypto.createHash('sha256').update('localhost').digest());
  assert.equal(authData[32]&5,5,'user presence and verification flags');
  const signed=Buffer.concat([authData,crypto.createHash('sha256').update(Buffer.from(assertion.client,'base64')).digest()]);
  assert.equal(crypto.verify('sha256',signed,{key:Buffer.from(registration.publicKey,'base64'),format:'der',type:'spki'},Buffer.from(assertion.signature,'base64')),true);

  // Abort a pending request and ensure automation becomes usable without replay.
  await cdp('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId,enabled:false});
  await assert.rejects(host.click({...target,selector:'#login'}),{code:'browser_authentication_required'});
  await contents.executeJavaScript('authAbort.abort();void 0');
  await waitUntil(async()=>await contents.executeJavaScript('window.outcome')==='AbortError');
  await host.inputQueue;
  await host.click({...target,selector:'#other'});
  assert.equal(await contents.executeJavaScript('window.otherClicks'),1);
  assert.equal(await contents.executeJavaScript('window.starts'),2);

  // Cancelling while our native chooser is already open must dismiss that UI.
  await assert.rejects(host.click({...target,selector:'#login'}),{code:'browser_authentication_required'});
  await cdp('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId,enabled:true});
  await waitUntil(()=>{picker=BrowserWindow.getAllWindows().find(window=>window.webContents.getURL().endsWith('/browser-webauthn-picker.html'));return picker && !picker.webContents.isLoading();});
  await contents.executeJavaScript('authAbort.abort();void 0');
  await waitUntil(()=>picker.isDestroyed());
  await waitUntil(async()=>await contents.executeJavaScript('window.outcome')==='AbortError');
  await host.inputQueue;
  await host.click({...target,selector:'#other'});
  assert.equal(await contents.executeJavaScript('window.otherClicks'),2);
  assert.equal(await contents.executeJavaScript('window.starts'),3);
  await cdp('WebAuthn.removeVirtualAuthenticator',{authenticatorId});
  await cdp('WebAuthn.disable');
  // Force an out-of-process localhost child below a 127.0.0.1 parent. Its native
  // credentials and cancellation must gate the whole managed tab, without Node.
  await host.loadURL({...target,url:pageBaseURL+'/one'});
  const childURL=url+'?webauthn-frame=1';
  let childSession;
  const attached=(_event,method,params)=>{
    if(method==='Target.attachedToTarget' && params.targetInfo.type==='iframe') childSession=params.sessionId;
  };
  contents.debugger.on('message',attached);
  await contents.executeJavaScript(`document.body.innerHTML='<button id="parent-other">Other</button><iframe id="auth-frame" style="width:700px;height:300px" allow="publickey-credentials-get *; publickey-credentials-create *"></iframe>';
    window.parentClicks=0;document.querySelector('#parent-other').onclick=()=>window.parentClicks++;
    document.querySelector('iframe').src=${JSON.stringify(childURL)};void 0;`);
  let frame;
  await waitUntil(()=>{frame=contents.mainFrame.frames.find(item=>item.url===childURL);return frame && childSession;});
  await waitUntil(async()=>await frame.executeJavaScript('Boolean(globalThis[Symbol.for("pudding.browser.webauthn.frame")])'));
  assert.notEqual(frame.processId,contents.mainFrame.processId,'fixture must exercise OOPIF');
  assert.deepEqual(await frame.executeJavaScript('({node:typeof process,require:typeof require})'),{node:'undefined',require:'undefined'});
  const childCDP=(method,params)=>contents.debugger.sendCommand(method,params,childSession);
  await childCDP('WebAuthn.enable');
  const childAuth=await childCDP('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,
    hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:false}});
  await frame.executeJavaScript(setup);
  const childTarget={...target,frameID:require('../browser-page-context.cjs').listFrames(contents).find(item=>item.url===childURL).frameID};
  await assert.rejects(host.click({...childTarget,selector:'#register'}),{code:'browser_authentication_required'});
  await assert.rejects(host.click({...target,selector:'#parent-other'}),{code:'browser_authentication_required'});
  await childCDP('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId:childAuth.authenticatorId,enabled:true});
  await waitUntil(async()=>await frame.executeJavaScript('window.outcome')==='ok');
  await host.inputQueue;
  await childCDP('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId:childAuth.authenticatorId,enabled:false});
  await assert.rejects(host.click({...childTarget,selector:'#login'}),{code:'browser_authentication_required'});
  await frame.executeJavaScript('authAbort.abort();void 0');
  await waitUntil(()=>!host.webAuthn.bind(contents).read());
  await host.inputQueue;
  await host.click({...target,selector:'#parent-other'});
  assert.equal(await contents.executeJavaScript('window.parentClicks'),1);
  // The account chooser is associated with this child request, so abort closes it.
  await assert.rejects(host.click({...childTarget,selector:'#login'}),{code:'browser_authentication_required'});
  await childCDP('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId:childAuth.authenticatorId,enabled:true});
  await waitUntil(()=>{picker=BrowserWindow.getAllWindows().find(window=>window.webContents.getURL().endsWith('/browser-webauthn-picker.html'));return picker && !picker.webContents.isLoading();});
  await frame.executeJavaScript('authAbort.abort();void 0');
  await waitUntil(()=>picker.isDestroyed() && !host.webAuthn.bind(contents).read());
  await host.inputQueue;
  await childCDP('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId:childAuth.authenticatorId,enabled:false});
  await assert.rejects(host.click({...childTarget,selector:'#login'}),{code:'browser_authentication_required'});
  const navigatedURL=childURL+'&navigated=1';
  await contents.executeJavaScript(`document.querySelector('iframe').src=${JSON.stringify(navigatedURL)};void 0;`);
  await waitUntil(()=>!host.webAuthn.bind(contents).read());
  await host.inputQueue;
  await waitUntil(()=>{frame=contents.mainFrame.frames.find(item=>item.url===navigatedURL);return Boolean(frame);});
  await waitUntil(async()=>await frame.executeJavaScript('Boolean(globalThis[Symbol.for("pudding.browser.webauthn.frame")])'));
  await frame.executeJavaScript(setup);
  childTarget.frameID=require('../browser-page-context.cjs').listFrames(contents).find(item=>item.url===navigatedURL).frameID;
  await assert.rejects(host.click({...childTarget,selector:'#login'}),{code:'browser_authentication_required'});
  await contents.executeJavaScript('document.querySelector("iframe").remove();void 0');
  await waitUntil(()=>!host.webAuthn.bind(contents).read());
  await host.inputQueue;
  await host.click({...target,selector:'#parent-other'});
  assert.equal(await contents.executeJavaScript('window.parentClicks'),2);
  assert.equal(contents.getURL(),pageBaseURL+'/one','child navigation cannot replace top-level URL');
  contents.debugger.off('message',attached);
  console.log('browser WebAuthn: native create/get, resident-account chooser, verified assertion, pending-input guard and AbortSignal recovery passed (virtual authenticator; no real Touch ID claim)');
  console.log('browser WebAuthn OOPIF: sandboxed registration, tab-wide input guard, pending/chooser cancellation, navigation and frame removal passed');
};
