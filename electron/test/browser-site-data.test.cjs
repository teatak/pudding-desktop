const assert = require('node:assert/strict');
const {test} = require('node:test');
const {BrowserSiteData, websiteOrigin, cookieMatchesHost, registerBrowserSiteDataIPC} = require('../browser-site-data.cjs');

function fixture() {
  let cookies = [
    {domain:'app.example.test',hostOnly:true,path:'/private',name:'private',secure:true},
    {domain:'.example.test',hostOnly:false,path:'/',name:'shared',secure:false},
    {domain:'sibling.example.test',hostOnly:true,path:'/',name:'sibling',secure:true},
    {domain:'other.test',hostOnly:true,path:'/',name:'other',secure:false},
  ];
  const calls = [], targets = [
    {displayURL:'https://app.example.test:8443/form'},
    {displayURL:'https://sibling.example.test'},
    {displayURL:'https://other.test'},
    {displayURL:'https://embedding.test',webContents:{isDestroyed:()=>false,getURL:()=> 'https://embedding.test',mainFrame:{framesInSubtree:[{origin:'https://app.example.test:8443'}]}}},
  ];
  const session = {
    cookies:{get:async()=>cookies,remove:async(url,name)=>{calls.push(['cookie',url,name]);cookies=cookies.filter(cookie=>cookie.name!==name);},flushStore:async()=>{calls.push(['flush']);}},
    clearData:async options=>{calls.push(['storage',options]);},
  };
  const data = new BrowserSiteData({getSession:()=>session,getTargets:()=>targets,closeTarget:target=>{target.disposed=true;calls.push(['close',target.displayURL]);}});
  return {data,session,targets,calls,getCookies:()=>cookies,setCookies:items=>{cookies=items;}};
}

test('URL validation is fail-closed, normalizes origin, and never accepts a global clear', async()=>{
  const f=fixture();
  assert.equal(websiteOrigin('https://EXAMPLE.test:443/path?token=private#hash'),'https://example.test');
  for (const input of ['',null,{},'example.test','file:///tmp/a','data:text/html,a','https://u:p@example.test','*']) {
    await assert.rejects(f.data.clear(input));
  }
  assert.deepEqual(f.calls,[]);
});

test('cookie scope distinguishes host-only, parent domain, and lookalike domains',()=>{
  for (const hostOnly of [true,false]) {
    const cookie={domain:'.example.test',hostOnly};
    assert.equal(cookieMatchesHost(cookie,'example.test'),true);
    assert.equal(cookieMatchesHost(cookie,'app.example.test'),!hostOnly);
    assert.equal(cookieMatchesHost(cookie,'notexample.test'),false);
    assert.equal(cookieMatchesHost(cookie,'example.test.evil'),false);
  }
});

test('lists web origins only without cookie contents or URL secrets',()=>{
  const f=fixture();
  f.targets.push({displayURL:'file:///private/report'},{displayURL:'about:blank'},{displayURL:'https://other.test/path?secret=1'});
  assert.deepEqual(f.data.list(),['https://app.example.test:8443','https://embedding.test','https://other.test','https://sibling.example.test']);
});

test('closes affected contexts, clears exact storage origin and matching cookies while preserving sibling cookies',async()=>{
  const f=fixture();
  assert.deepEqual(await f.data.clear('https://app.example.test:8443/private?secret=1'),{origin:'https://app.example.test:8443'});
  assert.deepEqual(f.calls.slice(0,3).map(call=>call[0]),['close','close','close']);
  assert.equal(f.targets[2].disposed,undefined,'unrelated website stays open');
  const options=f.calls.find(call=>call[0]==='storage')[1];
  assert.deepEqual(options.origins,['https://app.example.test:8443']);
  assert.equal(options.originMatchingMode,'origin-in-all-contexts');
  assert.ok(!options.dataTypes.includes('cookies'));assert.ok(!options.dataTypes.includes('downloads'));
  assert.deepEqual(f.calls.filter(call=>call[0]==='cookie'),[
    ['cookie','https://app.example.test:8443/private','private'],
    ['cookie','http://app.example.test:8443/','shared'],
  ]);
  assert.deepEqual(f.getCookies().map(cookie=>cookie.name),['sibling','other']);
  assert.deepEqual(f.calls.at(-1),['flush']);
});

test('without a shared cookie, sibling pages are not closed',async()=>{
  const f=fixture();f.setCookies(f.getCookies().filter(cookie=>cookie.name!=='shared'));
  await f.data.clear('https://app.example.test:8443');
  assert.equal(f.targets[1].disposed,undefined);
});

test('cleanup failure is propagated, concurrent clears rejected, and retry stays possible',async()=>{
  const f=fixture();let release;
  f.session.clearData=()=>new Promise((_,reject)=>{release=reject;});
  const pending=f.data.clear('https://app.example.test:8443');
  await assert.rejects(f.data.clear('https://other.test'),/already/);
  const failed=assert.rejects(pending,/storage failure/);
  release(new Error('storage failure'));await failed;
  assert.equal(f.calls.some(call=>call[0]==='cookie'),false);
  f.session.clearData=async()=>{};
  await f.data.clear('https://app.example.test:8443');
});

test('recreated cookies or reopened pages do not report successful cleanup',async()=>{
  const f=fixture();f.session.cookies.remove=async()=>{};
  await assert.rejects(f.data.clear('https://app.example.test:8443'),/recreated/);
  const g=fixture();g.session.cookies.flushStore=async()=>{g.targets.push({displayURL:'https://app.example.test:8443/new'});};
  await assert.rejects(g.data.clear('https://app.example.test:8443'),/reopened/);
});

test('IPC authorizes both reads and destructive requests before dispatch',async()=>{
  const handlers=new Map(),calls=[];
  registerBrowserSiteDataIPC({handle:(name,fn)=>handlers.set(name,fn)},{
    siteData:{list:()=>calls.push('list'),clear:origin=>calls.push(origin)},
    authorize:event=>{if(event!=='trusted-main')throw new Error('untrusted');},
  });
  for(const handler of handlers.values()) assert.throws(()=>handler('website','https://example.test'),/untrusted/);
  assert.deepEqual(calls,[]);
  handlers.get('pudding:browser:site-data:list')('trusted-main');
  handlers.get('pudding:browser:site-data:clear')('trusted-main','https://example.test');
  assert.deepEqual(calls,['list','https://example.test']);
});

test('current-page validation runs after cookie lookup and before closing or deleting anything',async()=>{
  const f=fixture();
  await assert.rejects(f.data.clear('https://app.example.test:8443',{beforeClear:()=>{throw new Error('page changed');}}),/page changed/);
  assert.deepEqual(f.calls,[]);
  await f.data.clear('https://app.example.test:8443');
  assert.ok(f.calls.some(call=>call[0]==='storage'),'a rejected validation must release the clearing lock');
});
