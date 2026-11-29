import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestViteServer } from './vite-test-server.ts';
const server = await createTestViteServer();
const { recoverInstalledWidgetTitles } = await server.ssrLoadModule('/src/studio/useInstalledWidgetTitles.ts');
const hash = 'a'.repeat(64);
const item = {id:'widget',kind:'widget',name:'Sticky Notes',revision:4,bindingVersion:1,headRevision:hash,activeRevision:hash,bindings:{},deleted:false,createdAt:'',updatedAt:'',origin:{registryURL:'https://hub.test/widgets/registry.json',packageID:'test/hub/widgets/notes',packageHash:hash,sourceHash:hash,version:'1.0.0',copy:false}};
test('legacy title recovery uses only the exact installed package and a revision-checked upgrade, never a new installation', async t => {
  const savedFetch = globalThis.fetch;
  t.after(()=>{globalThis.fetch=savedFetch});
  let matched=true;
  const requests: string[]=[];
  globalThis.fetch = (async (input: RequestInfo|URL, init?:RequestInit)=>{
    const url=String(input); requests.push(url);
    if(url===item.origin.registryURL) return Response.json({kind:'pudding.widget.registry',schemaVersion:2,name:'test',title:{en:'Hub'},items:[{id:item.origin.packageID,title:{en:'Notes'},description:{en:'Notes'},releases:[{version:'2.0.0',package:'./new.json',packageHash:'b'.repeat(64),requires:{sdkVersion:'1',protocolVersion:24}},...(matched?[{version:'1.0.0',package:'./old.json',packageHash:hash,requires:{sdkVersion:'1',protocolVersion:24}}]:[])]}]});
    if(url==='https://hub.test/widgets/old.json') return new Response('original verified by Core');
    if(url==='/studio/items/install') {
      const body=JSON.parse(String(init?.body));
      assert.equal(body.mode,'upgrade'); assert.equal(body.itemID,item.id); assert.equal(body.expectedRevision,4);
      assert.equal(body.packageHash,hash); assert.equal(body.version,'1.0.0');
      return Response.json({...item,origin:{...item.origin,titles:{en:'Sticky Notes','zh-CN':'便签'}}});
    }
    throw new Error('Unexpected fetch '+url);
  }) as typeof fetch;
  const updated=await recoverInstalledWidgetTitles('token',item,'zh-CN',new AbortController().signal);
  assert.equal(updated.origin.titles['zh-CN'],'便签');
  assert.equal(requests.includes('https://hub.test/widgets/new.json'),false);
  matched=false; requests.length=0;
  assert.equal(await recoverInstalledWidgetTitles('token',item,'zh-CN',new AbortController().signal),null);
  assert.deepEqual(requests,[item.origin.registryURL],'removed original release must not cause a newer package download or write');
});
