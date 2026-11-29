const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

module.exports = async ({ js, waitFor, check, window, projectRoot, sessionID, reportDir }) => {
  const q = JSON.stringify;
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const content = 'package layout\n\n' + Array.from({ length: 400 }, (_, i) => `func example${i}() string { return "project layout fixture ${i}" }`).join('\n');
  for (const name of ['layout.go', 'hidden.go']) fs.writeFileSync(path.join(projectRoot, name), content);
  window.setContentSize(1440, 920);
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${q(sessionID)}}}))`);
  const open = async name => {
    await js(`import('/src/state/projectRevealStore.ts').then(m=>m.requestProjectFileReveal({sessionID:${q(sessionID)},rootPath:${q(projectRoot)},relativePath:${q(name)}}))`);
    await waitFor(() => js(`Array.from(document.querySelectorAll('[data-project-document]')).some(el=>el.dataset.projectDocument.endsWith(${q(name)})&&!el.hidden&&el.querySelector('.monaco-editor'))`), `open ${name}`);
    await js(`Array.from(document.querySelectorAll('[data-project-workspace] .pudding-workspace-tab-select')).find(el=>el.textContent===${q(name)}).dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  };
  // A populated project must open smoothly even with no source editor mounted.
  for (let d = 0; d < 12; d++) {
    const directory = path.join(projectRoot, `tree-${String(d).padStart(2, '0')}`);
    fs.mkdirSync(directory);
    for (let f = 0; f < 40; f++) fs.writeFileSync(path.join(directory, `file-${String(f).padStart(2, '0')}.ts`), 'export const value = 1;\n');
  }
  await js(`import('/src/state/workspaceStore.ts').then(m=>m.openWorkspaceView(${q(sessionID)},'project'))`);
  await waitFor(() => js(`Array.from(document.querySelectorAll('[data-project-tree] button')).filter(el=>/^tree-\\d+$/.test(el.textContent)).length===12`), 'project fixture directories');
  await js(`Array.from(document.querySelectorAll('[data-project-tree] button')).filter(el=>/^tree-\\d+$/.test(el.textContent)).forEach(el=>el.click())`);
  await waitFor(() => js(`document.querySelector('[data-project-tree]')?.scrollHeight>480*24`), 'expanded project fixture');
  const treeHeight = await js(`document.querySelector('[data-project-tree]').scrollHeight`);
  const treeCount = treeHeight / 24;
  assert.ok(await js(`document.querySelectorAll('[data-project-tree] button').length<80`), 'only viewport rows are mounted');

  const sidebarWidth = () => js(`document.querySelector('[data-project-workspace] [data-panel][id="tree"]').getBoundingClientRect().width`);
  const initialSidebarWidth = await sidebarWidth();
  window.setContentSize(1680, 920);
  await delay(250);
  assert.ok(Math.abs(await sidebarWidth() - initialSidebarWidth) <= 1, 'window growth preserves sidebar pixels');
  const handle = await js(`(()=>{const r=document.querySelector('.pudding-project-browser-resize-handle').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+120)}})()`);
  window.webContents.sendInputEvent({ type: 'mouseMove', ...handle });
  window.webContents.sendInputEvent({ type: 'mouseDown', ...handle, button: 'left', clickCount: 1 });
  for (let offset = 10; offset <= 40; offset += 10) {
    window.webContents.sendInputEvent({ type: 'mouseMove', x: handle.x + offset, y: handle.y, button: 'left', modifiers: ['leftButtonDown'] });
    await delay(30);
  }
  window.webContents.sendInputEvent({ type: 'mouseUp', x: handle.x + 40, y: handle.y, button: 'left', clickCount: 1 });
  await waitFor(async () => (await sidebarWidth()) > initialSidebarWidth + 20, 'project sidebar can still be dragged');
  let draggedSidebarWidth = await sidebarWidth();
  await waitFor(() => js(`Math.abs(Number(localStorage.getItem('pudding.projectSidebarWidth'))-${draggedSidebarWidth})<=1`), 'sidebar width persists in pixels');
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Right' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Right' });
  await waitFor(async () => (await sidebarWidth()) > draggedSidebarWidth + 1, 'keyboard resizing remains available');
  draggedSidebarWidth = await sidebarWidth();
  await waitFor(() => js(`Math.abs(Number(localStorage.getItem('pudding.projectSidebarWidth'))-${draggedSidebarWidth})<=1`), 'keyboard resizing persists the updated pixel width');
  window.setContentSize(1440, 920);
  await delay(250);
  assert.ok(Math.abs(await sidebarWidth() - draggedSidebarWidth) <= 1, 'window shrink preserves manually resized sidebar');
  await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(sessionID)},false))`);
  await delay(350);
  window.setContentSize(1600, 920);
  await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(sessionID)},true))`);
  await delay(350);
  assert.ok(Math.abs(await sidebarWidth() - draggedSidebarWidth) <= 1, 'reopening after a window resize preserves sidebar pixels');
  // The workspace can itself become narrow even inside a large native window.
  await js(`document.querySelector('[data-project-workspace]').style.width='380px'`);
  await waitFor(() => js(`document.querySelector('.pudding-project-browser-resize-handle').getAttribute('aria-disabled')==='true'`), 'narrow workspace switches to one pane');
  assert.ok(await js(`Math.abs(Number(localStorage.getItem('pudding.projectSidebarWidth'))-${draggedSidebarWidth})<=1`), 'single-pane width does not replace the user preference');
  await js(`document.querySelector('[data-project-workspace]').style.removeProperty('width')`);
  await waitFor(async () => Math.abs(await sidebarWidth() - draggedSidebarWidth) <= 1, 'restores sidebar pixels after leaving narrow mode');
  window.setContentSize(1440, 920);
  await delay(250);
  check('project sidebar keeps its pixel preference across resizing, dragging, reopening and narrow mode');
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Performance.enable');
  if (process.env.PUDDING_LAYOUT_PROFILE) await window.webContents.debugger.sendCommand('Profiler.enable');
  const treeMetrics = async () => Object.fromEntries((await window.webContents.debugger.sendCommand('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const treeBefore = await treeMetrics();
  if (process.env.PUDDING_LAYOUT_PROFILE) await window.webContents.debugger.sendCommand('Profiler.start');
  await js(`window.__treeFrames=[];window.__treeSampling=true;(()=>{let last=performance.now();function tick(now){if(!window.__treeSampling)return;window.__treeFrames.push(now-last);last=now;requestAnimationFrame(tick)}requestAnimationFrame(tick)})()`);
  for (let i = 0; i < 3; i++) {
    for (const open of [false, true]) {
      await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(sessionID)},${open}))`);
      await delay(400);
    }
  }
  const treeFrames = await js(`(()=>{window.__treeSampling=false;return window.__treeFrames.sort((a,b)=>a-b)})()`);
  const treeAfter = await treeMetrics();
  const treeReport = {rows:treeCount,p95:treeFrames[Math.floor(treeFrames.length*.95)],max:treeFrames.at(-1)};
  for (const key of ['TaskDuration','LayoutDuration','RecalcStyleDuration','ScriptDuration']) treeReport[key]=Math.round((treeAfter[key]-treeBefore[key])*1000);
  fs.writeFileSync(path.join(reportDir,'project-tree-layout.json'),JSON.stringify(treeReport,null,2));
  console.info('[project-tree-layout]',JSON.stringify(treeReport));
  if(process.env.PUDDING_LAYOUT_PROFILE){const {profile}=await window.webContents.debugger.sendCommand('Profiler.stop');fs.writeFileSync(path.join(reportDir,'project-tree-toggle.cpuprofile'),JSON.stringify(profile));}
  window.webContents.debugger.detach();
  assert.equal(await js(`document.querySelector('[data-project-tree]').scrollHeight`),treeHeight,'reopening preserves expanded directories');
  check('populated project tree reopens without a source editor');
  await open('hidden.go');
  await open('layout.go');
  await js(`(async()=>{
    const monaco=await import('/__workspace_editor.js');
    window.__layoutEditors=monaco.editor.getEditors().filter(e=>e.getDomNode()?.closest('[data-project-document]'));
    window.__layoutSample={calls:0,hidden:0,synchronousRender:0,ms:0};
    for(const editor of window.__layoutEditors){
      const layout=editor.layout.bind(editor),render=editor.render.bind(editor);
      let inLayout=false;
      editor.layout=(...args)=>{const start=performance.now();inLayout=true;try{
        const s=window.__layoutSample;s.calls++;if(!editor.getDomNode().getClientRects().length)s.hidden++;
        return layout(...args);
      }finally{inLayout=false;window.__layoutSample.ms+=performance.now()-start;}};
      editor.render=(...args)=>{if(inLayout)window.__layoutSample.synchronousRender++;return render(...args);};
    }
    window.__layoutActive=window.__layoutEditors.find(e=>e.getDomNode().getClientRects().length);
    window.__layoutActive.pushUndoStop();
    window.__layoutActive.executeEdits('layout-smoke',[{range:{startLineNumber:1,startColumn:1,endLineNumber:1,endColumn:1},text:'// unsaved layout draft\\n'}]);
    window.__layoutActive.pushUndoStop();
    window.__layoutActive.setPosition({lineNumber:120,column:4});
    window.__layoutActive.revealLineInCenter(120);
  })()`);
  await delay(600);
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Performance.enable');
  if (process.env.PUDDING_LAYOUT_PROFILE) await window.webContents.debugger.sendCommand('Profiler.enable');
  const metrics = async () => Object.fromEntries((await window.webContents.debugger.sendCommand('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  let before;
  const reports = [];
  const start = async () => {
    before = await metrics();
    if (process.env.PUDDING_LAYOUT_PROFILE) await window.webContents.debugger.sendCommand('Profiler.start');
    await js(`window.__layoutSample={calls:0,hidden:0,synchronousRender:0,ms:0};window.__layoutFrames=[];window.__layoutSampling=(window.__layoutSampling||0)+1;(()=>{const serial=window.__layoutSampling;let last=performance.now();function tick(now){if(window.__layoutSampling!==serial)return;window.__layoutFrames.push(now-last);last=now;requestAnimationFrame(tick)}requestAnimationFrame(tick)})()`);
  };
  const stop = async name => {
    const sample = await js(`(()=>{window.__layoutSampling++;const frames=window.__layoutFrames.slice().sort((a,b)=>a-b);return {...window.__layoutSample,frames:frames.length,p95:frames[Math.floor(frames.length*.95)],max:frames.at(-1)}})()`);
    const after = await metrics();
    for (const key of ['TaskDuration', 'LayoutDuration', 'RecalcStyleDuration', 'ScriptDuration']) sample[key] = Math.round((after[key] - before[key]) * 1000);
    reports.push({ name, ...sample });
    console.info('[project-layout]', name, JSON.stringify(sample));
    if (process.env.PUDDING_LAYOUT_PROFILE) {
      const { profile } = await window.webContents.debugger.sendCommand('Profiler.stop');
      fs.writeFileSync(path.join(reportDir, `${name}.cpuprofile`), JSON.stringify(profile));
    }
  };
  await start();
  for (let i = 0; i < 60; i++) {
    window.setContentSize(1200 + Math.round(240 * (1 + Math.sin(i * Math.PI / 15)) / 2), 820 + i % 10);
    await delay(24);
  }
  await delay(250);
  await stop('window-resize');
  await start();
  for (let i = 0; i < 3; i++) {
    for (const open of [false, true]) {
      await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(sessionID)},${open}))`);
      await delay(350);
    }
  }
  await stop('workspace-toggle');
  for (const sample of reports) {
    assert.equal(sample.hidden, 0, 'hidden editors do not lay out');
    assert.equal(sample.synchronousRender, 0, 'resize does not force an immediate editor render');
  }
  assert.ok(await js(`window.__layoutEditors.every(e=>e.getModel()&&!e.getModel().isDisposed())`), 'retains editor instances');
  assert.ok(await js(`window.__layoutActive.getValue().startsWith('// unsaved layout draft')`), 'retains unsaved draft');
  assert.equal(await js(`window.__layoutActive.getPosition().lineNumber`), 120, 'retains cursor');
  await js(`window.__layoutActive.focus();window.__layoutActive.trigger('layout-smoke','undo',null)`);
  await waitFor(() => js(`!window.__layoutActive.getValue().startsWith('// unsaved layout draft')`), 'undo after resizing');
  assert.equal(await js(`window.__layoutActive.getValue()`), content, 'retains undo history');
  assert.equal(fs.readFileSync(path.join(projectRoot, 'layout.go'), 'utf8'), content, 'does not save during resize');
  fs.writeFileSync(path.join(reportDir, 'project-layout.json'), JSON.stringify(reports, null, 2));
  window.webContents.debugger.detach();
  check('window resize and workspace toggles preserve source editor, draft, cursor and undo history');

  // Verify the shared layout path with real Git diffs as well as source files.
  const git = args => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-C', projectRoot, ...args], { stdio: 'pipe' });
  git(['init', '-b', 'main']);
  git(['config', 'user.name', 'Layout smoke']);
  git(['config', 'user.email', 'layout@example.invalid']);
  git(['add', '--', 'layout.go', 'hidden.go']);
  git(['commit', '-m', 'Disposable layout fixture']);
  for (const name of ['layout.go', 'hidden.go']) fs.writeFileSync(path.join(projectRoot, name), content.replace('fixture 120', 'changed fixture 120'));
  await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['session',${q(sessionID)},'project','git']}))`);
  await js(`document.querySelector('[data-project-workspace] nav button[aria-label="源代码管理"]').click()`);
  for (const name of ['hidden.go', 'layout.go']) {
    const button = `Array.from(document.querySelectorAll('[data-project-git-list] button')).find(el=>el.textContent===${q(name)})`;
    await waitFor(() => js(`Boolean(${button})`), `Git change ${name}`);
    await js(`${button}.click();${button}.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
    await waitFor(() => js(`Array.from(document.querySelectorAll('.monaco-diff-editor')).some(el=>el.checkVisibility())`), 'visible diff editor');
  }
  const diffSize = () => js(`(()=>{const el=Array.from(document.querySelectorAll('.monaco-diff-editor')).find(el=>el.checkVisibility());return el&&{editor:el.clientWidth,viewport:el.parentElement.clientWidth}})()`);
  window.setContentSize(1680, 960);
  await waitFor(async () => { const size = await diffSize(); return size?.editor > 0 && Math.abs(size.editor - size.viewport) <= 1; }, 'diff fills resized viewport');
  await js(`Array.from(document.querySelectorAll('[data-project-workspace] button[aria-label="并排对比"]')).find(el=>el.checkVisibility()).click()`);
  assert.equal(await js(`document.querySelectorAll('.monaco-diff-editor').length`), 2, 'both diff tabs are retained');
  await waitFor(() => js(`Array.from(document.querySelectorAll('.monaco-diff-editor')).filter(el=>el.checkVisibility()).length===1`), 'only the selected diff is visible');
  assert.ok(await js(`window.__layoutEditors.every(e=>e.getModel()&&!e.getModel().isDisposed())`), 'diff tabs retain source editor state');
  check('multiple Git diff tabs resize correctly and retain hidden source editors');

  window.setContentSize(1680, 640);
  const gitScrollGeometry = () => js(`(() => {
    const panel=document.querySelector('[data-project-git-list]');
    const repositories=panel.querySelector('[data-project-git-repositories]');
    const actions=panel.querySelector('[data-project-git-actions]');
    const changes=panel.querySelector('[data-project-git-changes]');
    return {repositories:repositories.getBoundingClientRect().top,actions:actions.getBoundingClientRect().top,
      scroll:changes.scrollTop,scrollable:changes.scrollHeight>changes.clientHeight,
      bottom:changes.getBoundingClientRect().bottom,panelBottom:panel.getBoundingClientRect().bottom,panelScroll:panel.scrollTop};
  })()`);
  await waitFor(async () => (await gitScrollGeometry()).scrollable, 'Git changes have an independent scroll viewport');
  const beforeScroll = await gitScrollGeometry();
  await js(`document.querySelector('[data-project-git-changes]').scrollTop=800`);
  await waitFor(async () => (await gitScrollGeometry()).scroll > 0, 'scroll Git file changes');
  const afterScroll = await gitScrollGeometry();
  assert.equal(afterScroll.repositories, beforeScroll.repositories, 'repository picker stays fixed');
  assert.equal(afterScroll.actions, beforeScroll.actions, 'commit input and actions stay fixed');
  assert.equal(afterScroll.panelScroll, 0, 'the whole Git panel does not scroll');
  assert.ok(afterScroll.bottom <= afterScroll.panelBottom + 1, 'changes fit within the available viewport');
  check('Git file changes scroll independently of the repositories and commit form');

  await js(`(async()=>{const {router}=await import('/src/main.tsx');router.options.context.queryClient.setQueryData(['settings'],{settings:{editor_font_size:'16',editor_line_height:'40'}})})()`);
  await waitFor(() => js(`import('/__workspace_editor.js').then(m=>m.editor.getEditors().filter(e=>e.getDomNode()).every(e=>e.getOption(m.editor.EditorOption.lineHeight)===24))`), 'source and diff editors apply automatic 1.5 line height');
  check('font size updates source and diff line height consistently and ignores retired overrides');
};
