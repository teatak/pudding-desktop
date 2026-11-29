const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({api, js, waitFor, click, clickText, input, check, screenshot, window, home, dialog}) => {
  const q = JSON.stringify;
  const landing = '[data-project-landing]';
  const modal = '[role="dialog"]';
  const nameInput = `${modal} input`;
  const capture = async (name) => {
    // DOM state can precede the compositor during theme/dialog transitions.
    await js('new Promise(resolve => setTimeout(resolve, 300))');
    await screenshot(name);
  };
  const projects = async () => (await api('/projects')).projects;
  const openHome = async () => {
    await js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{view:'projects'}}))`);
    await waitFor(() => js(`Boolean(document.querySelector(${q(landing)}))`), 'project home');
  };
  const invalidate = () => js(`import('/src/main.tsx').then(({router}) => router.options.context.queryClient.invalidateQueries({queryKey:['projects']}))`);
  const cancel = async () => {
    await clickText('取消', `${modal} button`);
    await waitFor(() => js(`!document.querySelector(${q(modal)})`), 'creation dismissed');
  };
  const assertDraft = async (projectID) => waitFor(() => js(`import('/src/main.tsx').then(({router}) => {
    const s=router.state.location.search; return s.draft==='1' && s.project===${q(projectID)};
  })`), 'created project opens a scoped conversation draft');
  assert.equal((await projects()).length, 0, 'disposable daemon starts without projects');
  await openHome();
  assert.equal(await js(`document.querySelectorAll('${landing} input, ${landing} form').length`), 0);
  assert.equal(await js(`document.querySelectorAll('[data-project-create]').length`), 1, 'no duplicate creation action');

  for (const theme of ['light', 'dark']) {
    await js(`window.puddingElectronTheme.setTheme(${q(theme)})`);
    await waitFor(() => js(`document.documentElement.classList.contains('dark') === ${theme === 'dark'}`), theme);
    for (const width of [1440, 900]) {
      window.setContentSize(width, 800);
      await waitFor(() => js(`innerWidth === ${width}`), 'window resized');
      const geometry = await js(`(() => {
        const cards=[...document.querySelectorAll('[data-project-empty] > button')];
        return {rects:cards.map(c=>c.getBoundingClientRect().toJSON()),
          clipped:cards.some(c=>[...c.querySelectorAll('.truncate')].some(t=>t.scrollWidth>t.clientWidth)),
          overflow:document.documentElement.scrollWidth>innerWidth};
      })()`);
      assert.equal(geometry.rects.length, 2);
      assert.equal(geometry.clipped, false);
      assert.equal(geometry.overflow, false);
      assert.equal(geometry.rects[0].height, geometry.rects[1].height);
      await capture(`projects-empty-${theme}-${width}`);
    }
  }
  check('empty project home: shared card styling, light/dark and narrow/wide layouts');
  window.setContentSize(1440, 800);
  await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('en'))`);
  await waitFor(() => js(`document.querySelector('[data-project-from-folder]')?.innerText.includes('Start from a folder')`), 'English actions');
  await capture('projects-empty-en');
  await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))`);
  const headingBefore = await js(`document.querySelector('${landing} h2').getBoundingClientRect().toJSON()`);

  // Keep the real IPC/creation flow; only supply the OS picker's result.
  const originalPicker = dialog.showOpenDialog;
  let pickerResult = {canceled:true,filePaths:[]}, pickerCalls = 0;
  dialog.showOpenDialog = async () => { pickerCalls++; return pickerResult; };
  const folder = path.join(home, '本地资料');
  fs.mkdirSync(folder);
  try {
    await click('[data-project-from-folder]');
    await waitFor(() => pickerCalls === 1, 'native picker invoked');
    assert.equal(await js(`Boolean(document.querySelector(${q(modal)}))`), false);
    assert.equal((await projects()).length, 0);
    check('canceled folder picker neither creates a project nor opens a form');

    pickerResult = {canceled:false,filePaths:[folder]};
    await click('[data-project-from-folder]');
    await waitFor(() => js(`document.querySelector(${q(nameInput)})?.value === '本地资料'`), 'folder name prefilled');
    assert.ok(await js(`document.querySelector(${q(modal)}).innerText.includes(${q(folder)})`));
    await capture('projects-from-folder');
    await cancel();
    await click('[data-project-create]');
    assert.equal(await js(`document.querySelector(${q(nameInput)}).value`), '', 'fresh entry discards canceled folder/name');
    assert.equal(await js(`document.querySelector(${q(modal)}).innerText.includes(${q(folder)})`), false);
    await input(nameInput, '仅对话项目');
    await click(`${modal} button[type="submit"]`);
    await waitFor(async () => (await projects()).length === 1, 'project without folders created');
    const plain = (await projects())[0];
    assert.deepEqual(plain.rootDirs, []);
    await assertDraft(plain.id);
    await openHome();
    const headingAfter = await js(`document.querySelector('${landing} h2').getBoundingClientRect().toJSON()`);
    assert.equal(headingAfter.x, headingBefore.x);
    assert.equal(headingAfter.y, headingBefore.y);
    await capture('projects-populated');
    check('optional folders, canceled drafts reset, shared landing geometry after first creation');

    await api(`/projects/${plain.id}`, 'DELETE');
    await invalidate();
    await waitFor(() => js(`Boolean(document.querySelector('[data-project-from-folder]'))`), 'empty state returns');
    await click('[data-project-from-folder]');
    await waitFor(() => js(`document.querySelector(${q(nameInput)})?.value === '本地资料'`), 'fresh folder entry');
    await input(nameInput, '我的资料');
    await click(`${modal} button[type="submit"]`);
    await waitFor(async () => (await projects()).some(p=>p.name==='我的资料'), 'folder project confirmed');
    const linked = (await projects())[0];
    assert.deepEqual(linked.rootDirs, [folder]);
    await assertDraft(linked.id);
    check('folder entry confirms an editable name and retains the selected directory');
    await api(`/projects/${linked.id}`, 'DELETE');
    await invalidate();
  } finally {
    dialog.showOpenDialog = originalPicker;
  }

  const dropFolder = async () => {
    const rect = await js(`document.querySelector(${q(landing)}).getBoundingClientRect().toJSON()`);
    const debug = window.webContents.debugger;
    debug.attach('1.3');
    try {
      for (const type of ['dragEnter','dragOver','drop']) {
        await debug.sendCommand('Input.dispatchDragEvent', {
          type, x:rect.x+rect.width/2, y:rect.y+rect.height/2,
          data:{items:[],files:[folder],dragOperationsMask:1},
        });
      }
    } finally { debug.detach(); }
  };
  await openHome();
  await waitFor(() => js(`Boolean(document.querySelector('[data-project-empty]'))`), 'empty before folder drop');
  await dropFolder();
  await waitFor(async () => (await projects()).length === 1, 'whole-page folder drop creates project');
  const dropped = (await projects())[0];
  assert.deepEqual(dropped.rootDirs, [folder]);
  await assertDraft(dropped.id);
  await openHome();
  await dropFolder();
  await assertDraft(dropped.id);
  assert.equal((await projects()).length, 1, 'same folder opens existing project without duplication');
  check('real Chromium folder drop works on both empty and populated home and reuses matching projects');
};
