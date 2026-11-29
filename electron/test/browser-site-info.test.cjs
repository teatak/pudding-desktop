const assert=require('node:assert/strict');
const {test}=require('node:test');
const {EventEmitter}=require('node:events');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {X509Certificate}=require('node:crypto');
const {createTestTLS}=require('./fixtures/remote-tls.cjs');
const {BrowserSiteInfo,registerBrowserSiteInfoIPC}=require('../browser-site-info.cjs');

function fixture() {
  const contents=Object.assign(new EventEmitter(),{id:12,isDestroyed:()=>false,debugger:new EventEmitter()});
  const slot={sessionID:'s',tabID:'t',webContents:contents,mainFrameID:'main',mainFrameLoaderID:'doc1',navigationGeneration:1,runtime:{generation:1}};
  const page={url:'https://app.test/path',loading:false};
  const record={id:'own',sessionID:'s',tabID:'t',windowID:'',topOrigin:'https://app.test',origin:'https://app.test',permission:'camera',decision:'allowed'};
  let decisions=[record,{...record,id:'embed',origin:'https://frame.test'},{...record,id:'foreign',tabID:'other'},{...record,id:'popup',windowID:'popup'},{...record,id:'previous',topOrigin:'https://previous.test'}];
  const calls=[];
  const data={clear:async(origin,{beforeClear})=>{await Promise.resolve();beforeClear();calls.push(['clear',origin]);return {origin};}};
  const info=new BrowserSiteInfo({getSlot:request=>request.sessionID==='s'&&request.tabID==='t'?slot:null,snapshot:()=>page,permissions:{list:()=>decisions,revoke:async id=>calls.push(['revoke',id])},siteData:data});
  info.bind(slot);
  const read=()=>info.read({sessionID:'s',tabID:'t'});
  const emit=(changes={},sessionID)=>contents.debugger.emit('message',{},'Network.responseReceived',{type:'Document',frameId:'main',loaderId:'doc1',response:{url:'https://app.test/path',securityState:'secure',headers:{secret:'never kept'},securityDetails:{protocol:'TLS 1.3',issuer:'Test CA',subjectName:'app.test',validFrom:1,validTo:200,certificate:['never kept']}},...changes},sessionID);
  return {info,contents,slot,page,read,emit,calls,decisions,setDecisions:next=>{decisions=next;}};
}

test('native page, origin and permissions are scoped to the exact tab and top-level site',()=>{
  const f=fixture(),info=f.read();assert.equal(info.origin,'https://app.test');assert.equal(info.connection,'https');assert.equal(info.certificate,undefined);
  assert.deepEqual(info.permissions.map(x=>x.id),['own','embed']);
  assert.throws(()=>f.info.read({sessionID:'foreign',tabID:'t'}),/closed/);
  assert.throws(()=>f.info.read({sessionID:'s'}),/Invalid/);
  f.page.url='about:blank';assert.equal(f.read().canClear,false);assert.equal(f.read().connection,'internal');
  f.page.url='file:///tmp/private';assert.equal(f.read().connection,'file');assert.equal(f.read().origin,'');
});

test('certificate metadata comes only from this main document; no bodies/headers or stale certificates survive',()=>{
  const f=fixture();f.emit({},'child-session');assert.equal(f.read().certificate,undefined);
  f.emit({frameId:'child'});assert.equal(f.read().certificate,undefined);
  f.emit({type:'XHR'});assert.equal(f.read().certificate,undefined);
  f.emit();assert.deepEqual(f.read().certificate,{protocol:'TLS 1.3',issuer:'Test CA',subject:'app.test',validFrom:1,validTo:200});
  assert.ok(!JSON.stringify(f.read()).includes('never kept'));
  f.slot.mainFrameLoaderID='doc2';assert.equal(f.read().certificate,undefined);
  f.slot.mainFrameLoaderID='doc1';f.page.url='https://different.test';assert.equal(f.read().certificate,undefined);
  f.page.url='https://app.test/new-route';assert.ok(f.read().certificate,'same document SPA path retains transport metadata');
  f.page.loading=true;assert.equal(f.read().connection,'loading');assert.equal(f.read().certificate,undefined);assert.equal(f.read().canClear,false);
  f.page.loading=false;f.page.loadError={code:'ERR_CERT_DATE_INVALID'};assert.equal(f.read().connection,'error');assert.equal(f.read().certificate,undefined);
  delete f.page.loadError;f.contents.debugger.emit('detach');assert.equal(f.read().certificate,undefined);
});

test('HTTP and insecure transport never expose a secure certificate badge',()=>{
  const f=fixture();f.page.url='http://app.test';assert.equal(f.read().connection,'http');
  f.page.url='https://app.test';f.emit({response:{url:'https://app.test',securityState:'insecure'}});
  assert.equal(f.read().connection,'warning');assert.equal(f.read().certificate,undefined);
});

test('mutations reject old documents, foreign permissions and closed/loading pages',async()=>{
  const f=fixture(),action=f.read();
  assert.throws(()=>f.info.revoke({...action,permissionID:'foreign'}),/another page/);
  await f.info.revoke({...action,permissionID:'embed'});assert.deepEqual(f.calls,[['revoke','embed']]);
  f.slot.navigationGeneration++;assert.throws(()=>f.info.clear(action),/changed/);
  f.slot.navigationGeneration--;f.slot.runtime.generation++;assert.throws(()=>f.info.clear(action),/changed/);
  f.slot.runtime.generation--;f.page.loading=true;assert.throws(()=>f.info.clear(action),/changed/);
  f.page.loading=false;f.slot.disposed=true;assert.throws(()=>f.info.clear(action),/closed/);
});

test('navigation while cookies are being read cancels clearing before any side effect',async()=>{
  const f=fixture(),action=f.read();const pending=f.info.clear(action);f.slot.mainFrameLoaderID='replacement';
  await assert.rejects(pending,/changed/);assert.deepEqual(f.calls,[]);
  await f.info.clear(f.read());assert.deepEqual(f.calls,[['clear','https://app.test']]);
});

test('every site information IPC requires the trusted application sender',()=>{
  const handlers=new Map(),calls=[];
  registerBrowserSiteInfoIPC({handle:(name,fn)=>handlers.set(name,fn)},{siteInfo:{readForDisplay:r=>calls.push(r),clear:r=>calls.push(r),revoke:r=>calls.push(r)},authorize:event=>{if(event!=='main')throw Error('untrusted');}});
  for(const handler of handlers.values())assert.throws(()=>handler('website',{}),/untrusted/);
  assert.deepEqual(calls,[]);for(const handler of handlers.values())handler('main',{tabID:'t'});assert.equal(calls.length,3);
});

test('display enrichment verifies the real leaf and preserves safe fallback and navigation boundaries',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-site-certificate-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const certificate=new X509Certificate(fs.readFileSync(createTestTLS(directory).certPath));
  const {issuer,subject}=certificate.toLegacyObject();
  const details={protocol:'TLS 1.3',issuer:issuer.CN,subjectName:subject.CN,
    validFrom:Date.parse(certificate.validFrom)/1000,validTo:Date.parse(certificate.validTo)/1000};
  const response={tableNames:[certificate.raw.toString('base64')]},request={sessionID:'s',tabID:'t'};
  const setup=(changes={})=>{
    const f=fixture();
    f.emit({response:{url:'https://app.test/path',securityState:'secure',securityDetails:{...details,...changes}}});
    f.contents.debugger.sendCommand=async(method,args)=>{
      assert.equal(method,'Network.getCertificate');assert.deepEqual(args,{origin:'https://app.test'});return response;
    };
    return f;
  };
  await t.test('matching leaf supplies its organization without retaining raw certificate data',async()=>{
    const f=setup(),info=await f.info.readForDisplay(request);
    assert.equal(info.certificate.issuerOrganization,'Pudding test organization');
    assert.equal(info.certificate.issuer,issuer.CN);
    assert.equal(f.read().certificate.issuerOrganization,undefined);
    assert.equal(JSON.stringify(info).includes(response.tableNames[0]),false);
  });
  await t.test('unavailable or mismatched certificates keep the verified transport metadata',async()=>{
    for(const changes of [{issuer:'other'},{subjectName:'other'},{validFrom:details.validFrom+1},{validTo:details.validTo+1}]) {
      const f=setup(changes);assert.deepEqual(await f.info.readForDisplay(request),f.read());
    }
    for(const result of [{tableNames:[]},{tableNames:['invalid-certificate']},new Error('debugger detached')]) {
      const f=setup();f.contents.debugger.sendCommand=async()=>{if(result instanceof Error)throw result;return result;};
      assert.deepEqual(await f.info.readForDisplay(request),f.read());
    }
  });
  await t.test('slow optional lookup returns on time and late completion cannot mutate the result',async t=>{
    const f=setup();let complete;
    f.contents.debugger.sendCommand=()=>new Promise(resolve=>{complete=resolve;});
    t.mock.timers.enable({apis:['setTimeout']});
    const pending=f.info.readForDisplay(request);t.mock.timers.tick(500);
    const displayed=await pending;assert.deepEqual(displayed,f.read());
    complete(response);await Promise.resolve();
    assert.equal(displayed.certificate.issuerOrganization,undefined);
  });
  await t.test('a lookup started before navigation cannot enrich the replacement page',async()=>{
    const f=setup();let complete;
    f.contents.debugger.sendCommand=()=>new Promise(resolve=>{complete=resolve;});
    const pending=f.info.readForDisplay(request);
    f.slot.navigationGeneration++;f.slot.mainFrameLoaderID='doc2';f.page.url='https://replacement.test';
    complete(response);
    const info=await pending;assert.equal(info.origin,'https://replacement.test');assert.equal(info.certificate,undefined);
  });
});
