import test from 'node:test';
import assert from 'node:assert/strict';
import {createTestViteServer} from './vite-test-server.ts';
const server=await createTestViteServer();
const {parseHubIndex,hubSourceReference,catalogSourceIdentity}=await server.ssrLoadModule('/contracts/hub.mjs');
const {resolveCatalogURL}=await server.ssrLoadModule('/src/lib/hubIndex.ts');
const {fetchPluginRegistry,fetchPluginPackage,pluginSourceMatches,pluginRegistryIconURL}=await server.ssrLoadModule('/src/lib/pluginCatalog.ts');
const indexURL='https://community.test/index.json', sourceID='example/community';
const makeIndex=(url='https://packages.test/current/plugins/registry.json')=>({kind:'pudding.hub.index',schemaVersion:1,sources:[{id:sourceID,title:{en:'Community'},repository:'https://github.com/example/community',catalogs:[{type:'plugin',schemaVersion:2,url}]}]});
test('index accepts one catalog per type and rejects duplicate or unsafe records',()=>{
 assert.equal(parseHubIndex(makeIndex()).sources[0].id,sourceID);
 for(const mutate of [(v:any)=>v.sources.push(v.sources[0]),(v:any)=>v.sources[0].catalogs.push(v.sources[0].catalogs[0]),(v:any)=>v.sources[0].catalogs[0].url='http://unsafe.test/catalog.json',(v:any)=>v.sources[0].repository='https://user:secret@fixture.test/repo',(v:any)=>v.schemaVersion=99]){
  const value=makeIndex();mutate(value);assert.throws(()=>parseHubIndex(value));
 }
});
test('catalog moves retain identity and assets stay bound to the catalog snapshot',async()=>{
 const original=globalThis.fetch, ref=hubSourceReference(indexURL,sourceID);let catalogURL='https://packages.test/first/plugins/registry.json';const requests:string[]=[];
 const pkg=JSON.stringify({kind:'pudding.plugin.package',schema_version:1,plugin:{id:'sample',version:'1.0.0'},files:[]});
 try{
  globalThis.fetch=async(url,options)=>{
   requests.push(String(url));assert.equal(options?.credentials,'omit');assert.equal(options?.redirect,'error');
   if(String(url)===indexURL)return new Response(JSON.stringify(makeIndex(catalogURL)));
   if(String(url)===catalogURL)return new Response(JSON.stringify({kind:'pudding.plugin.registry',schema_version:2,items:[{id:'example/sample',name:'sample',version:'1.0.0',package:'./sample.json',icon:{svg:'./icon.svg'}}]}));
   if(String(url).endsWith('/sample.json'))return new Response(pkg);return new Response('not found',{status:404});
  };
  const first=(await fetchPluginRegistry(ref)).items[0];const installed={id:'sample',sourceURL:first.sourceURL};
  catalogURL='https://packages.test/second/plugins/registry.json';const next=(await fetchPluginRegistry(ref)).items[0];
  assert.equal(first.sourceURL,next.sourceURL);assert.ok(pluginSourceMatches(installed,next));
  assert.equal(pluginRegistryIconURL(first,ref),'https://packages.test/first/plugins/icon.svg?v=1.0.0');
  assert.equal(pluginRegistryIconURL(next,ref),'https://packages.test/second/plugins/icon.svg?v=1.0.0');
  const before=requests.length;assert.equal(await fetchPluginPackage(first,ref),pkg);assert.deepEqual(requests.slice(before),['https://packages.test/first/plugins/sample.json']);
  assert.equal(pluginSourceMatches(installed,{...next,sourceURL:hubSourceReference('https://other.test/index.json',sourceID)}),false);
 }finally{globalThis.fetch=original;}
});
test('unsupported catalog format does not silently select a legacy directory',async()=>{
 const original=globalThis.fetch;
 try{const index=makeIndex();index.sources[0].catalogs[0].schemaVersion=99;globalThis.fetch=async()=>new Response(JSON.stringify(index));await assert.rejects(resolveCatalogURL('plugin',hubSourceReference(indexURL,sourceID)),/Unsupported catalog format/);}finally{globalThis.fetch=original;}
});
test('official index references and distribution paths retain legacy install ownership',()=>{
 for(const type of ['widget','plugin']){const folder=type==='widget'?'widgets':'plugins';const old=`https://teatak.github.io/pudding-hub/${folder}/registry.json`;assert.equal(catalogSourceIdentity(type,hubSourceReference('https://teatak.github.io/pudding-hub/index.json','teatak/pudding-hub')),old);assert.equal(catalogSourceIdentity(type,`https://teatak.github.io/pudding-hub/extensions/${folder}/registry.json`),old);}
});
