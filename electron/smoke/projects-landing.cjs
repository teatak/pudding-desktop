const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({api, js, waitFor, click, clickText, input, check, screenshot, window, home, dialog}) => {
  const q = JSON.stringify;
  const landing = '[data-project-landing]';
  const modal = '[role="dialog"]';
  const nameInput = `${modal} input`;
  const directoryRow = (folder) => `${modal} [data-project-directory=${q(folder)}]`;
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
    assert.equal(await js(`document.querySelector(${q(directoryRow(folder))}).innerText.trim()`), path.basename(folder));
    await capture('projects-from-folder');
    await cancel();
    await click('[data-project-create]');
    assert.equal(await js(`document.querySelector(${q(nameInput)}).value`), '', 'fresh entry discards canceled folder/name');
    assert.equal(await js(`Boolean(document.querySelector(${q(directoryRow(folder))}))`), false);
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
    const ui = await require('./ui-text.cjs')(js, {
      add: 'project.addFolder', reorder: 'project.reorderDirectory',
      cancel: 'common.cancel', create: 'project.newConversation', edit: 'project.edit', remove: 'project.delete',
    });
    const extra = ['workspace-a', 'workspace-b'].map(parent => path.join(home, parent, 'service'));
    for (const dir of extra) fs.mkdirSync(dir, {recursive:true});
    const openDetail = async () => {
      await openHome();
      await click(`[data-projects-item=${q(linked.id)}]`);
    };
    await openDetail();
    const actions = await js("Array.from(document.querySelectorAll('[data-project-detail] header button'), button => [button.getAttribute('aria-label'), button.innerText.trim()])");
    assert.deepEqual(actions, [ui.text.create, ui.text.edit, ui.text.remove].map(name => [name, '']));
    await click(`[data-project-detail] button[aria-label=${q(ui.text.create)}]`);
    await assertDraft(linked.id);
    await openDetail();
    await click('[data-project-edit]');
    pickerResult = {canceled:false,filePaths:extra};
    await clickText(ui.text.add, `${modal} button`);
    await waitFor(() => js(`Boolean(document.querySelector(${q(directoryRow(extra[1]))}))`), 'both folders picked');
    const folderOrder = () => js(`Array.from(document.querySelectorAll('${modal} [data-project-directory]'), row => row.dataset.projectDirectory)`);
    const center = selector => js(`(() => {
      const rect = document.querySelector(${q(selector)}).getBoundingClientRect();
      return {x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2)};
    })()`);
    const handle = dir => `${directoryRow(dir)} button[aria-label=${q(ui.text.reorder.replace('{name}', dir))}]`;
    const folderLabel = dir => `${directoryRow(dir)} [tabindex="0"]:not(button)`;
    const send = event => window.webContents.sendInputEvent(event);
    const frame = () => js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    for (const dir of extra) {
      const label = folderLabel(dir);
      assert.equal(await js(`document.querySelector(${q(label)}).textContent`), 'service');
      send({type:'mouseMove', ...await center(label)});
      await waitFor(() => js(`document.querySelector('[role="tooltip"]')?.textContent === ${q(dir)}`), 'hover identifies the full path');
    }
    const primary = `${directoryRow(extra[0])} [data-project-make-primary]`;
    const buttonColors = () => js(`(() => {
      const style = getComputedStyle(document.querySelector(${q(primary)}));
      return [style.color, style.backgroundColor];
    })()`);
    for (const theme of ['light', 'dark']) {
      await js(`window.puddingElectronTheme.setTheme(${q(theme)})`);
      await waitFor(() => js(`document.documentElement.classList.contains('dark') === ${theme === 'dark'}`), theme);
      send({type:'mouseMove', ...await center(nameInput)});
      await frame();
      const idle = await buttonColors();
      send({type:'mouseMove', ...await center(primary)});
      await waitFor(async () => (await buttonColors()).every((color, index) => color !== idle[index]), 'primary action has visible hover feedback');
    }
    const from = await center(handle(extra[1]));
    const to = await center(handle(extra[0]));
    send({type:'mouseMove', ...from});
    send({type:'mouseDown', ...from, button:'left', clickCount:1});
    send({type:'mouseMove', x:from.x, y:from.y-8, button:'left'});
    await frame();
    send({type:'mouseMove', ...to, button:'left'});
    await frame();
    send({type:'mouseUp', ...to, button:'left', clickCount:1});
    const ordered = [folder, extra[1], extra[0]];
    await waitFor(async () => (await folderOrder())[1] === extra[1], 'drag reorders secondary folders');
    await click(`${modal} button[type="submit"]`);
    await waitFor(() => js(`!document.querySelector(${q(modal)})`), 'folder order saved');
    assert.deepEqual((await api(`/projects/${linked.id}`)).rootDirs, ordered);
    const contents = await js("document.querySelector('[data-project-detail]').innerText");
    assert.deepEqual(contents.split('\n').filter(line => ordered.includes(line)), ordered);
    await click('[data-project-edit]');
    assert.deepEqual(await folderOrder(), ordered);
    await js(`Promise.all(document.querySelector('[role="dialog"]').getAnimations().map(a=>a.finished))`);
    // Promote the second folder, then switch back to the original order.
    const reducedMotion = await js(`matchMedia('(prefers-reduced-motion: reduce)').matches`);
    for (const dir of [extra[1], folder]) {
      const motion = js(`new Promise(resolve => {
        const row = document.querySelector(${q(directoryRow(dir))});
        const frames = [row.getBoundingClientRect()];
        row.addEventListener('click', async () => {
          do {
            await new Promise(requestAnimationFrame);
            frames.push(row.getBoundingClientRect());
          } while (frames.length < 3 || row.getAnimations().length);
          resolve(frames.map(({x,y}) => ({x,y})));
        }, {once:true, capture:true});
      })`);
      await click(directoryRow(dir)+' [data-project-make-primary]');
      const positions = await motion;
      assert.equal((await folderOrder())[0], dir);
      assert.ok(positions.every(p => p.x === positions[0].x), 'promotion stays on the vertical axis');
      const moved = positions.some(p => p.y < positions[0].y && p.y > positions.at(-1).y);
      assert.equal(moved, !reducedMotion, 'promotion animates in both directions unless motion is reduced');
    }
    assert.deepEqual(await folderOrder(), ordered);
    check('switching the primary folder back and forth keeps vertical motion and respects reduced motion');

    // The smoke window opens inactive. Chromium hides :focus-visible in a background window.
    const debug = window.webContents.debugger;
    debug.attach('1.3');
    try {
      await debug.sendCommand('Emulation.setFocusEmulationEnabled', {enabled:true});
      await js(`document.querySelector(${q(folderLabel(extra[0]))}).focus()`);
      send({type:'keyDown', keyCode:'Tab'});
      send({type:'keyUp', keyCode:'Tab'});
      await waitFor(() => js(`document.querySelector(${q(primary)}).matches(':focus-visible')`), 'keyboard focus on the primary action');
      send({type:'keyDown', keyCode:'Return'});
      send({type:'char', keyCode:'\r'});
      send({type:'keyUp', keyCode:'Return'});
      await waitFor(async () => (await folderOrder())[0] === extra[0], 'keyboard promotion');
    } finally { debug.detach(); }
    assert.deepEqual(await folderOrder(), [extra[0], folder, extra[1]]);
    await cancel();
    assert.deepEqual((await api(`/projects/${linked.id}`)).rootDirs, ordered);
    check('same-named folders show their paths on hover; drag order persists and cancel discards a primary change');
    await click('[data-project-remove]');
    await clickText(ui.text.cancel, '[role="alertdialog"] button');
    await waitFor(() => js("!document.querySelector('[role=alertdialog]')"), 'removal confirmation dismissed');
    assert.equal((await api(`/projects/${linked.id}`)).id, linked.id);
    await click('[data-project-remove]');
    await clickText(ui.text.remove, '[role="alertdialog"] button');
    await waitFor(async () => !(await projects()).some(project => project.id === linked.id), 'confirmed removal');
    check('detail removal supports cancellation and removes the project after confirmation');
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
