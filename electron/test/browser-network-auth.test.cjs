const assert=require('node:assert/strict');
const {test}=require('node:test');
const {EventEmitter}=require('node:events');
const {BrowserNetworkAuth}=require('../browser-network-auth.cjs');
const {BrowserAuthReset,registerBrowserAuthResetIPC}=require('../browser-auth-reset.cjs');
const {runBrowserOperation,interruptOnDialog,checkCancellation}=require('../browser-operation.cjs');

const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture() {
  const prompts=[],owners=new Map();
  const auth=new BrowserNetworkAuth({owner:contents=>owners.get(contents),prompt:(contents,data,signal)=>new Promise(resolve=>{
    prompts.push({contents,data,signal,resolve});signal.addEventListener('abort',()=>resolve({accept:false}),{once:true});
  })});
  const create=()=>{
    const contents=new EventEmitter(),frame={detached:false,destroyed:false,isDestroyed(){return this.destroyed;}};
    contents.isDestroyed=()=>false;frame.framesInSubtree=[frame];contents.mainFrame=frame;
    owners.set(contents,{});const gate=auth.bind(contents);return {contents,frame,gate};
  };
  const emit=(target,type,...args)=>{
    const calls=[];let prevented=false;
    target.contents.emit(type,{preventDefault:()=>{prevented=true;}},...args,(...values)=>calls.push(values));
    assert.equal(prevented,true);return calls;
  };
  const login=(target,proxy=false,retry=false)=>emit(target,'login',{url:'https://site.test/path?secret=omit',firstAuthAttempt:!retry},{host:proxy?'proxy.test':'site.test',port:proxy?8080:443,realm:'<realm>',scheme:'basic',isProxy:proxy});
  return {auth,prompts,owners,create,emit,login};
}

test('HTTP and proxy challenges identify their destination without exposing credentials to the gate',async()=>{
  for(const proxy of [false,true]) {
    const f=fixture(),tab=f.create(),calls=f.login(tab,proxy,true);await tick();
    assert.equal(f.auth.bind(tab.contents),tab.gate);
    assert.equal(f.prompts[0].data.kind,proxy?'proxy':'http');
    assert.equal(f.prompts[0].data.host,proxy?'proxy.test':'site.test');
    assert.equal(f.prompts[0].data.origin,'https://site.test');assert.equal(f.prompts[0].data.retry,true);
    assert.throws(()=>tab.gate.guard(),{code:'browser_authentication_required'});
    assert.deepEqual(tab.gate.read(),{type:'network-authentication'});
    const closed=tab.gate.waitForClose();
    f.prompts[0].resolve({accept:true,username:'test-user',password:'test-secret'});await closed;await tick();
    assert.deepEqual(calls,[['test-user','test-secret']]);assert.equal(tab.gate.read(),null);
  }
});

test('only the selected native client certificate is returned, never an arbitrary certificate',async()=>{
  for(const index of [0,1,-1,2,'0']) {
    const f=fixture(),tab=f.create(),certs=[{subjectName:'A',data:'private PEM not sent'},{subjectName:'B',data:'other PEM'}];
    const calls=f.emit(tab,'select-client-certificate','mtls.test:443',certs);await tick();
    assert.equal(f.prompts[0].data.certificates.length,2);
    assert.equal(f.prompts[0].data.origin,'https://mtls.test');
    assert.equal(JSON.stringify(f.prompts[0].data).includes('PEM'),false);
    f.prompts[0].resolve({accept:true,index});await tick();
    assert.deepEqual(calls,Number.isInteger(index) && index>=0 && index<2?[[certs[index]]]:[[]]);
    if(calls[0].length) assert.equal(calls[0][0],certs[index]);
  }
});

test('no certificate, cancellation and invalid login responses never supply credentials',async()=>{
  for(const result of [{accept:false},{accept:true},{accept:true,username:1,password:'x'}]) {
    const f=fixture(),tab=f.create(),calls=f.login(tab);await tick();f.prompts[0].resolve(result);await tick();assert.deepEqual(calls,[[]]);
  }
  const f=fixture(),tab=f.create(),calls=f.emit(tab,'select-client-certificate','[::1]:8443',[]);
  await tick();assert.equal(f.prompts[0].data.origin,'https://[::1]:8443');
  f.prompts[0].resolve({accept:true,index:0});await tick();assert.deepEqual(calls,[[]]);
});

test('document navigation, explicit stop, crash and closure cancel once and reject late responses',async()=>{
  for(const event of ['did-start-navigation','stop','render-process-gone','destroyed']) {
    const f=fixture(),tab=f.create(),calls=f.login(tab);await tick();
    if(event==='stop') f.auth.cancel(tab.contents);
    else tab.contents.emit(event,{},'https://other.test',false,true);
    assert.equal(f.prompts[0].signal.aborted,true);assert.deepEqual(calls,[[]]);
    f.prompts[0].resolve({accept:true,username:'late',password:'late'});await tick();assert.deepEqual(calls,[[]]);
  }
});

test('same-document navigation retains the challenge; ownership changes or frame removal invalidate it',async()=>{
  for(const invalidation of ['frame','destroyedFrame','owner','disposed']) {
    const f=fixture(),tab=f.create(),calls=f.login(tab);await tick();
    tab.contents.emit('did-start-navigation',{},'https://site.test/#anchor',true,true);
    tab.contents.emit('did-stop-loading'); // Main document finishing must not cancel a fetch challenge.
    assert.equal(f.prompts[0].signal.aborted,false);
    if(invalidation==='frame') tab.frame.detached=true;
    if(invalidation==='destroyedFrame') tab.frame.destroyed=true;
    if(invalidation==='owner') f.owners.set(tab.contents,{});
    if(invalidation==='disposed') f.owners.get(tab.contents).disposed=true;
    f.prompts[0].resolve({accept:true,username:'stale',password:'stale'});await tick();assert.deepEqual(calls,[[]]);
  }
});

test('frame removal closes the native prompt without waiting for a response',async()=>{
  const f=fixture(),tab=f.create(),calls=f.login(tab);await tick();tab.frame.detached=true;
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(f.prompts[0].signal.aborted,true);assert.deepEqual(calls,[[]]);
});

test('unrelated iframe navigation/removal does not dismiss HTTP, proxy or certificate challenges',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  for(const kind of ['http','proxy','certificate']) {
    const f=fixture(),tab=f.create(),child={detached:false,isDestroyed(){return this.detached;}};
    tab.frame.framesInSubtree.push(child);
    const cert={subjectName:'A'};
    const calls=kind==='certificate'?f.emit(tab,'select-client-certificate','site.test:443',[cert]):f.login(tab,kind==='proxy');
    await tick();child.detached=true;
    tab.contents.emit('did-start-navigation',{},'https://ads.test',false,false);
    t.mock.timers.tick(500);
    assert.equal(f.prompts[0].signal.aborted,false);
    f.prompts[0].resolve(kind==='certificate'?{accept:true,index:0}:{accept:true,username:'user',password:'secret'});
    await tick();assert.deepEqual(calls,kind==='certificate'?[[cert]]:[['user','secret']]);
  }
});

test('dialog failure cancels the native request and releases the automation gate',async t=>{
  const f=fixture(),tab=f.create();const warning=t.mock.method(console,'warn',()=>{});
  f.auth.prompt=async()=>{throw new Error('fixture error must not be logged');};
  const calls=f.login(tab);await tick();assert.deepEqual(calls,[[]]);assert.equal(tab.gate.read(),null);
  assert.equal(warning.mock.callCount(),1);assert.equal(warning.mock.calls[0].arguments.join().includes('fixture error'),false);
});

test('parallel tabs are serialized, queued cancellations do not answer another tab',async()=>{
  const f=fixture(),a=f.create(),b=f.create(),c=f.create();
  const ac=f.login(a),bc=f.login(b),cc=f.login(c);await tick();assert.equal(f.prompts.length,1);
  b.contents.emit('destroyed');assert.deepEqual(bc,[[]]);
  f.prompts[0].resolve({accept:true,username:'a',password:'a'});await tick();
  assert.equal(f.prompts.length,2);assert.equal(f.prompts[1].contents,c.contents);
  f.prompts[1].resolve({accept:false});await tick();
  assert.deepEqual(ac,[['a','a']]);assert.deepEqual(cc,[[]]);
});

test('an unowned webContents is cancelled and a challenge flood is bounded',async()=>{
  const f=fixture(),tab=f.create();f.owners.delete(tab.contents);assert.deepEqual(f.login(tab),[[]]);
  f.owners.set(tab.contents,{});const calls=Array.from({length:9},()=>f.login(tab));await tick();
  assert.deepEqual(calls[8],[[]]);assert.equal(f.prompts.length,1);tab.contents.emit('destroyed');await tick();
  calls.forEach(call=>assert.deepEqual(call,[[]]));
});

test('an input interrupted by authentication cannot continue after the user responds',async()=>{
  const f=fixture(),tab=f.create();let release,continued=false;
  const operation=runBrowserOperation(new AbortController().signal,()=>interruptOnDialog(tab.gate,async()=>{
    await new Promise(resolve=>{release=resolve;});checkCancellation();continued=true;
  }));
  await tick();f.login(tab);
  await assert.rejects(operation,{code:'browser_authentication_required'});await tick();
  f.prompts[0].resolve({accept:false});await tick();release();await tick();assert.equal(continued,false);
});

test('authentication reset closes all owned contexts before clearing shared HTTP credentials, without clearing storage',async()=>{
  const calls=[],targets=[{webContents:'tab-a'},{webContents:'tab-b'},{webContents:'popup'},{disposed:true,webContents:'old'}];
  const reset=new BrowserAuthReset({getSession:()=>({closeAllConnections:async()=>calls.push('connections'),clearAuthCache:async()=>calls.push('auth')}),
    getTargets:()=>targets,cancelAuthentication:contents=>calls.push(['cancel',contents]),closeTarget:target=>{target.disposed=true;calls.push(['close',target.webContents]);}});
  assert.deepEqual(await reset.reset(),{closedPages:3});
  assert.deepEqual(calls,[['cancel','tab-a'],['cancel','tab-b'],['cancel','popup'],['close','tab-a'],['close','tab-b'],['close','popup'],'connections','auth']);
  assert.equal(reset.resetting,false);
});

test('authentication reset blocks concurrent resets and page creation, propagates failure and permits retry',async()=>{
  let release,fail=true;const calls=[];
  const reset=new BrowserAuthReset({getTargets:()=>[],cancelAuthentication(){},closeTarget(){},getSession:()=>({
    closeAllConnections:()=>new Promise(resolve=>{release=resolve;}),clearAuthCache:async()=>{calls.push('clear');if(fail)throw new Error('native failed');},
  })});
  const pending=reset.reset();assert.throws(()=>reset.guard(),{code:'browser_authentication_reset'});
  await assert.rejects(reset.reset(),{code:'browser_authentication_reset'});release();await assert.rejects(pending,/native failed/);
  assert.equal(reset.resetting,false);fail=false;const retry=reset.reset();release();await retry;assert.deepEqual(calls,['clear','clear']);
});

test('authentication reset IPC requires a trusted caller before invoking any native operation',async()=>{
  let handler,calls=0;
  registerBrowserAuthResetIPC({handle:(_name,callback)=>{handler=callback;}},{authReset:{reset:async()=>{calls++;return {closedPages:0};}},authorize:event=>{if(event!=='trusted')throw new Error('untrusted');}});
  assert.throws(()=>handler('website'),/untrusted/);assert.equal(calls,0);
  assert.deepEqual(await handler('trusted'),{closedPages:0});assert.equal(calls,1);
});
