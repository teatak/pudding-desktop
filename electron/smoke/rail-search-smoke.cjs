// Current source Electron, isolated Vite/user data, fixture sessions only.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow } = require("electron");

const repo = path.resolve(__dirname, "../..");
const output = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-rail-search-"));
app.setPath("userData", path.join(output, "user-data"));
let server, window;
let taskHistoryFixture;
const errors = [];
const evaluate = (source) => window.webContents.executeJavaScript(source, true);
const searchButton = '.pudding-session-rail-surface [data-rail-search]';
const toggleButton = '[data-sidebar-toggle]';

async function run() {
  assert.equal(process.execPath, path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
  const { createServer } = await import(pathToFileURL(path.join(repo, "web/node_modules/vite/dist/node/index.js")));
  const taskSchedule = {kind:'daily',timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,time:'09:00'};
  const alphaPrompt = Array.from({length:8},(_,i)=>'Instruction '+(i+1)).join('\n');
  const fixtureNow = Date.now();
  const dayStart = new Date(fixtureNow).setHours(0,0,0,0);
  const alphaRuns = Array.from({length:5},(_,i)=>{
    const at=new Date(i===1 ? dayStart+(fixtureNow-dayStart)/2 : fixtureNow-Math.max(0,i-1)*86400000).toISOString();
    return {id:'alpha-run-'+i,taskID:'task-alpha',sessionID:'alpha',name:'task-alpha',prompt:alphaPrompt,schedule:taskSchedule,
      definitionRevision:1,source:'scheduled',scheduledFor:at,acceptedAt:at,clientMessageID:'alpha-run-'+i,handoff:'submitted',status:'completed'};
  });
  const betaRun = {...alphaRuns[0],id:'beta-run',taskID:'task-beta',sessionID:'beta',name:'task-beta',prompt:'Check',clientMessageID:'beta-run',handoff:'skipped',status:'skipped'};
  server = await createServer({
    root: path.join(repo, "web"), cacheDir: path.join(output, "vite-cache"), logLevel: "error",
    server: { host: "127.0.0.1", port: 0, watch: null, hmr: false, ws: false },
    plugins: [{
      name: "rail-search-fixture", enforce: "pre",
      resolveId(id) {
        if (id === "/__rail_search.js") return "\0rail-search-fixture";
      },
      load(id) {
        if (id !== "\0rail-search-fixture") return;
        return `
          import React from 'react'; import {createRoot} from 'react-dom/client';
          import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
          import {createRootRoute, createRoute, createRouter, createMemoryHistory, RouterProvider, useSearch} from '@tanstack/react-router';
          import {SessionRail} from '/src/components/SessionRail.tsx';
          import {ShellFrame} from '/src/components/ShellFrame.tsx';
          import {ChatPane} from '/src/components/ChatPane.tsx';
          import {PluginsPane} from '/src/components/PluginsPane.tsx';
          import {ProjectsPane} from '/src/components/ProjectsPane.tsx';
          import {ScheduledTasksPane} from '/src/components/ScheduledTasksPane.tsx';
          import {StudioContentLibrary} from '/src/studio/StudioContentLibrary.tsx';
          import {WidgetCatalog} from '/src/studio/WidgetCatalog.tsx';
          import {studioKeys} from '/src/studio/client.ts';
          import {AppTooltipProvider as TooltipProvider} from '/src/components/AppTooltip.tsx';
          import {queryKeys} from '/src/api/queryKeys.ts';
          import {scheduledTasksKey} from '/src/lib/scheduledTasks.ts';
          import {setLocale,translate} from '/src/i18n/index.ts';
          import {ClientCapabilitiesContext,desktopCapabilities} from '/src/lib/clientCapabilities.tsx';
          import {applyTheme} from '/src/theme/theme.ts';
          import {setRailCollapsed, setRailResponsiveCollapsed, useSidebarWidthProps} from '/src/state/railStore.ts';
          import {sessionRailLayout} from '/src/lib/layoutConstants.ts';
          import '/src/styles.css';
          const h = React.createElement, listeners = new Set();
          window.puddingElectronDesktop = {onMenuCommand: listener => {listeners.add(listener); return () => listeners.delete(listener);}};
          const client = new QueryClient({defaultOptions:{queries:{staleTime:Infinity,retry:false}}});
          const now = new Date().toISOString();
          const tomorrow = new Date();
          tomorrow.setDate(tomorrow.getDate()+1);
          tomorrow.setHours(9,0,0,0);
          const oldRunTime = new Date(Date.now()-14*24*60*60*1000).toISOString();
          const taskSchedule = ${JSON.stringify(taskSchedule)};
          const run = (task,id,status,at=now) => ({id,taskID:task.id,sessionID:task.sessionID,name:task.name,prompt:task.prompt,schedule:taskSchedule,definitionRevision:1,source:'scheduled',scheduledFor:at,acceptedAt:at,clientMessageID:id,handoff:status==='skipped'?'skipped':'submitted',status});
          const task = (id,sessionID) => ({id,sessionID,name:id,prompt:'Check',schedule:taskSchedule,enabled:true,deleted:false,revision:1,scheduleRevision:1,nextAt:tomorrow.toISOString(),createdAt:now,updatedAt:now,sessionTitle:sessionID,sessionArchived:false,state:'enabled'});
          const alpha = {...task('task-alpha','alpha'),prompt:${JSON.stringify(alphaPrompt)}};
          const beta = task('task-beta','beta');
          const paused = {...task('task-paused','alpha'),enabled:false,state:'paused'};
          const alphaRuns = ${JSON.stringify(alphaRuns)};
          const sessions = ['Alpha','Beta'].map(title => ({id:title.toLowerCase(),title,projectID:title==='Beta'?'workspace':undefined,provider:'fixture',model:'fixture',activeMode:'chat',
            modeLease:'none',pinned:false,pinnedOrder:0,running:false,backgroundProcessCount:0,createdAt:now,updatedAt:now,lastActivityAt:now}));
          client.setQueryData(queryKeys.sessions(), {sessions});
          client.setQueryData(queryKeys.projects(), {projects:[{id:'workspace',name:'workspace',rootDirs:[],createdAt:now,updatedAt:now,lastActivityAt:now}]});
          client.setQueryData(queryKeys.audioBindings(), {bindings:{inputOwner:'',inputMode:'',inputLevel:0}});
          client.setQueryData(queryKeys.plugins(), {plugins:[{id:'weather',name:'Weather',source:'installed',kind:'plugin',enabled:true,canUninstall:true,requiredMode:'chat'}]});
          client.setQueryData(queryKeys.pluginCatalog(), {items:[]});
          client.setQueryData(queryKeys.settings(), {settings:{}});
          client.setQueryData(queryKeys.pluginConnections(), {connections:[]});
          client.setQueryData(queryKeys.providers(), {providers:[]});
          const studioItems=[['library-page','page','Alpha document'],['library-sheet','sheet','Beta sheet'],['library-widget','widget','Gamma widget']]
            .map(([id,kind,name])=>({id,kind,name,revision:1,headRevision:1,createdAt:now,updatedAt:now}));
          client.setQueryData(studioKeys.all,{items:studioItems});
          client.setQueryData(studioKeys.archived,{items:[]});
          const widgetSource='https://fixture.test/widgets/registry.json';
          const installedWidgets=[{...studioItems[2],activeRevision:1,origin:{registryURL:widgetSource,packageID:'fixture/widget',version:'1.0.0'}}];
          client.setQueryData(['widget-sources'],{sources:[{id:'fixture',url:widgetSource,official:false}]});
          client.setQueryData(['widget-catalog',widgetSource],{title:{en:'Fixture library','zh-CN':'测试内容库'},items:[]});
          client.setQueryData(queryKeys.library('alpha'),{entries:[{kind:'studio',savedItemID:'library-page',favoriteID:'favorite-page',createdAt:now}]});
          client.setQueryData([...scheduledTasksKey, alpha.id, 'runs', 0], {runs:alphaRuns,hasMore:false});
          client.setQueryData(scheduledTasksKey, {tasks:[
            {...alpha,latestRun:alphaRuns[0]},
            {...beta,latestRun:${JSON.stringify(betaRun)}},
            {...paused,latestRun:run(paused,'paused-run','skipped',oldRunTime)},
          ]});
          setLocale('zh-CN'); applyTheme('light'); setRailCollapsed(false);
          document.documentElement.dataset.shell = 'electron-mac';
          function Frame() {
            const search = useSearch({from:'/'});
            const [studio, setStudio] = React.useState(true);
            window.railFixture.setStudio = setStudio;
            const sidebarWidthProps = useSidebarWidthProps(sessionRailLayout.defaultWidthPx);
            return h('div',{style:{height:'100vh',display:'flex',position:'relative'}},
              h('div',{...sidebarWidthProps,style:{display:'flex',flex:1,minWidth:0,position:'relative',isolation:'isolate',...sidebarWidthProps.style}},
              h('div',{className:'drag-region absolute inset-x-0 top-0 z-20 h-(--toolbar-h)'}),
              h(ClientCapabilitiesContext.Provider,{value:{...desktopCapabilities,studio}},
                h(SessionRail,{token:'',selectedSessionID:search.session,draftActive:false,onCreateProject:()=>{}})),
              search.view==='plugins' ? h(PluginsPane,{token:''})
                : search.view==='tasks' ? h(ScheduledTasksPane,{token:''})
                : search.view==='projects' ? h(ProjectsPane,{token:'',onCreateProject:()=>{},onOpenProjectDraft:()=>{}})
                : search.view==='studio' ? h('section',{style:{display:'flex',flexDirection:'column',flex:1,minWidth:0}},h('div',{style:{height:46,flexShrink:0}}),search.widgetLibrary ? h(WidgetCatalog,{token:'',items:installedWidgets,onOpen:item=>router.navigate({to:'/',search:{view:'studio',item}})}) : h(StudioContentLibrary,{token:'',sessionID:'alpha',items:studioItems,focusSearch:search.studioLibrary==='search',onOpen:item=>router.navigate({to:'/',search:{view:'studio',item}})}))
                : h(ChatPane,{token:'',sessionID:search.session,role:'primary'})),h(ShellFrame));
          }
          const root = createRootRoute({component:Frame});
          const index = createRoute({getParentRoute:()=>root,path:'/',validateSearch:search=>search});
          const router = createRouter({routeTree:root.addChildren([index]),history:createMemoryHistory({initialEntries:['/?session=alpha']})});
          // 侧栏各行（头部菜单项、分组标题、列表项）的高度与相邻行间距，按文档顺序；beforeLabel 标出间距后面是不是分区标题
          // （最近、置顶、项目及其他侧栏的分组名）。会话侧栏的项目文件夹行虽然也是分组标题元素，排版上与列表项一样。
          window.railRhythm = () => {
            const surface = document.querySelector('.pudding-session-rail-surface');
            const rows = [...surface.querySelectorAll('[data-slot="sidebar-header"] [data-slot="sidebar-menu-button"], [data-slot="sidebar-content"] [data-slot="sidebar-group-label"], [data-slot="sidebar-content"] [data-slot="sidebar-menu-button"]')]
              .map(el => ({rect:el.getBoundingClientRect(), label:el.matches('[data-slot="sidebar-group-label"]') && !el.querySelector('svg.lucide-folder-open, svg.lucide-folder-closed')}))
              .filter(row => row.rect.height > 0);
            return {heights:rows.map(row => row.rect.height), gaps:rows.slice(1).map((row,i) => Math.round((row.rect.top-rows[i].rect.bottom)*10)/10),
              beforeLabel:rows.slice(1).map(row => row.label)};
          };
          window.railFixture = {client,translate,setTheme:applyTheme,setLocale,setCollapsed:setRailCollapsed,setResponsive:setRailResponsiveCollapsed,
            controls:()=>({
              toggle:document.querySelectorAll('[data-sidebar-toggle]').length,
              history:[...document.querySelectorAll('[data-app-history]')].map(el=>el.dataset.appHistory),
              spaces:[...document.querySelectorAll('[data-session-rail] [data-primary-space]')].map(el=>el.dataset.primarySpace),
            }),
            task:id=>client.getQueryData(scheduledTasksKey).tasks.find(task=>task.id===id),
            taskTimezone:(id,timezone)=>client.setQueryData(scheduledTasksKey,previous=>({tasks:previous.tasks.map(task=>task.id===id?{...task,schedule:{...task.schedule,timezone}}:task)})),
            pluginName:id=>client.getQueryData(queryKeys.plugins()).plugins.find(plugin=>plugin.id===id).name,
            addBuiltin:()=>client.setQueryData(queryKeys.plugins(),previous=>({plugins:[...previous.plugins,{id:'builtin-fixture',name:'Fixture browser with a deliberately long title to verify the complete title remains truncated cleanly and available inside the tooltip on wide cards',source:'builtin',kind:'plugin',enabled:true,canUninstall:false,requiredMode:'chat'}]})),
            scheduledRun:(sessionID,id,status)=>client.setQueryData(scheduledTasksKey,previous=>({tasks:previous.tasks.map(task=>task.sessionID===sessionID&&task.enabled?{...task,latestRun:run(task,id,status)}:task)})),
            menu:command=>listeners.forEach(listener=>listener(command)),route:()=>router.state.location.search,
            page:view=>router.navigate({to:'/',search:view?{view}:{session:'alpha'}}),open:search=>router.navigate({to:'/',search})};
          createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client},
            h(TooltipProvider,{delayDuration:100},h(RouterProvider,{router}))));
        `;
      },
      configureServer(vite) {
        // A scheduled task's detail polls its run history.
        vite.middlewares.use('/scheduled-tasks', (req, res, next) => {
          const taskID = req.url.match(/^\/([^/]+)\/runs/)?.[1];
          if (!taskID) return next();
          res.setHeader('Content-Type','application/json');
          res.end(JSON.stringify({runs:taskID==='task-alpha'?alphaRuns:taskID==='task-beta'?(taskHistoryFixture ?? [betaRun]):[],hasMore:false}));
        });
        vite.middlewares.use('/__rail-search', async (_req, res, next) => {
          try {
            res.setHeader('Content-Type','text/html');
            res.end(await vite.transformIndexHtml('/__rail-search','<!doctype html><html><body><div id="root"></div><script type="module" src="/__rail_search.js"></script></body></html>'));
          } catch (error) { next(error); }
        });
      },
    }],
  });
  await server.listen();
  window = new BrowserWindow({width:1000,height:760,show:false,titleBarStyle:'hidden',trafficLightPosition:{x:16,y:16},webPreferences:{backgroundThrottling:false}});
  window.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  await window.loadURL('http://127.0.0.1:'+server.httpServer.address().port+'/__rail-search');
  await waitFor(`document.querySelector(${JSON.stringify(searchButton)}) && document.querySelector('.pudding-chat-pane-header')`);
  window.webContents.focus();
  if (process.env.PUDDING_RAIL_SMOKE_SCENARIO === 'icon-alignment') {
    await checkSidebarIconAlignment();
    return;
  }
  if (process.env.PUDDING_RAIL_SMOKE_SCENARIO === 'scheduled-completion') {
    await checkScheduledCompletion();
    return;
  }
  if (process.env.PUDDING_RAIL_SMOKE_SCENARIO === 'task-time') {
    await checkTaskTimeTooltips();
    return;
  }
  if (process.env.PUDDING_RAIL_SMOKE_SCENARIO === 'ui-followups') {
    await checkOverviewTimes();
    await checkTaskHistory();
    await checkContentLibrary();
    await checkProjectCardTooltips();
    await checkInstalledWidgetLayout();
    return;
  }

  const navigation = {toggle:1,history:['back','forward']};
  const expandedControls = {...navigation,spaces:['sessions','studio']};
  let toggleLeft;
  for (const theme of ['light','dark']) {
    await evaluate(`window.railFixture.setTheme(${JSON.stringify(theme)})`);
    for (const collapsed of [false,true]) {
      await setInlineRail(collapsed);
      const geometry = await evaluate(`(() => {
        const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
        const center = r => r.left + r.width / 2;
        const toggle = rect('[data-sidebar-toggle]'), back = rect('[data-app-history="back"]'), forward = rect('[data-app-history="forward"]');
        const icon = rect('.pudding-chat-pane-header .pudding-chrome-icon');
        const rail = rect('[data-session-rail]'), sessions = rect('[data-primary-space="sessions"]'), studio = rect('[data-primary-space="studio"]');
        const search = document.querySelector('[data-rail-search]'), newChat = document.querySelector('[data-rail-header-action]');
        const row = newChat?.getBoundingClientRect(), button = search?.getBoundingClientRect();
        return {
          controls:window.railFixture.controls(), toggleLeft:toggle.left,
          ordered:toggle.right<=back.left && back.right<=forward.left && forward.right<=icon.left,
          pitchDifference:center(icon)-center(forward)-(center(forward)-center(back)),
          dividers:document.querySelectorAll('.pudding-toolbar-leading-divider').length,
          railAligned:rail && forward.right<=rail.right && Math.abs(icon.left-rail.right-6)<0.5,
          spacesAligned:sessions && sessions.top>=forward.bottom && sessions.bottom<=row.top &&
            sessions.right===studio.left && sessions.top===studio.top && sessions.width===studio.width,
          hasSettings:Boolean(document.querySelector('[data-sidebar-footer] [data-sidebar-utility="settings"]')),
          sidebarSearch:search && search.getAttribute('aria-label')===window.railFixture.translate('rail.search')
            && search.getAttribute('aria-keyshortcuts')==='Meta+K' && newChat.textContent.includes(window.railFixture.translate('session.create'))
            && button.left>center(row) && button.right<=row.right && button.top>=row.top && button.bottom<=row.bottom,
        };
      })()`);
      assert.equal(geometry.dividers,0,'the sidebar boundary replaces the old floating divider');
      assert.ok(geometry.ordered,'toolbar navigation stays clear of the first conversation control');
      if (collapsed) {
        assert.deepEqual(geometry.controls,{...navigation,spaces:[]});
        assert.equal(geometry.toggleLeft,toggleLeft,'collapsing keeps the sidebar toggle in place');
        assert.ok(Math.abs(geometry.pitchDifference)<0.5,'the conversation icon continues the navigation icon spacing');
      } else {
        toggleLeft=geometry.toggleLeft;
        assert.deepEqual(geometry.controls,expandedControls);
        assert.ok(geometry.railAligned && geometry.spacesAligned,'space switch sits between navigation and new chat, with a continuous sidebar boundary');
        assert.equal(geometry.sidebarSearch,true,'search sits on the right of the new-chat row');
        assert.equal(geometry.hasSettings,true,'settings stays in the sidebar footer');
        const rhythm = await evaluate('window.railRhythm()');
        // 新对话、分组标题（最近、项目、项目分组）与会话项同为 30px；行与行之间 2px，分区标题（最近、项目）上方 10px。
        assert.ok(rhythm.heights.length>=6 && rhythm.heights.every(height=>height===30),`sessions sidebar rows are 30px: ${JSON.stringify(rhythm)}`);
        assert.ok(railGapsOk(rhythm),`sessions sidebar rows are 2px apart and 10px above group labels: ${JSON.stringify(rhythm)}`);
        // Only clients without Studio show the wordmark in place of the space switch.
        await evaluate('window.railFixture.setStudio(false)');
        await waitFor(`document.querySelector('[data-rail-title] [aria-label="Pudding"]') && !document.querySelector('[data-primary-space]')`);
        const baseline = await evaluate(`(() => {
          const heading = document.querySelector('[data-rail-title] h2');
          const text = heading.querySelector('span[aria-hidden="true"]');
          const plain = heading.cloneNode(false); plain.textContent = 'Pudding'; heading.after(plain);
          const range = document.createRange(); range.selectNodeContents(plain.firstChild);
          const offset = text.getBoundingClientRect().bottom - range.getBoundingClientRect().bottom + (plain.getBoundingClientRect().top - heading.getBoundingClientRect().top);
          plain.remove(); return offset;
        })()`);
        assert.ok(Math.abs(baseline)<0.5,'the wordmark keeps a plain title’s text line');
        await evaluate('window.railFixture.setStudio(true)');
        await waitFor(`document.querySelector('[data-primary-space="sessions"]') && !document.querySelector('[data-rail-title]')`);
      }
      await capture(theme+'-'+(collapsed?'collapsed':'expanded'));
      if (collapsed) await evaluate(`window.railFixture.menu('search-sessions')`);
      else await click(searchButton);
      await waitFor(`document.activeElement?.matches('[role=dialog] input')`);
      await window.webContents.insertText('Beta');
      await waitFor(`document.querySelectorAll('[role=dialog] [role=option]').length===1 && document.querySelector('[role=dialog] [role=option]').textContent.includes('Beta')`);
      await key('Return');
      await waitFor(`window.railFixture.route().session==='beta' && !document.querySelector('[role=dialog]')`);
      // Choosing a search result opens the conversation with its input focused, not the search button.
      await waitFor(`document.activeElement?.matches('[data-chat-pane-role="primary"] textarea')`);
    }
  }
  console.log('PASS expanded/collapsed rail: navigation, space switch, fallback wordmark, new-chat search and result focus in both themes');

  await evaluate(`window.railFixture.setCollapsed(false)`);
  for (const view of ['plugins','projects','tasks']) {
    await evaluate(`window.railFixture.page(${JSON.stringify(view)})`);
    await frames();
    for (const theme of ['light','dark']) {
      await evaluate(`window.railFixture.setTheme(${JSON.stringify(theme)})`);
      for (const shell of ['electron-mac','electron']) {
        for (const fullscreen of [false,true]) {
          await evaluate(`document.documentElement.dataset.shell=${JSON.stringify(shell)}; document.documentElement.toggleAttribute('data-fullscreen',${fullscreen})`);
          await settle();
          const page = await evaluate(`(() => {
            return {controls:window.railFixture.controls(),
              hasNewChat:Boolean(document.querySelector('[data-session-rail] [data-rail-header-action]')),
              active:document.querySelector('[data-primary-space][aria-current="page"]')?.dataset.primarySpace,
              current:document.querySelector('[data-rail-${view}]')?.getAttribute('aria-current')};
          })()`);
          const label = view+' '+theme+' '+shell+' fullscreen='+fullscreen;
          assert.deepEqual(page.controls,expandedControls,label+': navigation and both spaces remain available');
          assert.ok(page.hasNewChat && page.active==='sessions',label+': conversation sidebar stays active with its new-chat row');
          assert.equal(page.current,'page',label+': sidebar marks the current utility page');
          if(shell==='electron-mac' && !fullscreen) await capture(theme+'-'+view+'-sidebar');
        }
      }
    }
    await evaluate(`window.railFixture.setTheme('light'); document.documentElement.dataset.shell='electron-mac'; document.documentElement.toggleAttribute('data-fullscreen',false)`);
    await settle();
    const rhythm = await evaluate('window.railRhythm()');
    assert.ok(rhythm.heights.length>=6 && rhythm.heights.every(height=>height===30) && railGapsOk(rhythm),`${view} keeps the sessions sidebar 30px rows, 2px apart and 10px above group labels: ${JSON.stringify(rhythm)}`);
    if (view === 'plugins') {
      await waitFor(`document.querySelector('[data-plugins-tab="installed"]')?.dataset.state==='active' && Boolean(document.querySelector('[data-plugins-item="weather"]'))`);
      await click('[data-plugin-catalog-search]');
      await window.webContents.insertText('zz-no-match');
      await waitFor(`!document.querySelector('[data-plugins-item="weather"]')`);
      await capture('light-plugins-filter');
      await key('Escape');
      await waitFor(`document.querySelector('[data-plugin-catalog-search]')?.value==='' && Boolean(document.querySelector('[data-plugins-item="weather"]')) && document.activeElement===document.querySelector('[data-plugin-catalog-search]')`);
      await click('section:has([data-plugins-item="weather"]) [aria-label="插件操作"]');
      await waitFor(`document.querySelector('[role=menu]')`);
      await key('Escape');
      await waitFor(`!document.querySelector('[role=menu]')`);
      await click('[data-plugins-tab="catalog"]');
      await waitFor(`document.querySelector('[data-plugins-tab="catalog"]')?.dataset.state==='active'`);
      await click('[data-plugins-tab="installed"]');
      await waitFor(`document.querySelector('[data-plugins-tab="installed"]')?.dataset.state==='active'`);
    }
    if (view === 'projects') {
      await waitFor(`Boolean(document.querySelector('[data-projects-item="workspace"]'))`);
      await click('[data-project-search]');
      await window.webContents.insertText('zz-no-match');
      await waitFor(`!document.querySelector('[data-projects-item="workspace"]')`);
      await capture('light-projects-filter');
      await key('Escape');
      await waitFor(`document.querySelector('[data-project-search]')?.value==='' && Boolean(document.querySelector('[data-projects-item="workspace"]')) && document.activeElement===document.querySelector('[data-project-search]')`);
      // Every project is a one-line card with a new-conversation button and its management menu; creating sits top right.
      assert.equal(await evaluate(`[...document.querySelectorAll('[data-project-landing] [data-project-card]')].map(card=>card.dataset.projectCard).join()`),'workspace','projects landing lists every project');
      assert.equal(await evaluate(`Boolean(document.querySelector('[data-project-card="workspace"] button[aria-label="项目操作"]') && document.querySelector('[data-project-card="workspace"] button[aria-label="创建对话"]') && document.querySelector('[data-project-landing] [data-project-create]'))`),true,'project cards offer management and a new conversation; creating is a header button');
      assert.equal(await evaluate(`Boolean(document.querySelector('[data-project-landing] [data-project-session="beta"]'))`),true,'projects landing lists recent project conversations');
      // Sidebar project group actions menu links directly to the project detail page.
      await click('[data-project-group-key="workspace"] [aria-label="项目操作"]');
      await waitFor(`document.querySelector('[role=menu] [role=menuitem]')?.textContent.includes('项目详情')`);
      await click('[role=menu] [role=menuitem]');
      await waitFor(`window.railFixture.route().view==='projects' && window.railFixture.route().project==='workspace' && Boolean(document.querySelector('[data-project-detail="workspace"]'))`);
      await click('[data-section-back]');
      await waitFor(`Boolean(document.querySelector('[data-project-landing]'))`);
    }
    if (view === 'tasks') {
      await waitFor(`Boolean(document.querySelector('[data-scheduled-task-all]')) && Boolean(document.querySelector('[data-scheduled-task-item="task-alpha"]'))`);
      await click('[data-scheduled-task-search]');
      await window.webContents.insertText('zz-no-match');
      await waitFor(`!document.querySelector('[data-scheduled-task-item="task-alpha"]')`);
      await capture('light-tasks-filter');
      await key('Escape');
      await waitFor(`document.querySelector('[data-scheduled-task-search]')?.value==='' && Boolean(document.querySelector('[data-scheduled-task-item="task-alpha"]')) && document.activeElement===document.querySelector('[data-scheduled-task-search]')`);
      await click('[data-scheduled-task-filter="paused"]');
      await waitFor(`Boolean(document.querySelector('[data-scheduled-task-item="task-paused"]')) && !document.querySelector('[data-scheduled-task-item="task-alpha"]')`);
      await click('[data-scheduled-task-filter="all"]');
      await waitFor(`Boolean(document.querySelector('[data-scheduled-task-item="task-alpha"]')) && Boolean(document.querySelector('[data-scheduled-task-item="task-paused"]'))`);
      assert.equal(await evaluate(`document.querySelectorAll('[data-scheduled-task-landing] [data-scheduled-task-template]').length`),3,'tasks landing keeps the templates');
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-scheduled-task-run]')].map(row=>row.dataset.scheduledTaskRun).sort()`),['task-alpha','task-beta'],'an old skipped run from a paused task stays out of recent runs');
      await waitFor(`document.querySelector('[data-scheduled-task-cluster]')`);
      await click('[data-scheduled-task-cluster]');
      await waitFor(`document.querySelector('[data-scheduled-task-point="beta-run"]')`);
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-scheduled-task-point]')].map(e=>e.dataset.scheduledTaskPoint).sort()`),['alpha-run-0','alpha-run-1','beta-run'],'cluster retains each repeated run and excludes earlier days');
      await click('[data-scheduled-task-point="beta-run"]');
      await waitFor(`window.railFixture.route().task==='task-beta' && Boolean(document.querySelector('[data-section-back]'))`);
      await click('[data-section-back]');
      await waitFor(`document.querySelector('[data-scheduled-task-axis]')`);
      assert.equal(await evaluate(`document.querySelector('[data-scheduled-task-next]')?.dataset.scheduledTaskNext`),'task-alpha','the next run remains visible when it is tomorrow');
      assert.equal(await evaluate(`Boolean(document.querySelector('[data-scheduled-task-next]').closest('[data-scheduled-task-day-chart]'))`),false,'tomorrow’s run is separate from today’s axis');
      assert.equal(await evaluate(`document.querySelector('[data-scheduled-task-today-counts]')?.textContent.match(/\\d+/g).join(',')`),'2,0,1','multiple completions and skipped runs have accurate separate counts');
      await click('[data-scheduled-task-create]');
      await waitFor(`document.querySelector('#task-name')?.value==='' && document.querySelector('#task-prompt')?.value===''`);
      await key('Escape');
      await waitFor(`!document.querySelector('#task-name')`);
      await click('[data-scheduled-task-template="news"]');
      await waitFor(`(async()=>{const {translate}=await import('/src/i18n/index.ts');
        const selected = document.querySelector('#scheduled-task-form [role=tab][aria-selected=true]');
        const time = document.querySelectorAll('#scheduled-task-form [role=tabpanel] [role=combobox]');
        return document.querySelector('#task-name')?.value===translate('schedule.template.news')
          && document.querySelector('#task-prompt')?.value===translate('schedule.template.news.prompt')
          && selected?.textContent===translate('schedule.daily')
          && [...time].map(el=>el.textContent).join() === '09,00';})()`);
      await capture('light-tasks-template-form');
      await key('Escape');
      await waitFor(`!document.querySelector('#task-name')`);
    }
    // Detail titles live in the body; the in-page back button returns to the landing page.
    const details = {plugins:[{plugin:'weather'},'Weather','[data-plugins-landing]'],tasks:[{task:'task-alpha'},'task-alpha','[data-scheduled-task-landing]'],
      projects:[{project:'workspace'},'workspace','[data-project-landing]']};
    const [detail, title, landing] = details[view];
    if (view === 'tasks') await click('[data-scheduled-task-next="task-alpha"]');
    else await evaluate(`window.railFixture.open(${JSON.stringify({view, ...detail})})`);
    await waitFor(`document.querySelector('.pudding-page-header')?.parentElement.querySelector('h2')?.textContent===${JSON.stringify(title)} && Boolean(document.querySelector('[data-section-back]')) && !document.querySelector(${JSON.stringify(landing)})`);
    assert.equal(await evaluate(`document.querySelector('.pudding-page-header').textContent`),'',view+': no detail breadcrumb in the reserved Mac toolbar');
    assert.equal(await evaluate(`document.querySelectorAll('.pudding-toolbar-leading-divider').length`),0,view+': empty toolbar has no leading divider');
    if (view === 'tasks') {
      const history = '[data-scheduled-task-history]';
      const prompt = '[data-scheduled-task-prompt]';
      const rows = '[data-scheduled-task-history-run]';
      await waitFor(`document.querySelectorAll('${rows}').length===3 && document.querySelector('${prompt} button')`);
      assert.equal(await evaluate(`Boolean(document.querySelector('${history}').compareDocumentPosition(document.querySelector('${prompt}')) & Node.DOCUMENT_POSITION_FOLLOWING)`),true,'execution history precedes the instructions');
      await click(`${history} header button[aria-expanded="false"]`);
      await waitFor(`document.querySelectorAll('${rows}').length===${alphaRuns.length}`);
      await click(`${history} header button[aria-expanded="true"]`);
      await waitFor(`document.querySelectorAll('${rows}').length===3`);
      const promptHeight = await evaluate(`document.querySelector('${prompt} p').clientHeight`);
      await evaluate(`document.querySelector('${prompt} button').scrollIntoView({block:'center'})`);
      await click(`${prompt} button`);
      await waitFor(`document.querySelector('${prompt} p').clientHeight>${promptHeight}`);
      await evaluate(`document.querySelector('${prompt} button').scrollIntoView({block:'center'})`);
      await click(`${prompt} button`);
      await waitFor(`document.querySelector('${prompt} p').clientHeight===${promptHeight}`);
      await evaluate(`document.querySelector('${history}').closest('.overflow-y-auto').scrollTop=0`);
    }
    await capture('light-'+view+'-detail');
    await click('[data-section-back]');
    await waitFor(`Boolean(document.querySelector(${JSON.stringify(landing)})) && !document.querySelector('.pudding-toolbar-leading-divider')`);
    window.setContentSize(1440,900);
    await settle();
    await capture('light-'+view+'-landing');
    await evaluate(`window.railFixture.setTheme('dark')`);
    await capture('dark-'+view+'-landing');
    window.setContentSize(760,680);
    await settle();
    await capture('dark-'+view+'-compact');
    await evaluate(`window.railFixture.setTheme('light')`);
    window.setContentSize(1000,760);
    await settle();
  }
  await checkGroupPreferencesAndTooltips();
  await checkTaskTimeTooltips();
  await checkOverviewTimes();
  await checkTaskHistory();
  await checkContentLibrary();
  await checkProjectCardTooltips();
  await checkInstalledWidgetLayout();
  // Empty Mac toolbars retain the outer-frame height without a leading divider.
  await evaluate(`window.railFixture.open({view:'plugins',plugin:'weather'})`);
  await waitFor(`document.querySelector('.pudding-page-header')?.parentElement.querySelector('h2')?.textContent==='Weather'`);
  for (const collapsed of [true,false]) {
    await setInlineRail(collapsed);
    const header = await evaluate(`(() => {
      const header = document.querySelector('.pudding-page-header');
      return {dividerCount:document.querySelectorAll('.pudding-toolbar-leading-divider').length, height:header.getBoundingClientRect().height, text:header.textContent};
    })()`);
    assert.deepEqual(header,{dividerCount:0,height:46,text:''},`${collapsed?'collapsed':'expanded'}: Mac retains its empty toolbar`);
    await capture('light-plugins-empty-toolbar-'+(collapsed?'collapsed':'expanded'));
  }
  window.setContentSize(520,700);
  await evaluate(`window.railFixture.page(); window.railFixture.setCollapsed(false); window.railFixture.setResponsive(true)`);
  await waitFor(`window.railFixture.route().session==='alpha' && !document.querySelector('.pudding-session-rail-surface')`);
  // A narrow window collapses the sidebar responsively; the toggle opens it as a left overlay.
  await click(toggleButton);
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(searchButton)})) && !document.querySelector('[data-radix-popper-content-wrapper] [data-rail-search]')`);
  await settle();
  await click(searchButton);
  await waitFor(`document.activeElement?.matches('[role=dialog] input')`);
  await key('Escape');
  await waitFor(`!document.querySelector('[role=dialog]')`);
  await evaluate(`window.railFixture.menu('search-sessions')`);
  await waitFor(`document.activeElement?.matches('[role=dialog] input')`);
  await key('Escape');
  await waitFor(`!document.querySelector('[role=dialog]')`);
  assert.deepEqual(errors,[]);
  await key('Escape');
  await waitFor(`!document.querySelector(${JSON.stringify(searchButton)})`);
  console.log('PASS plugins/projects/tasks sidebars: title, 30px rows 2px apart with 10px above group labels, filter below the menu items, hover quick actions; detail headings and sidebar home navigation, empty Mac toolbar without a divider; narrow sidebar overlay search, native menu command and Escape');
}

async function checkOverviewTimes() {
  await evaluate(`(async()=>{
    const {scheduledTasksKey}=await import('/src/lib/scheduledTasks.ts');
    const client=window.railFixture.client;
    window.__savedTasks=client.getQueryData(scheduledTasksKey);
    client.setQueryData(scheduledTasksKey,previous=>({tasks:previous.tasks.map(task=>task.id==='task-alpha'?{...task,schedule:{...task.schedule,timezone:'America/New_York'},latestRun:{...task.latestRun,schedule:{...task.latestRun.schedule,timezone:'America/New_York'}}}:task)}));
    await window.railFixture.page('tasks');
  })()`);
  await waitFor(`document.querySelector('[data-scheduled-task-run="task-alpha"] time')`);
  for(const theme of ['light','dark']) {
    await evaluate(`window.railFixture.setTheme('${theme}')`);
    const times=await evaluate(`(async()=>{
      const {translate}=await import('/src/i18n/index.ts');
      const {taskShortDate}=await import('/src/lib/scheduledTasks.ts');
      const task=window.railFixture.task('task-alpha'),timezone=Intl.DateTimeFormat().resolvedOptions().timeZone;
      const t=key=>translate(key);
      return {actual:document.querySelector('[data-scheduled-task-run="task-alpha"] time').textContent,
        local:taskShortDate(task.latestRun.scheduledFor,'zh-CN',t,timezone),task:taskShortDate(task.latestRun.scheduledFor,'zh-CN',t,task.schedule.timezone),
        zone:document.querySelector('[data-scheduled-task-timezone]').textContent,expectedZone:translate('schedule.localTimezone',{timezone},'zh-CN'),
        headings:[...document.querySelectorAll('[data-scheduled-task-landing] h3')].map(e=>e.textContent),activityTitle:translate('schedule.recentRuns')};
    })()`);
    assert.notEqual(times.local,times.task,'fixture exercises a task timezone different from the host');
    assert.equal(times.actual,times.local,'overview activity uses the same local timezone as its timeline');
    assert.equal(times.zone,times.expectedZone);
    assert.ok(times.headings.includes(times.activityTitle));
    const heading=await evaluate(`(()=>{const zone=document.querySelector('[data-scheduled-task-timezone]'),title=zone.closest('header').querySelector('h2');return {zone:zone.getBoundingClientRect().toJSON(),title:title.getBoundingClientRect().toJSON()}})()`);
    assert.ok(heading.zone.left>=heading.title.right && heading.zone.top<heading.title.bottom && heading.zone.bottom>heading.title.top,'timezone fits beside the overview title: '+JSON.stringify(heading));
    await capture(theme+'-task-overview-timezone');
  }
  await evaluate(`window.railFixture.open({view:'tasks',task:'task-alpha'})`);
  await waitFor(`document.querySelector('[data-scheduled-task-history]')`);
  assert.equal(await evaluate(`(async()=>{const {taskShortDate}=await import('/src/lib/scheduledTasks.ts');const {translate}=await import('/src/i18n/index.ts');const task=window.railFixture.task('task-alpha');return document.querySelector('dl').textContent.includes(taskShortDate(task.nextAt,'zh-CN',key=>translate(key),task.schedule.timezone));})()`),true,'detail retains the task timezone');
  await evaluate(`import('/src/lib/scheduledTasks.ts').then(({scheduledTasksKey})=>window.railFixture.client.setQueryData(scheduledTasksKey,window.__savedTasks));window.railFixture.setTheme('light')`);
  console.log('PASS task activity and timeline use the labeled local timezone; detail retains task timezone');
}

async function checkTaskHistory() {
  const base=await evaluate(`window.railFixture.task('task-beta').latestRun`);
  taskHistoryFixture=[
    {...base,id:'history-missed',reason:'missed',detail:'Pudding was not running',skippedThrough:base.scheduledFor,skippedCount:3},
    {...base,id:'history-failed',handoff:'submitted',status:'failed',reason:'execution_failed',detail:'interrupted by daemon restart',startedAt:base.acceptedAt,finishedAt:base.acceptedAt},
    {...base,id:'history-completed',handoff:'submitted',status:'completed'},
    {...base,id:'history-busy',reason:'busy'},
    {...base,id:'history-awaiting',handoff:'submitted',status:'awaiting_input',detail:'Additional information is required'},
  ];
  const prompt=Array.from({length:8},(_,i)=>'Instruction '+(i+1)+': '+('Preserve this task instruction. '.repeat(5))).join('\n');
  await evaluate(`(async()=>{const {scheduledTasksKey}=await import('/src/lib/scheduledTasks.ts');const client=window.railFixture.client;window.__tasksBeforeHistory=client.getQueryData(scheduledTasksKey);client.setQueryData(scheduledTasksKey,previous=>({tasks:previous.tasks.map(task=>task.id==='task-beta'?{...task,prompt:${JSON.stringify(prompt)}}:task)}));client.setQueryData([...scheduledTasksKey,'task-beta','runs',0],{runs:${JSON.stringify(taskHistoryFixture)},hasMore:false});await window.railFixture.open({view:'tasks',task:'task-beta'});})()`);
  const row=id=>'[data-scheduled-task-history-run="history-'+id+'"]';
  const trigger=id=>row(id)+' button[aria-expanded]';
  const clickVisible=async selector=>{
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
    await frames();await click(selector);
  };
  await waitFor(`document.querySelector('${row('failed')}')`);
  for(const [width,theme,locale] of [[1500,'light','zh-CN'],[900,'dark','zh-CN'],[760,'dark','en']]) {
    window.setContentSize(width,900);
    await evaluate(`window.railFixture.setTheme('${theme}');window.railFixture.setLocale('${locale}');document.activeElement?.blur()`);
    await evaluate(`document.querySelector('[data-scheduled-task-history]').closest('.overflow-y-auto').scrollTop=0`);
    await settle();
    const layout=await evaluate(`(async()=>{const {translate}=await import('/src/i18n/index.ts');const missed=document.querySelector('${row('missed')}'),reason=missed.querySelector('[data-scheduled-task-run-reason]'),badge=missed.querySelector('[data-status-tone]'),p=document.querySelector('[data-scheduled-task-prompt] p'),card=p.parentElement,style=getComputedStyle(card);return {reason:reason.textContent,expected:translate('schedule.missed'),reasonRect:reason.getBoundingClientRect().toJSON(),badgeRect:badge.getBoundingClientRect().toJSON(),heights:[...document.querySelectorAll('[data-scheduled-task-history-run]')].map(el=>{const s=getComputedStyle(el);return el.getBoundingClientRect().height-parseFloat(s.borderTopWidth)-parseFloat(s.borderBottomWidth)}),textWidth:p.clientWidth,availableWidth:card.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),overflow:missed.closest('[data-scheduled-task-history]').parentElement.scrollWidth-missed.closest('[data-scheduled-task-history]').parentElement.clientWidth,failedVisible:!!document.querySelector('${row('failed')} [data-scheduled-task-run-reason]')}})()`);
    assert.equal(layout.reason,layout.expected);
    assert.equal(layout.failedVisible,false,'failed run details stay inside the collapsed content');
    assert.ok(Math.abs(layout.textWidth-layout.availableWidth)<=1 && layout.overflow<=1,JSON.stringify(layout));
    assert.ok(layout.reasonRect.top<layout.badgeRect.bottom && layout.reasonRect.bottom>layout.badgeRect.top,'short skipped reason shares the status row');
    if(width===1500)assert.ok(layout.heights.every(height=>height===layout.heights[0]),'collapsed run rows have equal heights: '+JSON.stringify(layout.heights));
    await capture(theme+'-task-history-collapsed-'+width);
    await evaluate(`document.querySelector('${trigger('failed')}').scrollIntoView({block:'center'})`);
    window.webContents.sendInputEvent({type:'mouseMove',x:30,y:50});await settle();
    const idle=await evaluate(`getComputedStyle(document.querySelector('${trigger('failed')}')).backgroundColor`);
    await move(trigger('failed'));await settle();
    const hover=await evaluate(`getComputedStyle(document.querySelector('${trigger('failed')}')).backgroundColor`);
    assert.notEqual(hover,idle,'expand control has a visible hover background');
    await capture(theme+'-task-history-hover-'+width);
    await click(trigger('failed'));
    await waitFor(`document.querySelector('${trigger('failed')}').getAttribute('aria-expanded')==='true'`);
    assert.equal(await evaluate(`document.querySelector('${row('failed')} [data-scheduled-task-run-reason]').textContent`),taskHistoryFixture[1].detail);
    window.webContents.sendInputEvent({type:'mouseMove',x:30,y:50});await settle();
    assert.notEqual(await evaluate(`getComputedStyle(document.querySelector('${trigger('failed')}')).backgroundColor`),idle,'expanded control remains highlighted');
    await capture(theme+'-task-history-expanded-'+width);
    window.webContents.focus();
    await waitFor(`document.hasFocus()`);
    await evaluate(`document.querySelector('${trigger('failed')}').focus()`);await key('Enter');
    await waitFor(`document.querySelector('${trigger('failed')}').getAttribute('aria-expanded')==='false'`);
    const promptTrigger='[data-scheduled-task-prompt] button[aria-expanded]';
    await clickVisible(promptTrigger);await waitFor(`document.querySelector('${promptTrigger}').getAttribute('aria-expanded')==='true'`);
    assert.equal(await evaluate(`document.querySelector('[data-scheduled-task-prompt] p').textContent`),prompt);
    await clickVisible(promptTrigger);
  }
  await clickVisible('[data-scheduled-task-history] header button[aria-expanded="false"]');
  await waitFor(`document.querySelector('${row('awaiting')}')`);
  assert.equal(await evaluate(`import('/src/i18n/index.ts').then(({translate})=>document.querySelector('${row('busy')} [data-scheduled-task-run-reason]').textContent === translate('schedule.busy'))`),true);
  await clickVisible(trigger('awaiting'));
  await waitFor(`document.querySelector('${row('awaiting')} [data-scheduled-task-run-reason]')?.textContent===${JSON.stringify(taskHistoryFixture[4].detail)}`);
  await evaluate(`import('/src/lib/scheduledTasks.ts').then(({scheduledTasksKey})=>window.railFixture.client.setQueryData(scheduledTasksKey,window.__tasksBeforeHistory));window.railFixture.setLocale('zh-CN');window.railFixture.setTheme('light')`);
  window.setContentSize(1000,760);
  console.log('PASS task history: compact skipped reasons, collapsible errors, hover/expanded feedback, keyboard toggle and full-width prompt in wide/narrow windows');
}

async function checkContentLibrary() {
  const input='[data-studio-library-search]';
  await evaluate(`window.railFixture.open({view:'studio',studioLibrary:'search'})`);
  await waitFor(`document.activeElement===document.querySelector('${input}')`);
  for(const [width,theme,locale] of [[1500,'light','zh-CN'],[1000,'dark','zh-CN'],[900,'dark','zh-CN'],[760,'dark','en']]) {
    window.setContentSize(width,760);
    await evaluate(`window.railFixture.setTheme('${theme}');window.railFixture.setLocale('${locale}')`);
    await settle();
    const bounds=await evaluate(`(()=>{const input=document.querySelector('${input}'),header=input.closest('header'),filters=[...document.querySelectorAll('[data-studio-library-filter]')];const box=e=>e.getBoundingClientRect();return {sameHeader:filters.every(e=>header.contains(e)),filters:filters.map(e=>box(e).toJSON()),input:box(input).toJSON(),title:box(header.querySelector('h2')).toJSON(),overflow:document.querySelector('[data-studio-library]').scrollWidth-document.querySelector('[data-studio-library]').clientWidth}})()`);
    assert.equal(bounds.sameHeader,true);
    assert.ok(bounds.overflow<=1 && bounds.input.right<=width,JSON.stringify(bounds));
    if(width>=900) assert.ok([bounds.input,...bounds.filters].every(r=>r.top<bounds.title.bottom && r.bottom>bounds.title.top),'title, filters and search share a row whenever they fit: '+JSON.stringify(bounds));
    await click('[data-studio-library-filter="sheet"]');
    await waitFor(`document.querySelectorAll('[data-studio-library-item]').length===1 && document.querySelector('[data-studio-library-item="library-sheet"]')`);
    await click(input); await window.webContents.insertText('no-match');
    await waitFor(`document.querySelectorAll('[data-studio-library-item]').length===0`);
    await key('Escape');
    await waitFor(`document.querySelector('[data-studio-library-item="library-sheet"]') && document.activeElement===document.querySelector('${input}')`);
    assert.equal(await evaluate(`document.querySelector('[data-studio-library-filter="sheet"]').getAttribute('aria-pressed')`),'true','clearing search preserves the type filter');
    await window.webContents.insertText('missing');
    await click(input+' ~ [data-align="inline-end"] button');
    await waitFor(`document.querySelector('${input}').value==='' && document.activeElement===document.querySelector('${input}')`);
    await click('[data-studio-library-filter="favorites"]');
    await waitFor(`document.querySelectorAll('[data-studio-library-item]').length===1 && document.querySelector('[data-studio-library-item="library-page"]')`);
    await click('[data-studio-library-filter="all"]');
    await waitFor(`document.querySelectorAll('[data-studio-library-item]').length===3`);
    await capture(theme+'-content-library-'+width);
  }
  await click('[data-studio-library-item="library-sheet"]');
  await waitFor(`window.railFixture.route().item==='library-sheet'`);
  window.setContentSize(1000,760);
  await evaluate(`window.railFixture.setLocale('zh-CN');window.railFixture.setTheme('light')`);
  console.log('PASS content library: responsive header, search focus/clear/Escape, independent type/favorite filters and item navigation');
}

async function checkProjectCardTooltips() {
  const button='[data-project-card="workspace"] > button';
  const longName='Project with a deliberately long name to verify the complete title remains available without increasing card height';
  await evaluate(`(async()=>{const {queryKeys}=await import('/src/api/queryKeys.ts');window.__savedProjects=window.railFixture.client.getQueryData(queryKeys.projects());window.railFixture.client.setQueryData(queryKeys.projects(),previous=>({projects:previous.projects.map(project=>({...project,name:${JSON.stringify(longName)}}))}));await window.railFixture.page('projects');})()`);
  await waitFor(`document.querySelector('${button}')`);
  for(const theme of ['light','dark']) {
    await evaluate(`window.railFixture.setTheme('${theme}');document.activeElement?.blur()`);
    window.webContents.sendInputEvent({type:'mouseMove',x:700,y:700});
    await waitFor(`!document.querySelector('[role=tooltip]')`);
    await move(button);
    await waitFor(`document.querySelector('[role=tooltip]')?.textContent===${JSON.stringify(longName)}`);
    await settle();
    assert.ok(await evaluate(`(()=>{const r=document.querySelector('[data-slot="tooltip-content"]').getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight})()`),'project name tooltip stays inside the window');
    await capture(theme+'-project-title-tooltip');
    window.webContents.sendInputEvent({type:'mouseMove',x:700,y:700});
    await waitFor(`!document.querySelector('[role=tooltip]')`);
    await evaluate(`document.querySelector('${button}').focus()`);
    await waitFor(`document.querySelector('[role=tooltip]')?.textContent===${JSON.stringify(longName)}`);
    await key('Escape');
  }
  const height=await evaluate(`document.querySelector('[data-project-card="workspace"]').getBoundingClientRect().height`);
  await evaluate(`import('/src/api/queryKeys.ts').then(({queryKeys})=>window.railFixture.client.setQueryData(queryKeys.projects(),window.__savedProjects))`);
  await waitFor(`document.querySelector('${button}').textContent.includes('workspace')`);
  assert.equal(await evaluate(`document.querySelector('[data-project-card="workspace"]').getBoundingClientRect().height`),height);
  await evaluate(`document.activeElement?.blur()`);await move(button);
  await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal(await evaluate(`Boolean(document.querySelector('[role=tooltip]'))`),false,'short names do not show tooltips');
  await click(button);
  await waitFor(`window.railFixture.route().project==='workspace'`);
  await settle();
  const heading=await evaluate(`(()=>{const meta=document.querySelector('[data-project-activity]'),title=meta.closest('header').querySelector('h2');return {meta:meta.getBoundingClientRect().toJSON(),title:title.getBoundingClientRect().toJSON()}})()`);
  assert.ok(heading.meta.left>=heading.title.right && heading.meta.top<heading.title.bottom && heading.meta.bottom>heading.title.top,'project activity fits beside the title: '+JSON.stringify(heading));
  await capture('project-detail-inline-activity');
  await evaluate(`window.railFixture.setTheme('light')`);
  console.log('PASS project card titles: truncation-only hover/focus tooltip, unchanged height and detail navigation');
}

async function checkInstalledWidgetLayout() {
  await evaluate(`window.railFixture.open({view:'studio',widgetLibrary:'installed'})`);
  const row='[data-hub-installed="library-widget"]';
  await waitFor(`document.querySelector('${row}')`);
  for(const [width,theme,locale] of [[1500,'light','zh-CN'],[900,'dark','en'],[760,'dark','en']]) {
    window.setContentSize(width,760);
    await evaluate(`window.railFixture.setTheme('${theme}');window.railFixture.setLocale('${locale}')`);
    await settle();
    const bounds=await evaluate(`(()=>{const row=document.querySelector('${row}'),title=row.querySelector('h3'),meta=row.querySelector('span[title]'),pane=document.querySelector('[data-widget-library]');return {title:title.getBoundingClientRect().toJSON(),meta:meta.getBoundingClientRect().toJSON(),overflow:pane.scrollWidth-pane.clientWidth,text:meta.textContent}})()`);
    assert.ok(bounds.overflow<=1 && bounds.meta.right<=width,JSON.stringify(bounds));
    assert.ok(bounds.text.includes('1.0.0'));
    if(width===1500)assert.ok(bounds.meta.left>=bounds.title.right && bounds.meta.top<bounds.title.bottom,'widget version and source fit beside its name: '+JSON.stringify(bounds));
    await capture(theme+'-installed-widgets-'+width);
  }
  const search='[data-widget-catalog-search]';
  await click(search);await window.webContents.insertText('no-match');
  await waitFor(`!document.querySelector('${row}')`);
  await key('Escape');
  await waitFor(`document.querySelector('${row}') && document.activeElement===document.querySelector('${search}')`);
  await click(row+' [data-hub-open]');
  await waitFor(`window.railFixture.route().item==='library-widget'`);
  window.setContentSize(1000,760);
  await evaluate(`window.railFixture.setLocale('zh-CN');window.railFixture.setTheme('light')`);
  console.log('PASS installed widget inline metadata, narrow layout, search and open action');
}

async function checkTaskTimeTooltips() {
  const item='[data-scheduled-task-item="task-alpha"]';
  const timezone=await evaluate(`window.railFixture.task('task-alpha').schedule.timezone`);
  await evaluate(`window.railFixture.setCollapsed(false);window.railFixture.taskTimezone('task-alpha','America/New_York');window.railFixture.page('tasks')`);
  await waitFor(`document.querySelector('${item}')`);
  const expected=await evaluate(`(async()=>{
    const {translate}=await import('/src/i18n/index.ts');
    const task=window.railFixture.task('task-alpha');
    return translate('schedule.next')+' · '+new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short',timeZone:task.schedule.timezone}).format(new Date(task.nextAt))+' · '+task.schedule.timezone;
  })()`);
  for (const theme of ['light','dark']) {
    await evaluate(`window.railFixture.setTheme('${theme}');document.activeElement?.blur()`);
    window.webContents.sendInputEvent({type:'mouseMove',x:700,y:700});
    await waitFor(`!document.querySelector('[role=tooltip]')`);
    await move(item);
    await waitFor(`document.querySelector('[role=tooltip]')?.textContent.includes(${JSON.stringify(expected)})`);
    assert.equal(await evaluate(`document.querySelector('${item}').getAttribute('aria-description')`),expected);
    await capture(theme+'-task-next-time');
    window.webContents.sendInputEvent({type:'mouseMove',x:700,y:700});
    await waitFor(`!document.querySelector('[role=tooltip]')`);
    await evaluate(`document.querySelector('${item}').focus()`);
    await waitFor(`document.querySelector('[role=tooltip]')?.textContent.includes(${JSON.stringify(expected)})`);
    await key('Escape');
    await waitFor(`!document.querySelector('[role=tooltip]')`);
    await click(item+' ~ div button');
    await waitFor(`document.querySelector('[role=menu]')`);
    assert.equal(await evaluate(`Boolean(document.querySelector('[role=tooltip]'))`),false,'task actions do not compete with the time tooltip');
    await key('Escape');
    await waitFor(`!document.querySelector('[role=menu]')`);
  }
  assert.equal(await evaluate(`document.querySelector('[data-scheduled-task-item="task-paused"]').getAttribute('aria-description')`),null,'paused tasks do not advertise a next execution');
  await evaluate(`window.railFixture.taskTimezone('task-alpha',${JSON.stringify(timezone)});window.railFixture.setTheme('light')`);
  console.log('PASS task time tooltip: task timezone, full date/time, hover, keyboard, Escape and independent action menu in both themes');
}

async function checkScheduledCompletion() {
  const badge = (id) => `[data-sidebar="menu-item"]:has([data-session-item-id="${id}"]) [aria-label="处理完成"]`;
  await waitFor(`window.railFixture.route().session==='alpha' && document.querySelector('.pudding-session-rail-surface')`);
  await frames();
  await evaluate(`window.railFixture.scheduledRun('beta','beta-run','completed')`);
  await waitFor(`document.querySelector(${JSON.stringify(badge('beta'))})?.getBoundingClientRect().width===8`);
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(badge('beta'))})?.textContent`),'','completed state is a dot, not text');
  assert.equal(await evaluate(`Boolean(document.querySelector(${JSON.stringify(badge('alpha'))}))`),false,'current session has no dot');
  await capture('scheduled-completion-dot');
  await click('[data-session-item-id="beta"]');
  await waitFor(`window.railFixture.route().session==='beta' && !document.querySelector(${JSON.stringify(badge('beta'))})`);
  await evaluate(`window.railFixture.scheduledRun('beta','beta-run','completed')`);
  await frames();
  assert.equal(await evaluate(`Boolean(document.querySelector(${JSON.stringify(badge('beta'))}))`),false,'same run does not re-light the dot');
  await click('[data-session-item-id="alpha"]');
  await waitFor(`window.railFixture.route().session==='alpha'`);
  await evaluate(`window.railFixture.scheduledRun('beta','next-beta-run','completed')`);
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(badge('beta'))}))`);
  await click('[data-session-item-id="beta"]');
  await waitFor(`window.railFixture.route().session==='beta' && !document.querySelector(${JSON.stringify(badge('beta'))})`);
  await click('[data-session-item-id="alpha"]');
  await waitFor(`window.railFixture.route().session==='alpha'`);
  await evaluate(`window.railFixture.setCollapsed(true)`);
  await waitFor(`!document.querySelector('.pudding-session-rail-surface')`);
  await evaluate(`window.railFixture.scheduledRun('beta','collapsed-beta-run','completed')`);
  await frames();
  await evaluate(`window.railFixture.setCollapsed(false)`);
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(badge('beta'))}))`);
  console.log('PASS scheduled completion lights only other sessions, keeps a dot, clears on open, deduplicates polls, and survives a collapsed rail');
}

async function checkSidebarIconAlignment() {
  for (const theme of ['light','dark']) {
    await evaluate(`window.railFixture.setTheme('${theme}')`);
    for (const view of [undefined,'studio']) {
      await evaluate(`window.railFixture.page(${JSON.stringify(view)})`);
      await settle();
      const centers=await evaluate(`(()=>{const surface=document.querySelector('.pudding-session-rail-surface');
        return [...surface.querySelectorAll('[data-sidebar=menu-button]')].flatMap(row=>{
          const first=row.firstElementChild;
          if(!first || (!first.matches('svg,img,[data-slot=identity-icon]')&&!first.querySelector('svg,img,[data-slot=identity-icon]')))return [];
          // Measure the icon frame, not individual SVG layers inside the animated assistant.
          const icon=first.querySelector('[data-slot=identity-icon]')||first;
          const r=row.getBoundingClientRect(),i=icon.getBoundingClientRect();
          return r.height&&i.height?[{item:row.getAttribute('data-session-item-id')||row.getAttribute('data-studio-recent-item')||row.getAttribute('data-sidebar'),width:i.width,height:i.height,offset:Math.round((i.top+i.height/2-r.top-r.height/2)*100)/100}]:[];
        });})()`);
      assert.ok(centers.length>0 && centers.every(item=>Math.abs(item.offset)<0.5),`${view||'sessions'} ${theme}: icons align with row centers: ${JSON.stringify(centers)}`);
    }
  }
  console.log('PASS session and Studio sidebar menu icons are vertically centered in both themes');
}

async function checkGroupPreferencesAndTooltips() {
  const group='[data-rail-group="studio.recent"]';
  const trigger=group+' button[aria-expanded]';
  await evaluate(`window.railFixture.page('studio')`);
  await waitFor(`document.querySelector('${trigger}')?.getAttribute('aria-expanded')==='true'`);
  await click(trigger);
  await waitFor(`document.querySelector('${trigger}')?.getAttribute('aria-expanded')==='false'`);
  await evaluate(`window.railFixture.page('projects')`);
  await waitFor(`document.querySelector('[data-project-landing]')`);
  await evaluate(`window.railFixture.page('studio')`);
  await waitFor(`document.querySelector('${trigger}')?.getAttribute('aria-expanded')==='false'`);
  await window.reload();
  await waitFor(`window.railFixture && document.querySelector('[data-session-item-id=alpha]')`);
  await evaluate(`window.railFixture.page('studio')`);
  await waitFor(`document.querySelector('${trigger}')?.getAttribute('aria-expanded')==='false'`);
  await click(trigger);
  await waitFor(`document.querySelector('${trigger}')?.getAttribute('aria-expanded')==='true'`);

  const builtin='[data-plugins-item="builtin-fixture"]';
  await evaluate(`window.railFixture.addBuiltin();window.railFixture.page('plugins')`);
  await waitFor(`document.querySelector('${builtin}')`);
  await move(builtin);
  await waitFor(`document.querySelector('[role=tooltip]')?.textContent===window.railFixture.pluginName('builtin-fixture')`);
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:700});
  await waitFor(`!document.querySelector('[role=tooltip]')`);
  await evaluate(`document.querySelector('${builtin}').focus()`);
  await waitFor(`document.querySelector('[role=tooltip]')?.textContent===window.railFixture.pluginName('builtin-fixture')`);
  await key('Escape');
  await waitFor(`!document.querySelector('[role=tooltip]')`);
  await evaluate(`document.querySelector('[data-plugins-item=weather]').focus()`);
  await move('[data-plugins-item=weather]');
  await new Promise(resolve=>setTimeout(resolve,150));
  assert.equal(await evaluate(`Boolean(document.querySelector('[role=tooltip]'))`),false,'untruncated labels do not show a tooltip on focus or hover');
  console.log('PASS sidebar group preferences survive navigation/reload; truncated plugin card titles show full titles on hover and keyboard focus');
}

async function setInlineRail(collapsed) {
  // Hover can open an overlay while the inline sidebar is still collapsed.
  const inline = "document.querySelector('[data-session-rail]:not([data-session-rail-drawer] *)')";
  if (await evaluate(`Boolean(${inline}) === ${collapsed}`)) await click(toggleButton);
  window.webContents.sendInputEvent({type:'mouseMove',x:500,y:400});
  await waitFor(`Boolean(${inline}) === ${!collapsed} && !document.querySelector('[data-session-rail-drawer], [data-sidebar-animating]')`);
  await settle();
}
async function point(selector) {
  const position = await evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
    el.scrollIntoView({block:'nearest',inline:'nearest'});
    const r=el.getBoundingClientRect(), x=Math.round(r.x+r.width/2), y=Math.round(r.y+r.height/2);
    return {x,y,hit:el.contains(document.elementFromPoint(x,y))};})()`);
  assert.ok(position?.hit, `cannot click ${selector} at ${JSON.stringify(position)}`);
  return {x:position.x,y:position.y};
}
async function move(selector) {window.webContents.sendInputEvent({type:'mouseMove',...await point(selector)});}
async function click(selector) {
  await move(selector);
  const position = await point(selector);
  for (const type of ['mouseDown','mouseUp']) window.webContents.sendInputEvent({type,...position,button:'left',clickCount:1});
  await frames();
}
async function key(keyCode) {
  window.webContents.sendInputEvent({type:'keyDown',keyCode});
  // Native button activation also needs the character event, as in input-flow-smoke.
  if(keyCode==='Enter')window.webContents.sendInputEvent({type:'char',keyCode:'\r'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode});
  await frames();
}
// 侧栏行距：行与行之间 2px，分区标题上方多留 8px（共 10px），分组之间因此分得开。
function railGapsOk(rhythm) {return rhythm.gaps.every((gap,i) => gap === (rhythm.beforeLabel[i] ? 10 : 2));}
function frames() {return evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');}
async function settle() {
  await frames();
  await evaluate('Promise.all(document.getAnimations().filter(animation=>animation.effect?.getComputedTiming().endTime!==Infinity).map(animation=>animation.finished.catch(()=>{})))');
  await frames();
}
async function capture(name) {await settle();fs.writeFileSync(path.join(output,name+'.png'),(await window.webContents.capturePage()).toPNG());}
async function waitFor(predicate) {
  const deadline=Date.now()+15000;
  while(Date.now()<deadline) {assert.deepEqual(errors,[]);if(await evaluate(predicate))return;await new Promise(resolve=>setTimeout(resolve,50));}
  await capture('failure');
  throw Error('Timed out: '+predicate+'\n'+await evaluate(`JSON.stringify({tooltips:[...document.querySelectorAll('[role=tooltip]')].map(e=>e.textContent),focused:document.activeElement?.getAttribute('data-plugins-item'),labels:[...document.querySelectorAll('[data-plugins-item]')].map(e=>({id:e.dataset.pluginsItem,spans:[...e.querySelectorAll('span')].map(s=>[s.textContent,s.clientWidth,s.scrollWidth])}))})`));
}
const timeout=setTimeout(()=>{console.error('Rail search smoke timed out');app.exit(1);},60000);
app.whenReady().then(run).then(()=>finish(0),error=>{console.error(error);return finish(1);});
async function finish(code) {clearTimeout(timeout);console.log('REPORT '+output);window?.destroy();await server?.close();app.exit(code);}
