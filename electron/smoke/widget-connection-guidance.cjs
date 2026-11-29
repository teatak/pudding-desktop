const assert = require('node:assert/strict');
const { webContents } = require('electron');
const { randomUUID } = require('node:crypto');

// The native host, real SDK and guest are exercised together. The API fixtures
// contain no real accounts; Core's resolution/error contracts have API tests.
module.exports = async ({ api, js, waitFor, click, check, screenshot, token }) => {
  const q = JSON.stringify;
  const create = async (name, code, manifest) => {
    let item=await api('/studio/items','POST',{kind:'widget',name});
    let draft=await api(`/studio/items/${item.id}/draft`,'POST',{});
    for(const [path,content] of Object.entries({'widget.json':JSON.stringify(manifest),'src/App.tsx':code}))
      draft=await api(`/studio/items/${item.id}/draft/file`,'PUT',{path,content,expectedDraftHash:draft.draftHash});
    item=await api(`/studio/items/${item.id}/draft/commit`,'POST',{expectedDraftHash:draft.draftHash,clientRequestID:randomUUID()});
    const build=await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
    assert.equal(build.ok,true,JSON.stringify(build.diagnostics));
    return api(`/studio/items/${item.id}/activate`,'POST',{revisionHash:item.headRevision,expectedRevision:item.revision});
  };
  const open = item => js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
  await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('en'))`);
  const manifest = { schemaVersion:1, sdkVersion:'1', entry:'src/App.tsx',
    sources:{ primary:{pluginID:'readiness-fixture',endpoint:'api'} },
    operations:{ read:{source:'primary',kind:'rest',effectHint:'read',inputSchema:{type:'object',properties:{},additionalProperties:false},request:{method:'GET',path:'/value'},result:{}} } };
  const item = await create('Connection guidance fixture', `import {useQuery} from '@tanstack/react-query';import {pudding} from '@pudding/widget';
    export default function App(){const query=useQuery({queryKey:['guidance'],queryFn:({signal})=>pudding.query<{value:string}>('read',{}, {signal}),retry:false});
    return <main><input id="retained" defaultValue="keep this draft"/><h1 id="content">{query.data?.data.value||'Reading…'}</h1><button id="read-again" onClick={()=>void query.refetch()}>Read again</button>{query.error?<p role="alert">{String(query.error)}</p>:null}</main>}`, manifest);
  const current = await api(`/studio/items/${item.id}`);
  await js(`(()=>{
    const original=window.fetch;window.__guidanceFetch=original;
    const state=window.__guidance={item:${q(current)},connections:[],reads:0,fail:false,installed:true,installs:0};
    const plugin={id:'readiness-fixture',name:'Fixture service',kind:'plugin',source:'installed',enabled:true,canUninstall:true,requiredMode:'work',auth:{required:true,methods:[{id:'basic',type:'basic'}]},endpoints:{api:{kind:'rest',url:'https://fixture.invalid'}}};
    const json=(value,status=200)=>Promise.resolve(Response.json(value,{status}));
    window.fetch=(input,options={})=>{
      const path=new URL(typeof input==='string'?input:input.url,location.href).pathname;
      if(path.endsWith('/plugins'))return json({plugins:state.installed?[plugin]:[]});
      if(path.endsWith('/plugins/install')){state.installs++;throw new Error('Widget must navigate to Plugins, not install packages')}
      if(path.endsWith('/plugin-connections'))return json({connections:state.connections});
      if(path.includes('/plugin-connections/')&&options.method==='PUT'){
        const body=JSON.parse(options.body);const connection={id:decodeURIComponent(path.split('/').pop()),pluginID:plugin.id,name:body.name,authType:'basic',tokenSet:false,username:body.username,updatedAt:new Date().toISOString()};
        state.connections=[connection];return json(connection);
      }
      if(path.endsWith('/studio/items/'+state.item.id))return json(state.item);
      if(path.endsWith('/studio/items/'+state.item.id+'/bindings')){const body=JSON.parse(options.body);state.item={...state.item,bindings:body.bindings,bindingVersion:state.item.bindingVersion+1,revision:state.item.revision+1};return json(state.item)}
      if(path.endsWith('/studio/items/'+state.item.id+'/queries/read')){
        state.reads++;return state.fail?json({error:'upstream_unavailable'},502):json({data:{value:'Loaded '+state.reads},requestID:'fixture',revisionHash:state.item.activeRevision,bindingVersion:state.item.bindingVersion,fetchedAt:new Date().toISOString()});
      }
      return original(input,options);
    };
  })()`);
  try {
    await open(item);
    await waitFor(()=>js(`!!document.querySelector('[data-widget-connection-state="connect"]')`),'missing connection shows centered guidance');
    assert.equal(await js(`window.__guidance.reads`),0);
    assert.equal(await js(`!!document.querySelector('webview[data-widget-guest^="${item.id}:"]')`),false,'business guest must not mount before setup');
    await screenshot('widget-connection-setup');
    await click('[data-widget-connection-state="connect"] button');
    await waitFor(()=>js(`!!document.querySelector('[role="dialog"] input[type="password"]')`),'shared connection form opens');
    await js(`(()=>{const dialog=document.querySelector('[role="dialog"]');const set=(label,value)=>{const target=[...dialog.querySelectorAll('label')].find(node=>node.textContent===label);const input=document.getElementById(target.htmlFor);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))};set('Username','fixture-user');set('Password','synthetic-password')})()`);
    await js(`([...document.querySelectorAll('[role="dialog"] button')].find(button=>button.textContent==='Connect')).click()`);
    const selector=`webview[data-widget-ready="true"][data-session-id="library"][data-widget-guest^="${item.id}:"]`;
    await waitFor(()=>js(`!!document.querySelector(${q(selector)})&&!document.querySelector('[data-widget-connection-state]')`),'saving connection automatically opens the widget');
    const guestID=await js(`document.querySelector(${q(selector)}).getWebContentsId()`), guest=webContents.fromId(guestID);
    await waitFor(()=>guest.executeJavaScript(`document.querySelector('#content')?.textContent==='Loaded 1'`),'first read loads');
    assert.equal(await js(`!!document.querySelector('[aria-label="Account readiness-fixture · primary"]')`),false,'one account needs no toolbar selector');
    check('missing connection blocks guest requests, opens the existing form and resumes automatically after save');
    await js(`window.__guidance.fail=true`);
    await guest.executeJavaScript(`document.querySelector('#retained').value='local value kept';document.querySelector('#read-again').click()`);
    await waitFor(()=>js(`!!document.querySelector('[data-widget-connection-state="network"][data-widget-connection-banner]')`),'runtime failure uses host strip');
    assert.equal(await guest.executeJavaScript(`document.querySelector('#content').textContent`),'Loaded 1');
    assert.equal(await guest.executeJavaScript(`!!document.querySelector('[role="alert"]')`),false,'host-owned failures do not leak into a duplicate business error panel');
    await waitFor(()=>js(`!document.getAnimations().some(animation=>animation.playState==='running'&&animation.effect?.target?.getClientRects().length)`),'connection dialog exit finishes before capture');
    await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    await screenshot('widget-connection-retry');
    await js(`window.__guidance.fail=false`);
    await click('[data-widget-connection-state="network"] button');
    await waitFor(()=>guest.executeJavaScript(`document.querySelector('#content').textContent==='Loaded 3'`),'retry resumes the same read');
    assert.equal(await js(`document.querySelector(${q(selector)}).getWebContentsId()`),guestID);
    assert.equal(await guest.executeJavaScript(`document.querySelector('#retained').value`),'local value kept');
    assert.equal(await js(`!!document.querySelector('[data-widget-connection-state]')`),false);
    check('runtime strip preserves loaded content and local input; retry resumes without replacing the native guest');
    await js(`(async()=>{window.__guidance.installed=false;const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['plugins'],exact:true})})()`);
    await waitFor(()=>js(`!!document.querySelector('[data-widget-connection-state="install"]')`),'removed plugin offers installation navigation');
    assert.match(await js(`document.querySelector('[data-widget-connection-state="install"]').textContent`),/install.*create a connection/i);
    await click('[data-widget-connection-state="install"] button');
    await waitFor(()=>js(`import('/src/main.tsx').then(({router})=>router.state.location.search.view==='plugins')`),'missing plugin opens Plugins page');
    assert.equal(await js(`window.__guidance.installs`),0);
    check('missing plugins navigate to the Plugins page; widget guidance never installs a package');
  } finally {
    await js(`window.fetch=window.__guidanceFetch;delete window.__guidanceFetch;delete window.__guidance`);
  }
};
