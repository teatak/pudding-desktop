// Source Electron/Vite with isolated API fixtures; no daemon or installed plugin writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const repo = path.resolve(__dirname, '../..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-plugin-names-'));
app.setPath('userData', path.join(output, 'user-data'));
let vite, window, catalogResponse, catalogRequests = 0;
const errors = [];
const evaluate = source => window.webContents.executeJavaScript(source, true);
const plugins = [
  ['browser', 'Browser'], ['skill-authoring', 'Skill Authoring'], ['plugin-authoring', 'Plugin Authoring'],
  ['capture', 'Image Capture'], ['computer-use', 'Computer Use'], ['widget-authoring', 'Widget Authoring'],
].map(([id, name]) => ({ id, name, kind: 'plugin', source: 'builtin', enabled: true, canUninstall: false, requiredMode: 'chat' }));
for (const [id, name, skillName, description] of [
  ['studio', 'Studio', 'Studio', 'Read and edit shared Studio documents and tables.'],
  ['widget-interaction', 'Widget Interaction', 'Widget interaction', 'Discover session-authorized widget targets, observe and interact.'],
]) {
  plugins.push({ id, name, kind: 'plugin', source: 'builtin', enabled: true, canUninstall: false, requiredMode: 'chat',
    skills: [{ id, name: skillName, description, path: 'skills/'+id+'/SKILL.md', content: '# '+skillName }] });
}
plugins.push({ id: 'feishu', name: 'Feishu', kind: 'plugin', source: 'installed', enabled: true, canUninstall: true, version: '1.0.0', requiredMode: 'chat' },
  { id: 'custom', name: 'My private plugin', kind: 'plugin', source: 'installed', enabled: true, canUninstall: true, requiredMode: 'chat' },
  { id: 'github', name: 'GitHub', kind: 'plugin', source: 'installed', enabled: true, canUninstall: true, requiredMode: 'chat' });
// The fixture serves the two plugin endpoints the actions reach: enable/disable and the refetch after it.
const catalogURL = 'https://official.test/plugins/registry.json';
plugins.find(plugin => plugin.id === 'feishu').sourceURL = catalogURL;
const enabledRequests = [];
const catalog = { items: [{ id: 'official/feishu', name: 'feishu', version: '1.0.0', package: '/unused-package.json',
  title: { 'zh-CN': '飞书', 'zh-TW': '飛書', en: 'Feishu' },
  description: { 'zh-CN': '读取飞书文档', 'zh-TW': '讀取飛書文件', en: 'Read Feishu documents' } }] };

async function run() {
  assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  const { createServer } = await import(pathToFileURL(path.join(repo, 'web/node_modules/vite/dist/node/index.js')));
  vite = await createServer({
    root: path.join(repo, 'web'), cacheDir: path.join(output, 'vite-cache'), logLevel: 'error',
    define: { 'import.meta.env.VITE_PUDDING_PLUGIN_REGISTRY_URL': JSON.stringify(catalogURL) },
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false, ws: false },
    plugins: [{ name: 'plugin-names-fixture',
      resolveId(id) { if (id === '/__plugin_names.js') return '\0plugin-names-fixture'; },
      load(id) {
        if (id !== '\0plugin-names-fixture') return;
        return `
          import React from 'react'; import {createRoot} from 'react-dom/client';
          import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
          import {createRootRoute, createRoute, createRouter, createMemoryHistory, RouterProvider} from '@tanstack/react-router';
          import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
          import {PluginsPane} from '/src/components/PluginsPane.tsx';
          import {SessionPluginsControl} from '/src/components/SessionPluginsControl.tsx';
          import {ComposerMentionMenu} from '/src/components/ComposerMentionMenu.tsx';
          import {buildComposerMentionReferences} from '/src/components/composerMentionData.ts';
          import {filterComposerMentionReferences} from '/src/components/composerMentionReferences.ts';
          import {usePluginCatalog} from '/src/hooks/usePluginCatalog.ts';
          import {queryKeys} from '/src/api/queryKeys.ts';
          import {setLocale, useI18n} from '/src/i18n/index.ts';
          import {applyTheme} from '/src/theme/theme.ts';
          import '/src/styles.css';
          const fetchOriginal = window.fetch.bind(window);
          window.fetch = (input, options) => fetchOriginal(String(input) === ${JSON.stringify(catalogURL)} ? '/__catalog' : input, options);
          const h = React.createElement, plugins = ${JSON.stringify(plugins)};
          const client = new QueryClient({defaultOptions:{queries:{staleTime:Infinity,retry:false}}});
          client.setQueryData(queryKeys.plugins(), {plugins});
          client.setQueryData(queryKeys.settings(), {settings:{}});
          client.setQueryData(queryKeys.pluginConnections(), {connections:[]});
          setLocale('zh-CN'); applyTheme('light'); window.setTheme = applyTheme;
          function Fixture() {
            const {locale,t} = useI18n();
            const catalog = usePluginCatalog();
            const [query,setQuery] = React.useState('plugin'); window.setQuery = setQuery;
            const refs = buildComposerMentionReferences({plugins,skills:[{id:'notes',name:'Notes',description:'Personal notes'}],catalogPlugins:catalog.data?.items,locale,t,token:''});
            const filtered = filterComposerMentionReferences(refs,query);
            // Installed plugins are listed inside PluginsPane's "installed" group.
            window.installedNames = () => [...document.querySelectorAll('[data-plugins-pane] [data-plugins-group="installed"] [data-plugins-item]')]
              .map(item => item.querySelector('.truncate'))
              .filter(Boolean);
            return h(React.Fragment,null,
              h('nav',{style:{padding:16}},['zh-CN','zh-TW','en'].map(value=>h('button',{key:value,'data-locale':value,
                style:{marginRight:16,padding:8,border:'1px solid #888'},onClick:()=>setLocale(value)},value))),
              h('div',{style:{display:'grid',gridTemplateColumns:'minmax(0,1fr) 320px',gap:20}},
                h('div',{'data-plugins-pane':'',style:{display:'flex',height:720,minWidth:0}},h(PluginsPane,{token:''})),
                h('div',{style:{paddingRight:24}},
                  h(SessionPluginsControl,{session:{id:'names-fixture',loadedPluginIDs:['feishu','custom','github']},token:''}),
                  h('div',{style:{position:'relative',marginTop:430}},
                    h(ComposerMentionMenu,{references:filtered,query,selectedIndex:0,onHover:()=>{},onSelect:ref=>{window.selectedReference=ref;}})))))
          }
          const root = createRootRoute({component:Fixture});
          const index = createRoute({getParentRoute:()=>root,path:'/',validateSearch:search=>search});
          const router = createRouter({routeTree:root.addChildren([index]),history:createMemoryHistory({initialEntries:['/?view=plugins']})});
          createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client},h(TooltipProvider,null,h(RouterProvider,{router}))));
        `;
      },
      configureServer(server) {
        // The first catalog request is held so the test can answer it late; refetches after that (a plugin toggle
        // invalidates every ["plugins", ...] query) are answered at once.
        server.middlewares.use('/__catalog', (_req,res)=>{
          catalogRequests++;
          if (!catalogResponse) { catalogResponse=res; return; }
          res.setHeader('Content-Type','application/json'); res.end(JSON.stringify(catalog));
        });
        server.middlewares.use('/plugins', (req,res,next)=>{
          if (req.method === 'GET' && req.url === '/sources') { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({sources:[{id:'official',url:'https://teatak.github.io/pudding-hub/plugins/registry.json',official:true}]})); return; }
          const enabled = /^\/([^/]+)\/enabled$/.exec(req.url);
          if (req.method==='GET' && req.url==='/') {
            res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({plugins})); return;
          }
          if (req.method!=='PUT' || !enabled) return next();
          let body=''; req.on('data',chunk=>{body+=chunk;}); req.on('end',()=>{
            const target = plugins.find(item=>item.id===decodeURIComponent(enabled[1]));
            target.enabled = JSON.parse(body).enabled; enabledRequests.push([target.id,target.enabled]);
            res.setHeader('Content-Type','application/json'); res.end(JSON.stringify(target));
          });
        });
        server.middlewares.use('/__plugin-names', async (_req,res,next)=>{
          try {
            res.setHeader('Content-Type','text/html');
            res.end(await server.transformIndexHtml('/__plugin-names','<!doctype html><html><body><div id="root"></div><script type="module" src="/__plugin_names.js"></script></body></html>'));
          } catch(error) {next(error);}
        });
      },
    }],
  });
  await vite.listen();
  window = new BrowserWindow({width:1200,height:900,show:false,webPreferences:{backgroundThrottling:false}});
  window.webContents.on('console-message', details=>{if(details.level==='error') errors.push(details.message);});
  await window.loadURL('http://127.0.0.1:'+vite.httpServer.address().port+'/__plugin-names');
  await waitFor(`typeof window.setQuery === 'function' && document.querySelector('[role=option]')`);
  await waitFor(`Array.from(window.installedNames() || []).some(name=>name.textContent.includes('Feishu'))`);
  assert.ok(catalogResponse, 'shared catalog request started');
  await click('[data-locale=en]');
  await click('[data-locale=zh-TW]');
  catalogResponse.setHeader('Content-Type','application/json'); catalogResponse.end(JSON.stringify(catalog));
  await expectNames('飛書', '瀏覽器');
  for (const [locale,name,browser,theme] of [['zh-CN','飞书','浏览器','light'],['en','Feishu','Browser','light'],['zh-TW','飛書','瀏覽器','dark']]) {
    await click('[data-locale="'+locale+'"]'); await evaluate('window.setTheme('+JSON.stringify(theme)+')');
    await expectNames(name,browser);
    assert.equal(catalogRequests,1,'menu, installed list, and session plugins share one language-neutral catalog request');
    await capture(locale);
  }
  const skillNames = {
    'zh-CN': ['内容库', '小组件交互'],
    'zh-TW': ['內容庫', '小工具互動'],
    en: ['Content Library', 'Widget Interaction'],
  };
  for (const [locale,names] of Object.entries(skillNames)) {
    await click('[data-locale="'+locale+'"]');
    await evaluate(`window.setQuery('skill/')`);
    await waitFor(`JSON.stringify([...document.querySelectorAll('[role=option]')].map(item=>item.textContent))==='["Notes"]'`);
    await click('[role=option]');
    assert.equal(await evaluate('window.selectedReference.insertText'),'@skill/notes(Notes)');
    await capture('standalone-skill-'+locale);
    for (const [index,id] of ['studio','widget-interaction'].entries()) {
      await click('[data-plugins-item="'+id+'"]');
      const selector = '[data-plugins-pane] button:has([data-slot="item-title"])';
      await waitFor(`document.querySelector(${JSON.stringify(selector)})?.querySelector('[data-slot="item-title"]')?.textContent.trim()===${JSON.stringify(names[index])}`);
      const description = await evaluate(`document.querySelector(${JSON.stringify(selector)}).querySelector('[data-slot="item-description"]').textContent`);
      if (locale.startsWith('zh')) assert.ok(/[\u3400-\u9fff]/.test(description),'skill row description is localized');
      await click(selector);
      await waitFor(`document.querySelector('[role=dialog] [data-slot="dialog-title"] span')?.textContent===${JSON.stringify(names[index])}
        && document.querySelector('[role=dialog] [data-slot="dialog-description"]')?.textContent===${JSON.stringify(description)}`);
      window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'}); window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
      await waitFor(`!document.querySelector('[role=dialog]')`);
      await click('[data-section-back]');
      await waitFor(`Boolean(document.querySelector('[data-plugins-landing]'))`);
    }
  }
  await click('[data-locale=zh-CN]');
  for (const query of ['plugin/飞书','plugin/Feishu']) {
    await evaluate('window.setQuery('+JSON.stringify(query)+')');
    await waitFor(`document.querySelectorAll('[role=option]').length===1 && document.querySelector('[role=option]').textContent==='飞书'`);
    await click('[role=option]');
    assert.equal(await evaluate('window.selectedReference.insertText'),'@plugin/feishu(飞书)');
  }
  await evaluate(`window.setQuery('plugin/Computer Use')`);
  await waitFor(`document.querySelector('[role=option]')?.textContent==='电脑操控'`);
  // Opening a card navigates to its localized detail page and back restores the landing tabs.
  await click('[data-plugins-item="feishu"]');
  await waitFor(`!document.querySelector('[data-plugins-landing]') && document.querySelector('[data-plugins-pane] h2')?.textContent==='飞书'`);
  assert.equal(await evaluate(`document.querySelector('[data-plugins-pane] .pudding-page-header')?.textContent`),'','the reserved toolbar has no detail breadcrumb');
  await capture('detail-heading');
  await click('[data-section-back]');
  await waitFor(`Boolean(document.querySelector('[data-plugins-landing]'))`);
  await click('[data-plugins-catalog]');
  await waitFor(`document.querySelector('[data-plugins-catalog]')?.dataset.state==='active' && Boolean(document.querySelector('[data-plugin-catalog-source]'))`);
  await click('[data-plugins-pane] [data-plugins-add-mcp]');
  await waitFor(`Boolean(document.querySelector('[role=dialog] textarea')) && document.querySelector('[role=dialog]').textContent.includes('MCP')`);
  await capture('catalog-add-mcp');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'}); window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await waitFor(`!document.querySelector('[role=dialog]')`);
  await click('[data-plugins-tab="installed"]');
  await waitFor(`Boolean(document.querySelector('[data-plugins-item="github"]'))`);
  // Installed plugin card reveals its actions menu: disable/enable and uninstall.
  const githubCard = 'section:has([data-plugins-item="github"])';
  const githubActions = githubCard + ' [aria-label="插件操作"]';
  await move('[data-plugins-item="github"]');
  await waitFor(`getComputedStyle(document.querySelector(${JSON.stringify(githubActions)})).opacity==='1'`);
  await click(githubActions);
  await waitFor(`JSON.stringify([...document.querySelectorAll('[role=menu] [role=menuitem]')].map(item=>item.textContent))==='["停用","卸载"]'`);
  await capture('installed-plugin-menu');
  await click('[role=menu] [role=menuitem]');
  await waitFor(`!document.querySelector('[role=menu]') && document.querySelector(${JSON.stringify(githubCard + ' [data-slot="badge"]')})?.textContent==='已关闭'`);
  assert.deepEqual(enabledRequests,[['github',false]]);
  await click(githubActions);
  await waitFor(`document.querySelector('[role=menu] [role=menuitem]')?.textContent==='启用'`);
  await click('[role=menu] [role=menuitem]');
  await waitFor(`!document.querySelector('[role=menu]') && !document.querySelector(${JSON.stringify(githubCard + ' [data-slot="badge"]')})`);
  assert.deepEqual(enabledRequests,[['github',false],['github',true]]);
  assert.deepEqual(errors,[]);
  console.log('PASS plugin menus, installed sidebar list and selection, detail headings and sidebar return to the catalog, sidebar disable/enable menu, session names, zh-CN/zh-TW/en switching, localized Studio/widget skill rows and dialogs, standalone-only skill mentions, late catalog response, shared query, bilingual search and stable mention ID');
}
async function expectNames(name,browser) {
  await waitFor(`Array.from(window.installedNames() || []).some(item=>item.textContent===${JSON.stringify(name)})
    && Array.from(document.querySelectorAll('[role=option]')).some(button=>button.textContent===${JSON.stringify(name)})`);
  const labels = await evaluate(`Array.from(document.querySelectorAll('[role=option]')).map(button=>button.textContent)`);
  assert.ok(labels.includes(browser)); assert.ok(labels.includes('My private plugin')); assert.ok(labels.includes('GitHub'));
  assert.ok(await evaluate(`Array.from(document.querySelectorAll('.pudding-session-plugins-wide button')).some(button=>button.getAttribute('aria-label').includes(${JSON.stringify(name)}))`));
}
// Wait for the compositor as well as React before capturing.
async function capture(name) {
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  fs.writeFileSync(path.join(output,name+'.png'),(await window.webContents.capturePage()).toPNG());
}
async function move(selector) {
  const point=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({type:'mouseMove',...point});
}
async function click(selector) {
  const point=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  for(const type of ['mouseDown','mouseUp']) window.webContents.sendInputEvent({type,...point,button:'left',clickCount:1});
}
async function waitFor(predicate) {
  const deadline=Date.now()+20000;
  while(Date.now()<deadline) {assert.deepEqual(errors,[]);if(await evaluate(predicate))return;await new Promise(resolve=>setTimeout(resolve,50));}
  throw Error('Timed out: '+predicate+'\n'+await evaluate(`JSON.stringify({installed:[...(window.installedNames()||[])].map(e=>e.textContent),options:[...document.querySelectorAll('[role=option]')].map(e=>e.textContent),catalogRequests:${catalogRequests},hasLanding:Boolean(document.querySelector('[data-plugins-landing]')),paneText:document.querySelector('[data-plugins-pane]')?.innerText?.slice(0,200)})`));
}
const timeout=setTimeout(()=>{console.error('Plugin names smoke timed out');app.exit(1);},60000);
app.whenReady().then(run).then(()=>finish(0),error=>{console.error(error);return finish(1);});
async function finish(code) {clearTimeout(timeout);console.log('REPORT '+output);window?.destroy();await vite?.close();app.exit(code);}
