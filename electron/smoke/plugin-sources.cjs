// Isolated renderer/API fixture: never reads or writes the user's daemon or plugins.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const repo = path.resolve(__dirname, '../..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-plugin-sources-'));
app.setPath('userData', path.join(output, 'user-data'));
const official = 'https://official.test/plugins/registry.json';
const third = 'https://third.test/library/registry.json';
const rival = 'https://rival.test/plugins/registry.json';
let sources = [{ id: 'official', url: official, official: true }];
let installed = [], installs = [], downloads = [], version = '1.0.0', broken = false;
let vite, window;
const errors = [];
const evaluate = (source) => window.webContents.executeJavaScript(source, true);
const pkg = (version) => JSON.stringify({ kind:'pudding.plugin.package', schema_version:1,
  plugin:{id:'example',version}, files:[{path:'plugin.yaml',content:`id: example\nname: Example\nversion: ${version}\n`}] });
const release = (version) => ({ version, package:`./releases/${version}/package.json`, package_sha256:createHash('sha256').update(pkg(version)).digest('hex') });
function catalog(url) {
  return { kind:'pudding.plugin.registry',schema_version:1,title:{'zh-CN':url===official?'Pudding 官方':url===third?'第三方插件库':'同名插件库'},
    items:[{id:'external/example',name:'example',title:{'zh-CN':url===official?'官方示例':url===third?'第三方示例':'同名示例'},description:{'zh-CN':'用于验证第三方插件安装和更新的示例插件。较长的说明应独立换行，不能挤占标题和操作按钮所在行的可用空间。'},tags:['fixture-tag','fixture-category'],releases:[release('0.9.0'),release(url===third?version:'9.0.0')]}] };
}
async function run() {
  const { createServer } = await import(pathToFileURL(path.join(repo,'web/node_modules/vite/dist/node/index.js')));
  vite = await createServer({root:path.join(repo,'web'),cacheDir:path.join(output,'vite-cache'),logLevel:'error',
    define:{'import.meta.env.VITE_PUDDING_PLUGIN_REGISTRY_URL':JSON.stringify(official)},
    server:{host:'127.0.0.1',port:0,watch:null,hmr:false,ws:false},
    plugins:[{name:'plugin-sources-fixture',
      resolveId(id){if(id==='/__fixture.js')return '\0plugin-sources-fixture';},
      load(id){if(id!=='\0plugin-sources-fixture')return; return `
        import React from 'react'; import {createRoot} from 'react-dom/client';
        import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
        import {createRootRoute,createRoute,createRouter,createMemoryHistory,RouterProvider} from '@tanstack/react-router';
        import {AppTooltipProvider as TooltipProvider} from '/src/components/AppTooltip.tsx';
        import {PluginsPane} from '/src/components/PluginsPane.tsx';
        import {setLocale} from '/src/i18n/index.ts'; import {applyTheme} from '/src/theme/theme.ts';
        import '/src/styles.css';
        const fetchOriginal=window.fetch.bind(window);
        window.fetch=(input,options)=>{const url=String(input);return fetchOriginal(url.startsWith('https://')?'/__download?url='+encodeURIComponent(url):input,options);};
        const h=React.createElement,client=new QueryClient({defaultOptions:{queries:{retry:false}}});
        setLocale('zh-CN');applyTheme('light');
        function Fixture(){return h('div',{style:{display:'flex',height:'100vh'}},
          h(PluginsPane,{token:'fixture'}));}
        const root=createRootRoute({component:Fixture});
        const index=createRoute({getParentRoute:()=>root,path:'/',validateSearch:s=>s});
        const router=createRouter({routeTree:root.addChildren([index]),history:createMemoryHistory({initialEntries:['/?view=plugins']})});
        window.fixture={client,router};
        createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client},h(TooltipProvider,null,h(RouterProvider,{router}))));
      `;},
      configureServer(server){server.middlewares.use(async(req,res,next)=>{
        const url=new URL(req.url,'http://localhost');
        const reply=(data,status=200)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
        if(url.pathname==='/__download'){
          const target=new URL(url.searchParams.get('url'));downloads.push(target.href);
          if(broken && target.hostname==='third.test')return reply({error:'offline'},503);
          if(target.pathname.endsWith('registry.json'))return reply(catalog(target.href));
          const match=/\/releases\/([^/]+)\/package.json$/.exec(target.pathname);
          if(match){res.setHeader('Content-Type','application/json');return res.end(pkg(match[1]));}
          return reply({},404);
        }
        if(url.pathname==='/settings')return reply({settings:{}});
        if(url.pathname==='/plugin-connections')return reply({connections:[]});
        if(url.pathname==='/plugins' && req.method==='GET')return reply({plugins:installed});
        if(url.pathname==='/plugins/sources' && req.method==='GET')return reply({sources});
        if(url.pathname.startsWith('/plugins/sources/') && req.method==='DELETE'){
          const id=url.pathname.split('/').pop(); assert.notEqual(id,'official');sources=sources.filter(s=>s.id!==id);return reply({removed:id});
        }
        if(req.method==='POST' && ['/plugins/sources','/plugins/install'].includes(url.pathname)){
          let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
          if(url.pathname==='/plugins/sources'){
            let source=sources.find(s=>s.url===body.url);
            if(!source){source={id:body.url===third?'third':'rival',url:body.url,official:false};sources.push(source);}
            return reply(source);
          }
          installs.push(body);
          const data=JSON.parse(body.packageJSON);
          assert.equal(body.pluginID,data.plugin.id);assert.equal(body.pluginVersion,data.plugin.version);
          const plugin={id:body.pluginID,name:'Example',version:body.pluginVersion,sourceURL:body.sourceURL,
            packageSHA256:body.packageSHA256,source:'installed',kind:'plugin',enabled:true,canUninstall:true,requiredMode:'chat'};
          installed=[plugin];return reply(plugin);
        }
        if(url.pathname==='/__fixture'){
          res.setHeader('Content-Type','text/html');return res.end(await server.transformIndexHtml('/__fixture','<!doctype html><html><body><div id="root"></div><script type="module" src="/__fixture.js"></script></body></html>'));
        }
        next();
      });},
    }],
  });
  await vite.listen();
  window=new BrowserWindow({width:1180,height:860,show:true,webPreferences:{backgroundThrottling:false}});
  window.webContents.on('console-message',details=>{if(details.level==='error' && !details.message.includes('503'))errors.push(details.message);});
  const url='http://127.0.0.1:'+vite.httpServer.address().port+'/__fixture';
  await window.loadURL(url);
  await waitFor(`document.querySelector('[data-plugins-sources]') && document.querySelector('[data-plugins-catalog]')`);
  await click('[data-plugins-catalog]');
  await waitFor(`document.querySelector('[data-plugin-catalog-source=official]')?.textContent.includes('官方示例')`);
  fs.writeFileSync(path.join(output,'catalog-header.png'),(await window.webContents.capturePage()).toPNG());
  await addSource(third);
  await waitFor(`document.querySelector('[data-plugin-catalog-source=third]')?.textContent.includes('第三方示例')`);
  await waitFor(`!document.querySelector('[role=dialog]')`);
  await click('[data-plugin-catalog-source=third] [data-plugin-catalog-item] button:first-child');
  await checkDetailMetadata('available');
  await click('[data-section-back]');
  await waitFor(`document.querySelector('[data-plugins-catalog]')?.dataset.state==='active'`);
  await click('[data-plugin-catalog-source=third] button:last-child');
  await waitFor(`window.fixture.client.getQueryData(['plugins'])?.plugins?.some(p=>p.id==='example')`);
  await click('[data-plugins-tab="installed"]');
  await waitFor(`document.querySelector('[data-plugins-item=example]')`);
  assert.equal(installs[0].sourceURL,third);assert.equal(installs[0].pluginVersion,'1.0.0');
  await click('[data-plugins-catalog]');
  await waitFor(`document.querySelector('[data-plugins-catalog]')?.dataset.state==='active'`);
  // Installed status and padding are part of the same detail target; no second action.
  await click('[data-plugin-catalog-source=third] [data-status-tone]');
  await waitFor(`window.fixture.router.state.location.search.plugin==='example'`);
  await checkDetailMetadata('installed');
  await click('[data-section-back]');
  await waitFor(`document.querySelector('[data-plugins-catalog]')?.dataset.state==='active'`);
  await click('[data-plugin-catalog-source=third] [data-plugin-catalog-item] section', true);
  await waitFor(`window.fixture.router.state.location.search.plugin==='example'`);
  await click('[data-section-back]');
  await waitFor(`document.querySelector('[data-plugins-catalog]')?.dataset.state==='active'`);
  const setSearch = value => evaluate(`(()=>{const e=document.querySelector('[data-plugin-catalog-search]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await setSearch('no-such-plugin-id');
  await waitFor(`document.querySelectorAll('[data-plugin-catalog-item]').length===0`);
  await setSearch('example');
  await waitFor(`document.querySelectorAll('[data-plugin-catalog-item]').length===2`);
  await click('[data-plugins-tab="installed"]');
  await waitFor(`document.querySelector('[data-plugins-item=example]')`);
  await click('[data-plugins-catalog]');
  await waitFor(`document.querySelector('[data-plugins-catalog]')?.dataset.state==='active'`);
  await click('[data-plugin-catalog-search]');
  await waitFor(`document.activeElement===document.querySelector('[data-plugin-catalog-search]')`);
  for (const type of ['keyDown','keyUp']) window.webContents.sendInputEvent({type,keyCode:'Escape'});
  await waitFor(`document.querySelector('[data-plugin-catalog-search]').value==='' && document.querySelectorAll('[data-plugin-catalog-item]').length===2`);
  assert.equal(await evaluate(`document.activeElement===document.querySelector('[data-plugin-catalog-search]')`),true,'Escape clears the filter without losing input focus');
  await setSearch('no-such-plugin-id');
  await waitFor(`document.querySelectorAll('[data-plugin-catalog-item]').length===0`);
  await click('[data-plugin-catalog-search] ~ [data-align="inline-end"] button');
  await waitFor(`document.querySelector('[data-plugin-catalog-search]').value==='' && document.querySelectorAll('[data-plugin-catalog-item]').length===2`);
  assert.equal(await evaluate(`document.activeElement===document.querySelector('[data-plugin-catalog-search]')`),true,'clear button restores input focus and results');
  for (const [width, height, theme] of [[1500,860,'light'],[1180,860,'light'],[900,680,'dark']]) {
    window.setContentSize(width,height);
    await evaluate(`import('/src/theme/theme.ts').then(m=>m.applyTheme('${theme}'))`);
    await waitFor(`document.documentElement.scrollWidth<=innerWidth`);
    await evaluate(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
    await evaluate(`Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))`);
    const bounds=await evaluate(`(()=>{const item=document.querySelector('[data-plugin-catalog-item]'),r=item.getBoundingClientRect();return {width:r.width,available:item.parentElement.getBoundingClientRect().width,right:r.right,viewport:innerWidth}})()`);
    assert.ok(bounds.right<=bounds.viewport && bounds.width>300,JSON.stringify(bounds));
    assert.ok(bounds.available>=880 ? bounds.width<bounds.available*0.6 : Math.abs(bounds.width-bounds.available)<1,JSON.stringify(bounds));
    const identity=await evaluate(`(()=>{const title=document.querySelector('[data-plugin-catalog-item] h3'),version=title.nextElementSibling;return {title:title.getBoundingClientRect().toJSON(),version:version.getBoundingClientRect().toJSON()}})()`);
    assert.ok(identity.version.left>=identity.title.right && identity.version.top<identity.title.bottom && identity.version.bottom>identity.title.top,'short plugin names and versions fit on one line: '+JSON.stringify(identity));
    const header=await evaluate(`(()=>{const input=document.querySelector('[data-plugin-catalog-search]'), title=input.closest('header').querySelector('h2'), action=document.querySelector('[data-plugins-add-mcp]');const box=e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,right:r.right,width:r.width}};return {input:box(input),title:box(title),action:box(action)}})()`);
    if(width>=1180) assert.ok(header.input.top<header.title.bottom && header.action.top<header.title.bottom,'available header space keeps search and actions beside the title: '+JSON.stringify(header));
    assert.ok(header.action.right<=width && header.input.right<=width,JSON.stringify(header));
    fs.writeFileSync(path.join(output,`catalog-${theme}-${width}.png`),(await window.webContents.capturePage()).toPNG());
  }
  window.setContentSize(1180,860);
  await evaluate(`import('/src/theme/theme.ts').then(m=>m.applyTheme('light'))`);
  await checkPluginTitleTooltips();
  version='2.0.0';await refresh();
  await waitFor(`document.querySelector('[data-plugin-catalog-source=third]')?.textContent.includes('2.0.0')`);
  await waitFor(`document.querySelector('[data-plugins-catalog] [data-update-dot]')&&document.querySelector('[data-plugins-tab="installed"] [data-update-dot]')&&document.querySelector('[data-plugin-catalog-source=third] [data-update-dot]')`);
  await click('[data-plugins-tab="installed"]');
  await waitFor(`document.querySelector('[data-plugins-item=example] [data-update-dot]')`);
  await click('[data-plugins-catalog]');
  assert.equal(await evaluate(`!!document.querySelector('[data-plugin-catalog-source=official] [data-update-dot]')`),false);
  await click('[data-plugin-catalog-source=third] button:first-child');
  await waitFor(`document.querySelector('main')?.textContent.includes('v2.0.0')`);
  assert.equal(await evaluate(`!!document.querySelector('main [role="combobox"]')`),false,'plugin details offer the latest version without a historical version selector');
  await clickText('升级');
  await waitFor(`window.fixture.client.getQueryData(['plugins'])?.plugins?.some(p=>p.version==='2.0.0') && window.fixture.router.state.location.search.plugin==='example'`);
  assert.equal(installs[1].sourceURL,third);assert.equal(installs[1].pluginVersion,'2.0.0');
  await click('[data-section-back]');
  await waitFor(`!document.querySelector('[data-plugins-catalog] [data-update-dot]')&&!document.querySelector('[data-plugins-tab="installed"] [data-update-dot]')`);
  await click('[data-plugins-tab="installed"]');
  await waitFor(`document.querySelector('[data-plugins-item=example]') && !document.querySelector('[data-plugins-item=example] [data-update-dot]')`);
  await click('[data-plugins-catalog]');await addSource(rival);
  await waitFor(`document.querySelector('[data-plugin-catalog-source=rival]')?.textContent.includes('已从其他来源安装')`);
  assert.equal(await evaluate(`document.querySelector('[data-plugin-catalog-source=rival] button:last-child').disabled`),true);
  await click('[data-plugin-catalog-source=rival] button:last-child');
  assert.equal(await evaluate(`window.fixture.router.state.location.search.catalogPlugin`),undefined,'a disabled installation action does not open detail');
  assert.equal(await evaluate(`!!document.querySelector('[data-plugin-catalog-source=rival] [data-update-dot]')`),false);
  version='3.0.0';await refresh();
  await waitFor(`document.querySelector('[data-plugin-catalog-source=third]')?.textContent.includes('3.0.0')`);
  await evaluate(`document.querySelector('[data-plugins-update-all]').click()`);
  await waitFor(`window.fixture.client.getQueryData(['plugins'])?.plugins?.some(p=>p.version==='3.0.0')`);
  await waitFor(`!document.querySelector('[data-plugins-catalog] [data-update-dot]')&&!document.querySelector('[data-plugin-catalog-source=third] [data-update-dot]')`);
  assert.equal(installs.length,3);assert.ok(installs.every(i=>i.sourceURL===third));
  // Reload remounts the whole UI and fetches persisted source fixtures again.
  await window.reload();await waitFor(`document.querySelector('[data-plugins-item=example]')`);
  await click('[data-plugins-catalog]');await waitFor(`document.querySelector('[data-plugin-catalog-source=third]')`);
  broken=true;await refresh();
  await waitFor(`document.querySelector('[data-plugin-catalog-source=third]')?.textContent.includes('无法连接插件库')`);
  assert.ok(await evaluate(`document.querySelector('[data-plugin-catalog-source=rival]')?.textContent.includes('同名示例')`));
  await click('[data-plugins-tab="installed"]');
  await waitFor(`Boolean(document.querySelector('[data-plugins-item=example]'))`);
  broken=false;
  await click('[data-plugins-sources]');
  await waitFor(`document.querySelector('[data-plugin-source=third]')`);
  assert.equal(await evaluate(`document.querySelectorAll('[data-plugin-source=official] [data-plugin-source-remove]').length`),0);
  await evaluate(`Promise.all(document.getAnimations().filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{})))`);
  fs.writeFileSync(path.join(output,'sources.png'),(await window.webContents.capturePage()).toPNG());
  await click('[data-plugin-source-remove=third]');await click('[data-plugin-source-remove-confirm]');
  await waitFor(`!document.querySelector('[data-plugin-source=third]') && !document.querySelector('[role=alertdialog]')`);
  assert.equal(installed[0].version,'3.0.0');assert.equal(installed[0].sourceURL,third);
  await window.reload();await waitFor(`document.querySelector('[data-plugins-item=example]')`);
  assert.ok(await evaluate(`Boolean(document.querySelector('[data-plugins-item=example]'))`));
  await click('[data-plugins-catalog]');await waitFor(`document.querySelector('[data-plugin-catalog-source=rival]')`);
  assert.equal(await evaluate(`Boolean(document.querySelector('[data-plugin-catalog-source=third]'))`),false);
  assert.ok(downloads.some(u=>u.startsWith('https://third.test/library/releases/2.0.0/package.json')));
  assert.ok(!downloads.some(u=>u.startsWith('https://rival.test/plugins/releases/')));
  assert.ok(!downloads.some(u=>u.startsWith('https://official.test/plugins/releases/')));
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,installs:installs.map(i=>[i.sourceURL,i.pluginVersion]),output}));
}
async function waitFor(source){for(let i=0;i<200;i++){if(await evaluate(source))return;await new Promise(r=>setTimeout(r,50));}throw new Error('Timed out: '+source+'\n'+await evaluate('document.body.innerText'));}
async function checkDetailMetadata(kind) {
  await waitFor(`document.querySelector('main header h2')`);
  for(const [width,theme] of [[1180,'light'],[760,'dark']]) {
    window.setContentSize(width,860);
    await evaluate(`import('/src/theme/theme.ts').then(m=>m.applyTheme('${theme}'))`);
    await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    await evaluate(`Promise.all(document.getAnimations().filter(animation=>animation.effect?.getComputedTiming().endTime!==Infinity).map(animation=>animation.finished.catch(()=>{})))`);
    const layout=await evaluate(`(()=>{const title=document.querySelector('main header h2'),badges=[...title.parentElement.querySelectorAll('[data-slot="badge"]')],rect=el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}};return {title:rect(title),badges:badges.map(rect),text:badges.map(el=>el.textContent).join(' '),overflow:document.querySelector('main').scrollWidth-document.querySelector('main').clientWidth}})()`);
    assert.ok(layout.overflow<=1 && layout.badges.length>0,JSON.stringify(layout));
    for(const badge of layout.badges) {
      assert.ok(badge.left>=layout.title.left && badge.right<=width,JSON.stringify(layout));
      if(width===1180)assert.ok(badge.left>=layout.title.right && badge.top<layout.title.bottom && badge.bottom>layout.title.top,kind+' metadata fits beside the title: '+JSON.stringify(layout));
    }
    for(const value of ['v1.0.0','fixture-tag','fixture-category']) {
      assert.ok(layout.text.includes(value),kind+' metadata retains '+value);
    }
    if(width===1180) {
      const action=await evaluate(`document.querySelector('main header button').getBoundingClientRect().toJSON()`);
      assert.ok(action.top<layout.title.bottom && action.bottom>layout.title.top,kind+' long descriptions do not push actions below the title: '+JSON.stringify({title:layout.title,action}));
    }
    fs.writeFileSync(path.join(output,kind+'-detail-'+theme+'.png'),(await window.webContents.capturePage()).toPNG());
  }
  window.setContentSize(1180,860);
  await evaluate(`import('/src/theme/theme.ts').then(m=>m.applyTheme('light'))`);
}
async function checkPluginTitleTooltips() {
  const selector='[data-plugin-catalog-source=third] [data-plugin-catalog-item] button:first-child';
  const title='Plugin with a deliberately long name to verify the full title remains available without expanding the catalog card';
  await evaluate(`window.__catalogBeforeTitles=window.fixture.client.getQueriesData({queryKey:['plugins','catalog']});window.fixture.client.setQueriesData({queryKey:['plugins','catalog']},data=>data?.items?{...data,items:data.items.map(item=>({...item,title:{'zh-CN':${JSON.stringify(title)}}}))}:data)`);
  await waitFor(`document.querySelector('${selector} h3')?.textContent===${JSON.stringify(title)}`);
  window.setContentSize(900,760);
  for(const theme of ['light','dark']) {
    await evaluate(`import('/src/theme/theme.ts').then(m=>m.applyTheme('${theme}'));document.activeElement?.blur()`);
    window.webContents.sendInputEvent({type:'mouseMove',x:880,y:700});
    await waitFor(`!document.querySelector('[role=tooltip]')`);
    const point=await evaluate(`(()=>{const el=document.querySelector('${selector}');el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    window.webContents.sendInputEvent({type:'mouseMove',...point});
    await waitFor(`document.querySelector('[role=tooltip]')?.textContent===${JSON.stringify(title)}`);
    assert.ok(await evaluate(`(()=>{const version=document.querySelector('${selector} h3').nextElementSibling.firstElementChild;return version.scrollWidth<=version.clientWidth+1})()`),'long plugin names preserve the visible version');
    await evaluate(`Promise.all(document.getAnimations().filter(animation=>animation.effect?.getComputedTiming().endTime!==Infinity).map(animation=>animation.finished.catch(()=>{})))`);
    assert.ok(await evaluate(`(()=>{const r=document.querySelector('[data-slot="tooltip-content"]').getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight})()`),'plugin name tooltip stays inside the window');
    fs.writeFileSync(path.join(output,'plugin-title-'+theme+'.png'),(await window.webContents.capturePage()).toPNG());
    window.webContents.sendInputEvent({type:'mouseMove',x:880,y:700});
    await waitFor(`!document.querySelector('[role=tooltip]')`);
    app.focus({steal:true});window.focus();
    await waitFor(`document.hasFocus()`);
    await evaluate(`document.activeElement?.blur();document.querySelector('${selector}').focus()`);
    assert.ok(await evaluate(`document.activeElement===document.querySelector('${selector}')`));
    await waitFor(`document.querySelector('[role=tooltip]')?.textContent===${JSON.stringify(title)}`);
    for(const type of ['keyDown','keyUp'])window.webContents.sendInputEvent({type,keyCode:'Escape'});
    await waitFor(`!document.querySelector('[role=tooltip]')`);
  }
  const height=await evaluate(`document.querySelector('${selector}').closest('section').getBoundingClientRect().height`);
  await evaluate(`for(const [key,data] of window.__catalogBeforeTitles)window.fixture.client.setQueryData(key,data)`);
  await waitFor(`document.querySelector('${selector} h3')?.textContent!==${JSON.stringify(title)}`);
  assert.equal(await evaluate(`document.querySelector('${selector}').closest('section').getBoundingClientRect().height`),height);
  await evaluate(`document.activeElement?.blur();document.querySelector('${selector}').focus()`);
  await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal(await evaluate(`Boolean(document.querySelector('[role=tooltip]'))`),false,'untruncated plugin names do not show a tooltip');
  await click(selector);
  await waitFor(`window.fixture.router.state.location.search.plugin==='example'`);
  await click('[data-section-back]');
  window.setContentSize(1180,860);
  await evaluate(`import('/src/theme/theme.ts').then(m=>m.applyTheme('light'))`);
  console.log('PASS installed/available detail metadata and truncation-only plugin title tooltips in both themes');
}
async function click(selector, padding=false){
  await waitFor(`document.querySelector(${JSON.stringify(selector)})`);
  const point=await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return {x:Math.round(r.x+${padding ? 2 : 'r.width/2'}),y:Math.round(r.y+r.height/2)}})()`);
  for(const type of ['mouseDown','mouseUp'])window.webContents.sendInputEvent({type,...point,button:'left',clickCount:1});
}
async function clickText(text){await waitFor(`Array.from(document.querySelectorAll('main button')).some(b=>b.textContent.includes(${JSON.stringify(text)}))`);await evaluate(`Array.from(document.querySelectorAll('main button')).find(b=>b.textContent.includes(${JSON.stringify(text)})).click()`);}
async function addSource(url){await click('[data-plugins-sources]');await waitFor(`document.querySelector('[data-plugin-source-url]')`);await evaluate(`(()=>{const input=document.querySelector('[data-plugin-source-url]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(url)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await click('[data-plugin-source-add]');}
async function refresh(){if(await evaluate(`document.querySelector('[data-plugins-catalog]')?.dataset.state!=='active'`))await click('[data-plugins-catalog]');await evaluate(`window.fixture.client.invalidateQueries({queryKey:['plugins','catalog']})`);}
const timeout=setTimeout(()=>{console.error('Plugin sources smoke timed out');app.exit(1);},90000);
app.whenReady().then(run).then(()=>finish(0),error=>{console.error(error);return finish(1);});
async function finish(code){clearTimeout(timeout);console.log('REPORT '+output);window?.destroy();await vite?.close();app.exit(code);}
