import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {createTestViteServer} from './vite-test-server.ts';
const dom=new JSDOM('<!doctype html><body></body>',{url:'http://localhost'});
for(const name of ['window','document','navigator','HTMLElement','Element','Node'] as const)Object.defineProperty(globalThis,name,{configurable:true,value:dom.window[name]});
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
const server=await createTestViteServer();
const {HubSourcePicker}=await server.ssrLoadModule('/src/components/HubSourcePicker.tsx');
const {setLocale}=await server.ssrLoadModule('/src/i18n/index.ts');
after(()=>dom.window.close());
test('source picker discovers PR entries, keeps official source selected and adds a stable source reference',async()=>{
 const original=globalThis.fetch,query=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 const container=document.createElement('div');document.body.append(container);const root=createRoot(container);const added:string[]=[];
 try{
  globalThis.fetch=async()=>new Response(JSON.stringify({kind:'pudding.hub.index',schemaVersion:1,sources:[
   {id:'teatak/pudding-hub',title:{en:'Official'},repository:'https://github.com/teatak/pudding-hub',catalogs:[{type:'plugin',schemaVersion:2,url:'https://teatak.github.io/pudding-hub/extensions/plugins/registry.json'}]},
   {id:'sample/community',title:{en:'Community'},repository:'https://github.com/sample/community',catalogs:[{type:'plugin',schemaVersion:2,url:'https://community.test/catalog.json'}]}
  ]}));
  await act(async()=>root.render(createElement(QueryClientProvider,{client:query},createElement(HubSourcePicker,{type:'plugin',existingURLs:['https://teatak.github.io/pudding-hub/plugins/registry.json'],pending:false,onAdd:(url:string)=>added.push(url)}))));
  for(let i=0;i<30&&!container.querySelector('[data-hub-source-id="sample/community"]');i++)await act(async()=>{await new Promise(r=>setTimeout(r,10))});
  assert.ok(container.querySelector<HTMLButtonElement>('[data-hub-source-id="teatak/pudding-hub"] button')!.disabled);
  assert.equal(container.querySelector('[data-hub-source-id="sample/community"] a')!.getAttribute('href'),'https://github.com/sample/community');
  await act(async()=>container.querySelector<HTMLButtonElement>('[data-hub-source-id="sample/community"] button')!.click());
  assert.deepEqual(added,['https://teatak.github.io/pudding-hub/index.json?source=sample%2Fcommunity']);
  for(const locale of ['en','zh-CN','zh-TW'])await act(async()=>setLocale(locale));
 }finally{await act(async()=>root.unmount());query.clear();container.remove();globalThis.fetch=original;}
});
