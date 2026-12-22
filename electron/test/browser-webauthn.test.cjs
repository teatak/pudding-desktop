const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const test=require('node:test');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {BrowserWebAuthn,configureBrowserWebAuthn,browserInteractionGate}=require('../browser-webauthn.cjs');
const {webAuthnEntitlements,signingTeam,validateWebAuthnProfile,releaseWebAuthnSigning}=require('../../packaging/macos-webauthn.cjs');
const {interruptOnDialog,checkCancellation}=require('../browser-operation.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function fixture(chooseAccount) {
  const contents=new EventEmitter(), session=new EventEmitter();
  contents.debugger=new EventEmitter();contents.debugger.sendCommand=async()=>({});
  contents.session=session;contents.isDestroyed=()=>false;
  const frame={url:'https://login.example.com',isDestroyed:()=>false,detached:false};
  contents.mainFrame=frame;
  const auth=new BrowserWebAuthn({chooseAccount,contentsForFrame:()=>contents});
  const state=auth.bind(contents);
  return {contents,session,frame,auth,state,
    notify:(id,active,senderFrame=frame)=>contents.emit('ipc-message',{senderFrame},'pudding:browser:webauthn-state',{id,active}),
    select:(callback,selectedFrame=frame)=>session.emit('select-webauthn-account',{}, {frame:selectedFrame,relyingPartyId:'example.com',accounts:[{credentialId:'a',name:'Alice'},{credentialId:'b',name:'Bob'}]},callback),
  };
}

test('WebAuthn enables only the access group signed for this app',()=>{
  const calls=[], app={configureWebAuthn:value=>calls.push(value)};
  const exec=(_file,args)=>args.includes('codesign')?'':args.includes('-d')?'<plist/>':JSON.stringify({'keychain-access-groups':['ABCDEFGHIJ.com.teatak.pudding.webauthn']});
  assert.deepEqual(configureBrowserWebAuthn(app,'com.teatak.pudding',{platform:'darwin',exec}),{enabled:true});
  assert.deepEqual(calls,[{touchID:{keychainAccessGroup:'ABCDEFGHIJ.com.teatak.pudding.webauthn'}}]);
  assert.equal(configureBrowserWebAuthn(app,'com.teatak.pudding.dev',{platform:'darwin',exec}).reason,'signing');
  assert.equal(configureBrowserWebAuthn(app,'com.teatak.pudding',{platform:'darwin',exec:()=>''}).enabled,false);
  assert.equal(configureBrowserWebAuthn(app,'com.teatak.pudding',{platform:'linux',exec:()=>{throw Error('unexpected');}}).enabled,false);
  assert.equal(configureBrowserWebAuthn(app,'com.teatak.pudding',{platform:'darwin',exec:()=>{throw Object.assign(new Error('unsigned'),{status:1,stderr:'code object is not signed at all'});}}).reason,'signing');
  assert.throws(()=>configureBrowserWebAuthn(app,'com.teatak.pudding',{platform:'darwin',exec:()=>{throw new Error('codesign failed');}}),/codesign failed/);
});

test('signed development and release WebAuthn groups remain separate',t=>{
  const outputDir=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-webauthn-'));t.after(()=>fs.rmSync(outputDir,{recursive:true,force:true}));
  for(const appID of ['com.teatak.pudding','com.teatak.pudding.dev']) {
    const file=webAuthnEntitlements({identity:'Developer ID Application: Example (ABCDEFGHIJ)',appID,outputDir});
    const xml=fs.readFileSync(file,'utf8');
    assert.ok(xml.includes(`<string>ABCDEFGHIJ.${appID}.webauthn</string>`));
    assert.ok(xml.includes(`<string>ABCDEFGHIJ.${appID}</string>`));
    assert.match(xml,/com.apple.security.cs.allow-jit/);
  }
  assert.throws(()=>webAuthnEntitlements({identity:'-',appID:'app',outputDir}),/Team ID/);
  assert.throws(()=>webAuthnEntitlements({identity:'Example (ABCDEFGHIJ)',teamID:'1234567890',appID:'app',outputDir}),/Team ID/);
});

test('Apple Development person identifiers are not mistaken for the signing team',()=>{
  assert.equal(signingTeam('Apple Development: Example (1234567890)','ABCDEFGHIJ'),'ABCDEFGHIJ');
  assert.throws(()=>signingTeam('Apple Development: Example (1234567890)',''),/Team ID/);
});

test('WebAuthn requires an unexpired Mac profile authorizing this app and access group',()=>{
  const options={teamID:'ABCDEFGHIJ',appID:'com.teatak.pudding.dev',now:Date.parse('2026-01-01')};
  const valid={Platform:['OSX'],TeamIdentifier:['ABCDEFGHIJ'],ExpirationDate:'2027-01-01T00:00:00Z',
    Entitlements:{'com.apple.application-identifier':'ABCDEFGHIJ.com.teatak.pudding.dev','keychain-access-groups':['ABCDEFGHIJ.*']}};
  assert.doesNotThrow(()=>validateWebAuthnProfile(valid,options));
  assert.doesNotThrow(()=>validateWebAuthnProfile({...valid,Entitlements:{...valid.Entitlements,'com.apple.application-identifier':'ABCDEFGHIJ.*'}},options));
  for (const overrides of [
    {Platform:['iOS']},{TeamIdentifier:['1234567890']},{ExpirationDate:'2025-01-01T00:00:00Z'},
    {Entitlements:{...valid.Entitlements,'com.apple.application-identifier':'ABCDEFGHIJ.com.teatak.pudding'}},
    {Entitlements:{...valid.Entitlements,'keychain-access-groups':['ABCDEFGHIJ.com.teatak.pudding.webauthn']}},
  ]) assert.throws(()=>validateWebAuthnProfile({...valid,...overrides},options),/provisioning profile/);
});

test('release signing rejects device-limited profiles and mismatched certificates before producing entitlements',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-release-webauthn-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const profilePath=path.join(root,'input.provisionprofile');fs.writeFileSync(profilePath,'profile');
  const options={identity:'Developer ID Application: Example (ABCDEFGHIJ)',appID:'com.teatak.pudding',profilePath,outputDir:path.join(root,'out')};
  const valid={Platform:['OSX'],TeamIdentifier:['ABCDEFGHIJ'],ExpirationDate:'2099-01-01T00:00:00Z',ProvisionsAllDevices:true,
    certificateFingerprints:['A'.repeat(40)],Entitlements:{'com.apple.application-identifier':'ABCDEFGHIJ.*','keychain-access-groups':['ABCDEFGHIJ.*']}};
  const deps=profile=>({readProfile:()=>profile,resolveCertificate:()=> 'A'.repeat(40)});
  assert.throws(()=>releaseWebAuthnSigning({...options,profilePath:''},deps(valid)),/PUDDING_MAC_WEBAUTHN_PROFILE/);
  for(const profile of [{...valid,ProvisionsAllDevices:false},{...valid,Entitlements:{...valid.Entitlements,'get-task-allow':true}}]) {
    assert.throws(()=>releaseWebAuthnSigning(options,deps(profile)),/Developer ID provisioning profile/);
  }
  assert.throws(()=>releaseWebAuthnSigning(options,deps({...valid,certificateFingerprints:['B'.repeat(40)]})),/selected Developer ID signing certificate/);
  assert.equal(fs.existsSync(options.outputDir),false);
  const signed=releaseWebAuthnSigning(options,deps(valid));
  assert.equal(fs.readFileSync(signed.provisioningProfile,'utf8'),'profile');
  assert.match(fs.readFileSync(signed.entitlements,'utf8'),/ABCDEFGHIJ\.com\.teatak\.pudding\.webauthn/);
});

test('request tracking ignores foreign frames, keeps overlapping requests and clears on navigation', async()=>{
  const f=fixture();
  f.notify('foreign',true,{});assert.equal(f.state.read(),null);
  f.notify('first',true);f.notify('second',true);f.notify('first',false);
  assert.throws(()=>f.state.guard(),{code:'browser_authentication_required'});
  let closed=false;const completion=f.state.waitForClose().then(()=>{closed=true;});
  await tick();assert.equal(closed,false);
  f.contents.emit('did-start-navigation',{},'https://other.example',false,true);
  await completion;assert.equal(f.state.read(),null);
  f.notify('new-document',true);f.notify('second',false);assert.ok(f.state.read());
  f.contents.emit('render-process-gone');assert.equal(f.state.read(),null);
});

test('account selection uses only native candidates and calls its callback once',async()=>{
  for(const selected of ['b','invalid',undefined]) {
    const answers=[];
    const f=fixture(async(_contents,data)=>{assert.equal(data.relyingPartyId,'example.com');return selected;});
    f.auth.bind(f.contents);assert.equal(f.session.listenerCount('select-webauthn-account'),1);
    f.select(value=>answers.push(value));assert.ok(f.state.read());
    await tick();assert.deepEqual(answers,[selected==='b'?'b':undefined]);assert.equal(f.state.read(),null);
  }
});

test('navigation, close attempts, frame removal and window destruction cancel a chooser and ignore late answers',async()=>{
  for(const mode of ['navigation','frame','destroyed','close-attempt']) {
    let resolve,signal;const answers=[];
    const f=fixture((_contents,_data,s)=>{signal=s;return new Promise(done=>{resolve=done;});});
    f.select(value=>answers.push(value));await tick();
    if(mode==='close-attempt') browserInteractionGate(f.state).cancel();
    if(mode==='navigation') f.contents.emit('did-start-navigation',{},'https://other.example',false,true);
    if(mode==='destroyed') f.contents.emit('destroyed');
    if(mode==='frame') {f.frame.detached=true;await new Promise(done=>setTimeout(done,230));}
    assert.equal(signal.aborted,true);assert.deepEqual(answers,[undefined]);
    resolve('a');await tick();assert.deepEqual(answers,[undefined]);assert.equal(f.state.read(),null);
  }
});

test('an unmanaged contents cannot open a WebAuthn chooser',()=>{
  const session=new EventEmitter();const auth=new BrowserWebAuthn({chooseAccount:()=>assert.fail('unexpected chooser'),contentsForFrame:()=>new EventEmitter()});
  auth.bindSession(session);let calls=0;
  session.emit('select-webauthn-account',{}, {frame:{}},id=>{assert.equal(id,undefined);calls++;});
  assert.equal(calls,1);
  auth.close();assert.equal(session.listenerCount('select-webauthn-account'),0);
});

test('conditional mediation stays idle and request cancellation closes its native chooser',async()=>{
  let signal,resolve;const answers=[];
  const f=fixture((_contents,_data,s)=>{signal=s;return new Promise(done=>{resolve=done;});});
  f.contents.emit('ipc-message',{senderFrame:f.frame},'pudding:browser:webauthn-state',{id:'conditional',active:true,conditional:true});
  assert.equal(f.state.read(),null);
  f.select(value=>answers.push(value));await tick();assert.ok(f.state.read());
  f.notify('conditional',false);assert.equal(signal.aborted,true);
  resolve('a');await tick();assert.deepEqual(answers,[undefined]);assert.equal(f.state.read(),null);
});

test('authentication interrupts automation without authorizing resumed input',async()=>{
  const f=fixture();let resume,inputs=0;
  const empty={read:()=>null,guard:()=>{},subscribe:()=>()=>{},waitForClose:async()=>{}};
  const gate=browserInteractionGate(empty,f.state);
  const blocked=new Promise(resolve=>{resume=resolve;});
  const operation=interruptOnDialog(gate,async()=>{await blocked;checkCancellation();inputs++;});
  const rejected=assert.rejects(operation,{code:'browser_authentication_required'});
  await tick();f.notify('login',true);await rejected;
  f.notify('login',false);resume();await tick();assert.equal(inputs,0);
  assert.equal(await interruptOnDialog(gate,()=>42),42);
});

test('cross-frame requests are isolated and cancellation closes only their native chooser',async()=>{
  let signal,resolve;
  const f=fixture((_contents,_data,s)=>{signal=s;return new Promise(done=>{resolve=done;});});
  const emit=(method,params,sessionID='child')=>f.contents.debugger.emit('message',{},method,params,sessionID);
  const notify=(id,active,context=1)=>emit('Runtime.bindingCalled',{name:'__puddingWebAuthnFrameState',executionContextId:context,payload:JSON.stringify({id,active})});
  for(const id of [1,2]) emit('Runtime.executionContextCreated',{context:{id,auxData:{isDefault:true}}});
  const child={...f.frame,executeJavaScript:async()=> 'child-request'};
  notify('child-request',true);assert.throws(()=>f.state.guard(),{code:'browser_authentication_required'});
  const answers=[];f.select(value=>answers.push(value),child);await tick();
  notify('child-request',false,2);assert.equal(signal.aborted,false,'sibling cannot finish another context request');
  notify('child-request',false,1);await tick();assert.equal(signal.aborted,true);
  resolve('a');await tick();assert.deepEqual(answers,[undefined]);assert.equal(f.state.read(),null);
  notify('pending-navigation',true);emit('Runtime.executionContextDestroyed',{executionContextId:1});
  assert.equal(f.state.read(),null,'document destruction clears pending authentication');
});

test('auto-attach installs tracking before resuming frames but resumes workers without frame hooks',async()=>{
  const f=fixture(),calls=[];
  f.contents.debugger.sendCommand=async(method,params,sessionID)=>{calls.push({method,params,sessionID});return {};};
  await f.state.setupFrames();
  f.contents.debugger.emit('message',{},'Target.attachedToTarget',{sessionId:'oopif',targetInfo:{type:'iframe'}},'');
  await tick();
  const child=calls.filter(call=>call.sessionID==='oopif');
  assert.equal(child.at(-1).method,'Runtime.runIfWaitingForDebugger');
  assert.equal(child.find(call=>call.method==='Page.addScriptToEvaluateOnNewDocument').params.runImmediately,true);
  for(const commands of [calls,child]) {
    const attach=commands.find(call=>call.method==='Target.setAutoAttach').params;
    assert.equal(attach.waitForDebuggerOnStart,true);
    assert.deepEqual(attach.filter,[{type:'iframe',exclude:false},{type:'worker',exclude:false},{exclude:true}]);
  }
  const worker={sessionId:'worker',targetInfo:{type:'worker'},waitingForDebugger:true};
  f.contents.debugger.emit('message',{},'Target.attachedToTarget',worker,'oopif');
  await tick();
  assert.deepEqual(calls.filter(call=>call.sessionID==='worker'),[
    {method:'Runtime.runIfWaitingForDebugger',params:{},sessionID:'worker'},
  ]);
});

test('context replacement and target detach clear only their own authentication requests',()=>{
  const f=fixture();
  const emit=(session,method,params)=>f.contents.debugger.emit('message',{},method,params,session);
  const start=(session,id)=>emit(session,'Runtime.bindingCalled',{name:'__puddingWebAuthnFrameState',executionContextId:1,payload:JSON.stringify({id,active:true})});
  for(const session of ['a','b']) {
    emit(session,'Runtime.executionContextCreated',{context:{id:1,auxData:{isDefault:true}}});start(session,session);
  }
  emit('a','Runtime.executionContextsCleared',{});
  assert.ok(f.state.read(),'sibling authentication remains active');
  start('a','stale-document');
  emit('','Target.detachedFromTarget',{sessionId:'b'});
  assert.equal(f.state.read(),null,'stale context notification was ignored');
});

test('failed child tracking resumes its renderer and blocks further automated input',async()=>{
  const f=fixture(),calls=[];
  f.contents.debugger.sendCommand=async(method)=>{
    calls.push(method);
    if(method==='Page.addScriptToEvaluateOnNewDocument') throw new Error('fixture injection failure');
    return {};
  };
  const errors=[];const original=console.error;console.error=error=>errors.push(error);
  try {
    f.contents.debugger.emit('message',{},'Target.attachedToTarget',{sessionId:'child',targetInfo:{type:'iframe'}},'');
    await tick();
    assert.equal(calls.at(-1),'Runtime.runIfWaitingForDebugger');
    assert.equal(errors.length,1);
    assert.throws(()=>f.state.guard(),{code:'browser_authentication_tracking_failed'});
    f.contents.debugger.emit('detach');
    assert.doesNotThrow(()=>f.state.guard());
  } finally {console.error=original;}
});
