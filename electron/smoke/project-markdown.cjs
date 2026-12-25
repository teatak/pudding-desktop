// Real project files, Core revision checks, native Chromium editing and watcher.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ api, js, waitFor, click, check, screenshot, window, sessionID, projectRoot }) => {
  const ui = await require('./ui-text.cjs')(js, {"save": "project.browserSave", "undo": "editor.undo", "redo": "editor.redo", "reference": "project.browserReferenceSelectionShort", "source": "project.browserSource", "markdown": "project.browserMarkdownEditor", "saveFirst": "project.browserSaveBeforeReference", "saved": "project.browserSaved", "reload": "project.browserReloadExternal"});
  const q = JSON.stringify;
  const filename = 'project-guide.md';
  const target = path.join(projectRoot, filename);
  const source = '\uFEFF---\r\ntitle: Keep metadata\r\n---\r\n\r\n# Project guide\r\n\r\nEditable 中文🙂 paragraph.\r\n\r\n[Relative](other.md#section)\r\n\r\n![Alt](assets/pixel.png "Caption")\r\n\r\n```go\r\npackage main\r\n```\r\n\r\n<!-- keep literal HTML -->\r\n';
  fs.mkdirSync(path.join(projectRoot, 'assets'));
  fs.writeFileSync(path.join(projectRoot, 'assets/pixel.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQq7jzHwAEnAJy8OqzJgAAAABJRU5ErkJggg==', 'base64'));
  fs.writeFileSync(target, source);
  fs.writeFileSync(path.join(projectRoot, 'other.md'), '# Other\n\n## Section\n\nLinked content.\n');
  const doc = '[data-project-document]:not([hidden])';
  const editor = `${doc} .pudding-crepe-content`;
  const save = `${doc} button${ui.aria.save}`;
  const requestFile = async name => {
    await js(`import('/src/state/projectRevealStore.ts').then(m=>m.requestProjectFileReveal({sessionID:${q(sessionID)},rootPath:${q(projectRoot)},relativePath:${q(name)}}))`);
    await waitFor(() => js(`[...document.querySelectorAll('button.pudding-workspace-tab-select[aria-pressed="true"]')].some(button=>button.textContent===${q(name)})`), 'requested project file selected');
  };
  const open = async name => {
    await requestFile(name);
    await waitFor(() => js(`Boolean(document.querySelector(${q(editor)})?.checkVisibility())`), 'project Crepe mounted', 30000);
  };
  const select = async (text, end = false) => {
    await js(`(()=>{const root=document.querySelector(${q(editor)});root.focus();const node=[...root.querySelectorAll('p,h1,h2')].find(e=>e.textContent===${q(text)});if(!node)throw Error('Missing paragraph');node.scrollIntoView({block:'center'});const range=document.createRange();range.selectNodeContents(node);${end ? 'range.collapse(false);' : ''}const selection=getSelection();selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));})()`);
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  };
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${q(sessionID)}}}))`);
  await open(filename);
  await waitFor(() => js(`document.querySelector(${q(editor)})?.textContent.includes('Editable 中文🙂 paragraph.')`), 'source rendered');
  assert.equal(await js(`document.querySelectorAll(${q(`${doc} .pudding-editor-document-title, ${doc} [data-page-title]`)}).length`), 0);
  assert.equal(await js(`document.querySelector(${q(save)}).disabled`), true, 'opening does not dirty the file');
  assert.equal(fs.readFileSync(target, 'utf8'), source);
  await waitFor(() => js(`document.querySelector(${q(`${editor} .pudding-markdown-image`)})?.naturalWidth>0`), 'relative project image resolves');
  check('project uses Crepe, displays only file content, and loads relative resources without rewriting Markdown');

  await select('Editable 中文🙂 paragraph.');
  await window.webContents.insertText('Changed 中文🙂 paragraph.');
  await waitFor(() => js(`!document.querySelector(${q(save)}).disabled`), 'native edit dirty');
  assert.equal(fs.readFileSync(target, 'utf8'), source, 'draft is not saved implicitly');
  await click(`${doc} button${ui.aria.undo}`);
  await waitFor(() => js(`document.querySelector(${q(save)}).disabled`), 'undo restores clean source');
  await select('Editable 中文🙂 paragraph.');
  await window.webContents.insertText('Changed 中文🙂 paragraph.');
  await select('Changed 中文🙂 paragraph.');
  await click(`${doc} .milkdown-toolbar [data-toolbar-item="reference"]`);
  await waitFor(() => js(`document.querySelector(${q(`${doc} [data-action-feedback]`)})?.textContent.includes(${q(ui.text.saveFirst)})`), 'unsaved selection explains itself in the file status bar');
  const refs = () => js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().drafts[${q(sessionID)}]?.projectReferences??[])`);
  assert.deepEqual(await refs(), []);
  check('native edits and undo preserve raw source; unsaved selection coordinates cannot reach the conversation');

  await click(save);
  const saved = source.replace('Editable', 'Changed');
  await waitFor(() => fs.readFileSync(target, 'utf8') === saved, 'save preserves BOM, CRLF, frontmatter and untouched blocks');
  await waitFor(() => js(`document.querySelector(${q(save)}).disabled`), 'save acknowledged');
  assert.equal(await js(`Array.from(document.querySelectorAll('[data-sonner-toast]')).some(e=>e.textContent.includes(${q(ui.text.saved)}))`), false, 'saving uses the file status bar without a toast');
  await select('Changed 中文🙂 paragraph.');
  await click(`${doc} button${ui.aria.reference}`);
  await waitFor(async () => (await refs()).length === 1, 'saved selection added');
  const reference = (await refs())[0];
  assert.equal(reference.path, filename);
  assert.equal(reference.startLine, 7);
  assert.equal(reference.startColumn, 1);
  check('saving writes the original file with exact unrelated bytes and enables correct source-line references');

  await click(`${doc} button${ui.aria.source}`);
  await waitFor(() => js(`Boolean(document.querySelector(${q(`${doc} .monaco-editor`)})?.checkVisibility())`), 'source mode', 30000);
  // Monaco ends a whole-line selection at column one of the following line.
  const action = `${doc} [data-project-selection-action]`;
  const selectLines = (first, last) => js(`(async () => {
    const { editor } = await import('/__workspace_editor.js');
    const code = editor.getEditors().find(e => e.getDomNode()?.checkVisibility());
    code.setSelection({ startLineNumber: ${first}, startColumn: 1, endLineNumber: ${last + 1}, endColumn: 1 });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const viewport = code.getDomNode().getBoundingClientRect();
    const button = document.querySelector(${q(action)}).getBoundingClientRect();
    const top = viewport.top + code.getTopForLineNumber(${first}) - code.getScrollTop();
    const bottom = viewport.top + code.getBottomForLineNumber(${last}) - code.getScrollTop();
    return { above: button.top >= viewport.top && button.bottom < top, below: button.top > bottom && button.bottom <= viewport.bottom };
  })()`);
  assert.ok((await selectLines(5, 5)).above, 'reference button stays above the selected line');
  await click(action);
  await waitFor(async () => (await refs()).length === 2, 'whole source line referenced');
  const line = (await refs())[1];
  assert.deepEqual([line.path, line.startLine, line.endLine], [filename, 5, 5]);
  assert.ok((await selectLines(1, 2)).below, 'near the top the button stays below the entire selection');
  check('source references exclude the next line and the action stays outside the selection');
  await click(`${doc} button${ui.aria.markdown}`);
  await waitFor(() => js(`document.querySelector(${q(editor)})?.textContent.includes('Changed 中文🙂 paragraph.')`), 'return to Crepe');
  await js(`window.__projectMarkdownRoot=document.querySelector(${q(editor)})`);
  await click(`${editor} a[href="other.md#section"]`);
  await waitFor(() => js(`document.querySelector(${q(editor)})?.textContent.includes('Linked content.')`), 'relative Markdown link opens');
  await open(filename);
  await waitFor(() => js(`document.querySelector(${q(editor)})?.textContent.includes('Changed 中文🙂 paragraph.')`), 'original project file returns');
  assert.equal(await js(`window.__projectMarkdownRoot===document.querySelector(${q(editor)})`), true, 'file switches retain Crepe instance');
  check('source switching and project links retain file drafts and per-file editor instances');

  const remote = saved.replace('Changed 中文🙂 paragraph.', 'External 中文🙂 paragraph.');
  // Simulate an atomic file replacement, as Core file tools and other editors do.
  const atomicWrite = text => { fs.writeFileSync(target + '.new', text); fs.renameSync(target + '.new', target); };
  atomicWrite(remote);
  await waitFor(() => js(`document.querySelector(${q(editor)})?.textContent.includes('External 中文🙂 paragraph.')`), 'filesystem replacement reaches clean editor');
  await select('External 中文🙂 paragraph.');
  await window.webContents.insertText('Local unsaved paragraph.');
  await waitFor(() => js(`!document.querySelector(${q(save)}).disabled`), 'local draft present');
  const conflict = remote.replace('External 中文🙂 paragraph.', 'Remote conflicting paragraph.');
  atomicWrite(conflict);
  await waitFor(() => js(`Boolean(document.querySelector(${q(`${doc} button`)})&&[...document.querySelectorAll(${q(`${doc} button`)})].some(e=>e.textContent===${q(ui.text.reload)}))`), 'external conflict visible');
  assert.equal(await js(`document.querySelector(${q(editor)}).textContent.includes('Local unsaved paragraph.')`), true);
  assert.equal(await js(`document.querySelector(${q(save)}).disabled`), true);
  assert.equal(fs.readFileSync(target, 'utf8'), conflict, 'local draft never overwrites remote content');
  const beforeConflictRefs = (await refs()).length;
  await select('Local unsaved paragraph.');
  await click(`${doc} button${ui.aria.reference}`);
  assert.equal((await refs()).length, beforeConflictRefs, 'conflicted selection is not referenced');
  await screenshot('project-markdown-conflict');
  await js(`Array.from(document.querySelectorAll(${q(`${doc} button`)})).find(e=>e.textContent===${q(ui.text.reload)}).click()`);
  await waitFor(() => js(`document.querySelector(${q(editor)})?.textContent.includes('Remote conflicting paragraph.')`), 'explicit reload resolves conflict');
  assert.equal(await js(`document.querySelector(${q(save)}).disabled`), true);
  check('atomic file changes refresh clean documents and preserve dirty drafts behind revision-conflict protection');

  // Verify the existing file API still owns persistence; no Studio item is created.
  const { roots } = await api(`/sessions/${sessionID}/project/tree`);
  const root = roots.find(root => root.path === projectRoot);
  const file = await api(`/sessions/${sessionID}/project/file?${new URLSearchParams({ rootID: root.id, path: filename })}`);
  assert.equal(file.content, conflict);
  assert.equal((await api('/studio/items')).items.length, 0);
  await screenshot('project-markdown-editor');
  check('project Markdown remains an ordinary file managed by Core file APIs');

  // Both editors have undo and redo. Only the Markdown toolbar offers
  // a selection reference. The read-only table preview has none of these.
  const toolbar = `${doc} [role="toolbar"]`;
  const editingButtons = { undo: ui.aria.undo, redo: ui.aria.redo, reference: ui.aria.reference };
  const toolbarGeometry = () => js(`(()=>{const bar=document.querySelector(${q(toolbar)}),save=document.querySelector(${q(save)});return {height:bar.getBoundingClientRect().height,saveRight:save.getBoundingClientRect().right}})()`);
  const toolbarActions = () => js(`Object.entries(${q(editingButtons)})
    .filter(([, selector]) => document.querySelector(${q(toolbar)}).querySelector('button' + selector))
    .map(([name]) => name)`);
  const markdownGeometry = await toolbarGeometry();
  assert.deepEqual(await toolbarActions(), ['undo', 'redo', 'reference']);
  fs.writeFileSync(path.join(projectRoot, 'toolbar.go'), 'package toolbar\n\nfunc example() {}\n');
  await requestFile('toolbar.go');
  await waitFor(() => js(`Boolean(document.querySelector(${q(`${doc} .monaco-editor`)})?.checkVisibility())`), 'source toolbar mounted');
  assert.deepEqual(await toolbarActions(), ['undo', 'redo'], 'source exposes history without rich-text actions');
  assert.deepEqual(await toolbarGeometry(), markdownGeometry);
  await screenshot('project-source-toolbar');
  // Tables offer both views. JSON opens directly in the source editor.
  fs.writeFileSync(path.join(projectRoot, 'toolbar.csv'), 'name,value\ntoolbar,42\n');
  await requestFile('toolbar.csv');
  await waitFor(() => js(`Boolean(document.querySelector(${q(`${doc} button${ui.aria.source}`)}))`), 'CSV preview toolbar mounted');
  assert.deepEqual(await toolbarActions(), [], 'preview hides editing actions');
  assert.deepEqual(await toolbarGeometry(), markdownGeometry);
  await screenshot('project-csv-preview-toolbar');
  await click(`${doc} button${ui.aria.source}`);
  await waitFor(() => js(`Boolean(document.querySelector(${q(`${doc} .monaco-editor`)})?.checkVisibility())`), 'CSV source mounted');
  assert.deepEqual(await toolbarActions(), ['undo', 'redo'], 'CSV source exposes history without rich-text actions');
  assert.deepEqual(await toolbarGeometry(), markdownGeometry);
  fs.writeFileSync(path.join(projectRoot, 'toolbar.json'), '{"name":"toolbar"}\n');
  await requestFile('toolbar.json');
  await waitFor(() => js(`Boolean(document.querySelector(${q(`${doc} .monaco-editor`)})?.checkVisibility())`), 'JSON source mounted');
  assert.deepEqual(await toolbarActions(), ['undo', 'redo'], 'JSON source exposes history without rich-text actions');
  assert.deepEqual(await toolbarGeometry(), markdownGeometry);
  await screenshot('project-json-source-toolbar');
  check('Markdown, source and table previews retain their own actions, toolbar geometry and save position');

  const originalSize = window.getContentSize();
  const originalTheme = await js(`import('/src/theme/theme.ts').then(m=>m.readStoredTheme())`);
  window.setContentSize(1100, 780);
  await open(filename);
  await waitFor(() => js(`(()=>{const bar=document.querySelector(${q(toolbar)}),r=bar.getBoundingClientRect();return [...bar.querySelectorAll('button')].every(button=>{const b=button.getBoundingClientRect();return b.width>0&&b.left>=r.left&&b.right<=r.right})})()`), 'narrow Markdown toolbar keeps actions visible');
  await screenshot('project-markdown-toolbar-narrow');
  await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))`);
  await waitFor(() => js(`document.documentElement.classList.contains('dark')`), 'dark theme applied');
  await screenshot('project-markdown-toolbar-dark');
  await js(`import('/src/theme/theme.ts').then(m=>m.setTheme(${q(originalTheme)}))`);
  window.setContentSize(...originalSize);
  check('narrow Markdown toolbar retains all actions in light and dark themes');

  for (const [index, value, anchor, head, literal] of [
    [1, '<div>**literal**</div>', 0, 3, '<div>**literal**</div>'],
    [2, '**bold**', 3, 0, '**bold**'],
    [3, '中文🙂', 0, 2, '中文🙂d'],
  ]) {
    const name = `inline-code-${index}.md`, filePath = path.join(projectRoot, name);
    const original = '# Retained\r\n\r\nUse `old` here.\r\n\r\nUntouched **block**.\r\n';
    const expected = original.replace('`old`', '`' + literal + '`');
    fs.writeFileSync(filePath, original);
    await open(name);
    await waitFor(() => js(`document.querySelector(${q(editor + ' code')})?.textContent==='old'`), 'project code ready');
    await js(`(()=>{const root=document.querySelector(${q(editor)}),code=root.querySelector('code');root.focus();getSelection().setBaseAndExtent(code.firstChild,${anchor},code.firstChild,${head});document.dispatchEvent(new Event('selectionchange'));})()`);
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await js(`(()=>{const data=new DataTransfer();data.setData('text/plain',${q(value)});document.querySelector(${q(editor)}).dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));})()`);
    await waitFor(() => js(`document.querySelector(${q(editor + ' code')})?.textContent===${q(literal)}`), 'project paste stays in code');
    await click(save);
    await waitFor(() => fs.readFileSync(filePath, 'utf8') === expected, 'literal code saved without changing other bytes');
    await waitFor(() => js(`document.querySelector(${q(save)}).disabled`), 'project code save acknowledged');
    await click(`${doc} button${ui.aria.undo}`);
    await waitFor(() => js(`document.querySelector(${q(editor + ' code')})?.textContent==='old'`), 'one undo restores code');
    await click(save);
    await waitFor(() => fs.readFileSync(filePath, 'utf8') === original, 'undo saved original source');
    await waitFor(() => js(`document.querySelector(${q(save)}).disabled`), 'undo save acknowledged');
    await click(`${doc} button${ui.aria.redo}`);
    await waitFor(() => js(`document.querySelector(${q(editor + ' code')})?.textContent===${q(literal)}`), 'redo restores literal paste');
    await click(save);
    await waitFor(() => fs.readFileSync(filePath, 'utf8') === expected, 'redo saved');
    await waitFor(() => js(`document.querySelector(${q(save)}).disabled`), 'redo save acknowledged');
    await js(`(()=>{window.__closedCodeEditor=document.querySelector(${q(editor)});const close=[...document.querySelectorAll('button.pudding-workspace-tab-close')].find(button=>button.getAttribute('aria-label')?.endsWith(${q(' ' + name)}));if(!close)throw Error('Missing file close');close.click()})()`);
    await waitFor(() => js('!document.contains(window.__closedCodeEditor)'), 'file editor unmounted');
    await open(name);
    await waitFor(() => js(`document.querySelector(${q(editor + ' code')})?.textContent===${q(literal)}`), 'fresh file read keeps code mark');
    assert.equal(fs.readFileSync(filePath, 'utf8'), expected);
    check(`project inline code ${index}: literal paste, save, one undo, redo and fresh read preserve format and unrelated bytes`);
  }
};
