const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ api, js, waitFor, click, dialog, check, window, home, sessionID, projectRoot }) => {
  const ui = await require('./ui-text.cjs')(js, {
    open: 'workspace.open', unsupported: 'project.browserUnsupportedFile', untitled: 'project.untitled', close: 'project.browserCloseTab', name: 'project.browserEntryName', save: 'project.browserSave',
    project: 'project.browserFiles', session: 'workspace.sessionFiles', failed: 'project.saveFailed', create: 'project.browserNewFile',
  });
  const q = JSON.stringify;
  const wc = window.webContents;
  const editor = `import('/__workspace_editor.js').then(({editor})=>editor.getEditors().find(e=>e.getDomNode()?.getBoundingClientRect().width>0))`;

  const visible = selector => js(`!!document.querySelector(${q(selector)})?.getBoundingClientRect().width`);
  const key = (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode, modifiers });
  };
  async function mouse(source, button, count = 1) {
    const { x, y } = await js(`(() => {
      const r = (${source}).getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    const zoom = wc.getZoomFactor();
    const point = { x: Math.round(x * zoom), y: Math.round(y * zoom) };
    wc.sendInputEvent({ type: 'mouseMove', ...point });
    for (let clickCount = 1; clickCount <= count; clickCount++) {
      for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...point, button, clickCount });
    }
  }
  async function open(id, label) {
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${q(id)}}}))`);
    await click('button' + ui.aria.open);
    const card = '[data-workspace-library][aria-hidden=false] [data-workspace-project-open]';
    await waitFor(() => js(`document.querySelector(${q(card)})?.textContent.includes(${q(label)})`), 'file entry');
    await waitFor(() => js(`!document.querySelector('[data-transition=opening]')`), 'workspace opened');
    await click(card);
    await waitFor(() => visible('[data-project-workspace] button[aria-keyshortcuts]'), 'file start');
  }
  async function typeDraft(text) {
    await waitFor(() => js(`${editor}.then(e=>e?.hasTextFocus() && e.getValue()==='')`), 'empty editor focused');
    if (text) await wc.insertText(text);
    await waitFor(() => js(`${editor}.then(e=>e?.getValue()===${q(text)})`), 'draft typed');
  }
  // Exercise the real shortcut, IPC and disk writes, substituting only the OS panel choice.
  async function submit(name) {
    const original = dialog.showSaveDialog;
    let defaultPath;
    dialog.showSaveDialog = async (owner, options) => {
      assert.equal(owner, window);
      defaultPath = options.defaultPath;
      return name ? { canceled: false, filePath: path.resolve(path.dirname(defaultPath), name) } : { canceled: true };
    };
    try {
      key('S', [process.platform === 'darwin' ? 'meta' : 'control']);
      await waitFor(() => Boolean(defaultPath), 'native save panel');
      await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      return defaultPath;
    } finally {
      dialog.showSaveDialog = original;
    }
  }
  window.setContentSize(1440, 920);
  fs.mkdirSync(path.join(projectRoot, 'notes', 'subfolder'), { recursive: true });
  await open(sessionID, ui.text.project);
  await click('[data-project-workspace] button[aria-keyshortcuts]');
  const closeDraft = 'button[aria-label=' + q(ui.text.close + ' ' + ui.text.untitled + '-1') + ']';
  const emptyStart = '[data-project-workspace] button[aria-keyshortcuts]';
  for (const cleared of [false, true]) {
    await typeDraft(cleared ? 'temporary' : '');
    if (cleared) {
      const toolbar = await require('./ui-text.cjs')(js, {undo:'editor.undo',redo:'editor.redo',wrap:'transcript.codeWrap',find:'browser.findPlaceholder',plain:'project.plainText'});
      const action = name => '[data-project-workspace] [role=toolbar] button' + toolbar.aria[name] + ':enabled';
      assert.ok(await js(`document.body.innerText.includes(${q(toolbar.text.plain)})`));
      await click(action('undo'));
      await waitFor(() => js(`${editor}.then(e=>e.getValue()==='')`), 'undo draft typing');
      await click(action('redo'));
      await waitFor(() => js(`${editor}.then(e=>e.getValue()==='temporary')`), 'redo draft typing');
      await click(action('wrap'));
      await waitFor(() => js(`${editor}.then(e=>e.getRawOptions().wordWrap==='on')`), 'toggle draft wrapping');
      await click(action('find'));
      await waitFor(() => js("document.activeElement.tagName==='INPUT'"), 'open draft search');
      key('Escape');
      await waitFor(() => js(`${editor}.then(e=>e.hasTextFocus())`), 'close draft search');
      check('draft toolbar can undo, redo, wrap and search');
      await js(`${editor}.then(e=>e.setValue(''))`);
      await waitFor(() => js(`${editor}.then(e=>e.getValue()==='')`), 'draft cleared');
    }
    await click(closeDraft);
    await waitFor(() => visible(emptyStart), 'blank draft closed directly');
    assert.equal(await visible('[role="alertdialog"]'), false);
    await click(emptyStart);
  }
  check('blank and cleared drafts close without a prompt or a leftover tab');
  const text = 'Electron 中文 test 🙂';
  await typeDraft(text);
  await click(closeDraft);
  await waitFor(() => visible('[role="alertdialog"]'), 'edited draft warns before close');
  key('Escape');
  await waitFor(async () => !(await visible('[role="alertdialog"]')), 'cancel close');
  await js(`${editor}.then(e=>e.focus())`);
  check('nonempty draft still prompts before close');
  const file = path.join(projectRoot, 'notes', 'test.txt');
  fs.writeFileSync(file, 'original');
  const suggested = await submit();
  assert.equal(fs.realpathSync(path.dirname(suggested)), fs.realpathSync(projectRoot));
  assert.equal(await js(`${editor}.then(e=>e.getValue())`), text);
  check('native panel starts in project and cancellation retains content');
  await submit('notes/test.txt');
  await waitFor(() => js(`!!document.querySelector('[data-sonner-toast]')`), 'conflict feedback');
  assert.equal(fs.readFileSync(file, 'utf8'), 'original');
  assert.equal(await js(`${editor}.then(e=>e.getValue())`), text);
  check('a conflict preserves the original file and allows retry');
  await submit('notes/other.txt');
  const saved = path.join(projectRoot, 'notes', 'other.txt');
  await waitFor(() => fs.existsSync(saved) && fs.readFileSync(saved, 'utf8') === text, 'saved project content');
  await waitFor(() => js(`${editor}.then(e=>e?.getValue()===${q(text)} && !document.querySelector('[role="dialog"]'))`), 'saved editor');
  check('project draft saved to a subdirectory');
  const row = name => `Array.from(document.querySelectorAll('[data-project-tree] button')).find(b=>b.textContent===${q(name)})`;
  const selected = name => waitFor(() => js(`${row(name)}?.getAttribute('aria-current')==='page'`), 'selected ' + name);
  await selected('other.txt');
  await waitFor(() => js(`${editor}.then(e=>e?.getValue()===${q(text)})`), 'first save editor loaded');
  assert.ok(await js(`${editor}.then(e=>e.hasTextFocus() && e.getPosition().column===${text.length + 1})`), 'first save retains typing position');
  await wc.insertText('!');
  key('S', [process.platform === 'darwin' ? 'meta' : 'control']);
  await waitFor(() => fs.readFileSync(saved, 'utf8') === text + '!', 'continued editing saved');
  check('first save keeps the editor ready for continued typing and saving');
  await js(`document.querySelector('button[aria-label=' + JSON.stringify(${q(ui.text.close + ' other.txt')}) + ']').click()`);
  await waitFor(() => visible('[data-project-workspace] button[aria-keyshortcuts]'), 'closed saved file');
  async function drop(files) {
    const rect = await js(`document.querySelector('[data-project-workspace] section').getBoundingClientRect().toJSON()`);
    wc.debugger.attach('1.3');
    try {
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await wc.debugger.sendCommand('Input.dispatchDragEvent', {
          type, x: rect.x + rect.width / 2, y: rect.y + 40, data: { items: [], files, dragOperationsMask: 1 },
        });
      }
    } finally { wc.debugger.detach(); }
  }
  const binary = path.join(home, 'binary.bin');
  fs.writeFileSync(binary, Buffer.from([0, 255, 0, 1]));
  await drop([binary]);
  await waitFor(() => js(`Array.from(document.querySelectorAll('[data-sonner-toast]')).some(el=>el.textContent.includes(${q(ui.text.unsupported)}))`), 'unsupported drop feedback');
  assert.ok(await visible(emptyStart));
  const outside = path.join(home, 'drop.txt');
  const originalRoots = (await api('/sessions/' + sessionID + '/project/tree')).roots;
  fs.writeFileSync(outside, '\uFEFFoutside preview');
  await drop([outside]);
  await waitFor(() => js(`${editor}.then(e=>e?.getValue()==='outside preview' && !e.getRawOptions().readOnly)`), 'editable external drop');
  await js(`${editor}.then(e=>{e.focus();e.setValue('edited outside')})`);
  key('S', [process.platform === 'darwin' ? 'meta' : 'control']);
  await waitFor(() => fs.readFileSync(outside, 'utf8') === '\uFEFFedited outside', 'write back with BOM');
  await waitFor(() => js(`!document.querySelector('[data-project-document]:not([hidden]) button'+${q(ui.aria.save)}+':enabled')`), 'external save acknowledged');
  await js(`${editor}.then(e=>{e.focus();e.setValue('keep my edits')})`);
  fs.writeFileSync(outside, 'changed elsewhere');
  key('S', [process.platform === 'darwin' ? 'meta' : 'control']);
  const conflict = await require('./ui-text.cjs')(js, { overwrite: 'project.browserOverwriteExternal' });
  const overwrite = `Array.from(document.querySelectorAll('[data-project-document] button')).find(b=>b.textContent===${q(conflict.text.overwrite)})`;
  await waitFor(() => js(`!!${overwrite}`), 'external save conflict');
  assert.equal(fs.readFileSync(outside, 'utf8'), 'changed elsewhere');
  assert.equal(await js(`${editor}.then(e=>e.getValue())`), 'keep my edits');
  await js(`${overwrite}.click()`);
  await waitFor(() => fs.readFileSync(outside, 'utf8') === 'keep my edits', 'explicit overwrite');
  assert.deepEqual((await api('/sessions/' + sessionID + '/project/tree')).roots, originalRoots);
  check('external edits save in place, preserve BOM and require confirmation on conflict');
  await js(`document.querySelector('button[aria-label=' + JSON.stringify(${q(ui.text.close + ' drop.txt')}) + ']').click()`);
  await waitFor(() => visible(emptyStart), 'closed external preview');
  await drop([saved]);
  await selected('other.txt');
  check('file drops reject binary, edit external text and open project files');
  await waitFor(() => js(`${editor}.then(e=>e?.getValue()===${q(text + "!")})`), 'reopened content');
  check('saved file revealed, closed, reopened and verified');
  const folder = '[data-project-directory-path=' + q(path.dirname(saved)) + ']';
  await mouse(`document.querySelector(${q(folder)})`, 'right');
  const create = `Array.from(document.querySelectorAll('[role=menuitem]')).find(b=>b.textContent===${q(ui.text.create)})`;
  await waitFor(() => js(`!!${create}`), 'folder creation action');
  await mouse(create, 'left');
  const inline = '[data-project-tree] input' + ui.aria.name;
  await waitFor(() => js(`document.activeElement?.matches(${q(inline)})`), 'inline name focused');
  await waitFor(() => js(`(() => {
    const dir = document.querySelector('[data-project-directory-path=' + JSON.stringify(${q(path.join(projectRoot, 'notes', 'subfolder'))}) + ']');
    const input = document.querySelector(${q(inline)});
    const first = ${row('other.txt')};
    return dir && input && first && dir.getBoundingClientRect().bottom <= input.getBoundingClientRect().top &&
      input.getBoundingClientRect().bottom <= first.getBoundingClientRect().top;
  })()`), 'new file input below sibling folders and above files');
  await wc.insertText('inline.txt');
  key('Enter');
  await selected('inline.txt');
  await waitFor(() => js(`${editor}.then(e=>e?.getValue()==='')`), 'inline file loaded');
  const inlineFile = path.join(projectRoot, 'notes', 'inline.txt');
  assert.equal(fs.readFileSync(inlineFile, 'utf8'), '');
  await waitFor(() => js(`${editor}.then(e=>e?.hasTextFocus())`), 'new editor ready for typing');
  await wc.insertText('second note');
  await waitFor(() => js(`${editor}.then(e=>e?.getValue()==='second note')`), 'inline file edited');
  await click('[data-project-document]:not([hidden]) button' + ui.aria.save);
  await waitFor(() => fs.readFileSync(inlineFile, 'utf8') === 'second note', 'inline file saved');
  check('right-click, inline filename, Enter, edit and save button');
  await mouse(`document.querySelector(${q(folder)})`, 'right');
  await waitFor(() => js(`!!${create}`), 'new Markdown action');
  await mouse(create, 'left');
  await waitFor(() => js(`document.activeElement?.matches(${q(inline)})`), 'Markdown filename focused');
  await wc.insertText('inline.md');
  key('Enter');
  await selected('inline.md');
  await waitFor(() => js(`document.activeElement?.isContentEditable && !!document.activeElement.closest('[data-project-document]')`), 'Markdown editor focused');
  await wc.insertText('Markdown note');
  const md = path.join(projectRoot, 'notes', 'inline.md');
  await click('[data-project-document]:not([hidden]) button:not(:disabled)' + ui.aria.save);
  await waitFor(() => fs.readFileSync(md, 'utf8').trim() === 'Markdown note', 'Markdown saved');
  check('inline Markdown creation focuses the editor and saves text');
  const external = path.join(home, 'outside.txt');
  const before = await api('/sessions/' + sessionID + '/project/tree');
  await js(`${row('inline.md')}.focus()`);
  key('N', [process.platform === 'darwin' ? 'meta' : 'control']);
  await typeDraft('external draft');
  await submit(path.join(home, 'missing-folder', 'outside.txt'));
  await waitFor(() => js(`Array.from(document.querySelectorAll('[data-sonner-toast]')).some(el=>el.textContent.includes(${q(ui.text.failed)}))`), 'save failure visible');
  assert.equal(await js(`${editor}.then(e=>e.getValue())`), 'external draft');
  check('unavailable destination leaves the draft intact for retry');
  await submit(external);
  await waitFor(() => fs.existsSync(external) && fs.readFileSync(external, 'utf8') === 'external draft', 'external save');
  await selected('inline.md');
  const after = await api('/sessions/' + sessionID + '/project/tree');
  assert.deepEqual(after.roots, before.roots);
  assert.equal(await js(`!!${row('outside.txt')}`), false);
  check('external save closes the draft without adding files or directory permissions to project');
  const chat = await api('/sessions', 'POST', { provider: 'mock', model: 'mock', title: 'Empty chat' });
  await open(chat.id, ui.text.session);
  await mouse(`document.querySelector('[data-project-workspace] section')`, 'left', 2);
  await typeDraft('first note');
  await submit('first.txt');
  await waitFor(async () => {
    const { roots } = await api('/sessions/' + chat.id + '/project/tree');
    return roots.some(root => root.temporary && fs.existsSync(path.join(root.path, 'first.txt')) &&
      fs.readFileSync(path.join(root.path, 'first.txt'), 'utf8') === 'first note');
  }, 'first file in session');
  check('double-click and first save in an empty session');
};
