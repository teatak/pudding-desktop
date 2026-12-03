// Isolated local fixture: no network, no Pudding data, no forced AX enablement.
const {app, BrowserWindow, Menu, clipboard, ClipboardItem, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv[2];
const label = process.argv[3];
app.setPath('userData', path.join(dir, label));
let win;
let clipboardBefore;
let lastDraftPaste;
let restoringClipboard = false;
// Simulate normal renderer work overlapping Electron's two-second native AX
// debounce. Do not pre-enable accessibility: the real Helper must do that.
if (process.argv.includes('--ax-startup-delay')) {
  app.once('accessibility-support-changed', () => {
    fs.writeFileSync(path.join(dir,label+'.ax-startup.json'), JSON.stringify({requestedAt:Date.now()}));
    setTimeout(() => {
      void win.webContents.executeJavaScript(`(() => {
        const startedAt=Date.now(); while(Date.now()-startedAt<400) {}
        return {startedAt,endedAt:Date.now()};
      })()`).then(
        timing=>fs.writeFileSync(path.join(dir,label+'.ax-startup.json'),JSON.stringify(timing)),
        error=>fs.writeFileSync(path.join(dir,label+'.ax-startup.json'),JSON.stringify({error:error.message})));
    }, 1850);
  });
}
// Read-only test oracle over the private parent/child IPC channel. It avoids
// starting another screen capture merely to check the actual edited value.
process.on('message',async message=>{
  if(message?.type!=='snapshot'||!win||win.isDestroyed())return;
  try {
    const state=await win.webContents.executeJavaScript("({value:document.querySelector('#editor').value,selectionStart:document.querySelector('#editor').selectionStart,selectionEnd:document.querySelector('#editor').selectionEnd,events:window.events})");
    process.send?.({id:message.id,state});
  }catch(error){process.send?.({id:message.id,error:error.message});}
});
app.whenReady().then(async () => {
  if (process.argv.includes('--native-alert')) {
    fs.writeFileSync(path.join(dir,label+'.json'),JSON.stringify({pid:process.pid}));
    void dialog.showMessageBox({message:'Computer Use isolated native alert',buttons:['OK']}).then(result=>{
      fs.writeFileSync(path.join(dir,label+'.native-result.json'),JSON.stringify(result));
      app.quit();
    });
    return;
  }
  if (process.argv.includes('--native-dialog')) {
    const emptyDirectory=path.join(dir,'native-dialog-empty');
    fs.mkdirSync(emptyDirectory,{recursive:true});
    fs.writeFileSync(path.join(dir,label+'.json'),JSON.stringify({pid:process.pid}));
    void dialog.showOpenDialog({defaultPath:emptyDirectory,properties:['openFile']}).then(()=>app.quit());
    return;
  }
  win = new BrowserWindow({width:740,height:500,title:`CU ${label}`,webPreferences:{contextIsolation:true,nodeIntegration:false}});
  win.webContents.on('console-message', details=>{
    if(details.message.startsWith('CU_EVENT:')) fs.appendFileSync(path.join(dir,label+'.events.jsonl'),details.message.slice(9)+'\n');
    if(details.message.startsWith('CU_DRAFT:')) fs.writeFileSync(path.join(dir,label+'.draft.json'),details.message.slice(9));
    if(details.message.startsWith('CU_NOTE:')) fs.writeFileSync(path.join(dir,label+'.note.json'),details.message.slice(8));
    if(details.message.startsWith('CU_PASTED:')) lastDraftPaste = JSON.parse(details.message.slice(10));
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'Fixture',submenu:[{role:'quit'}]},
    {label:'Edit',submenu:[{role:'undo'},{role:'redo'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]},
    {label:'Test',submenu:[{label:'Find',accelerator:'Command+F',click:()=>win.webContents.executeJavaScript("document.querySelector('dialog').showModal();document.querySelector('#find').focus()")}]},
  ]));
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>CU ${label}</title></head>
  <body><h1>Computer Use isolated fixture</h1><label>Editor<input id="editor" aria-label="CU editor" value="initial"></label>
  <label>Next<input id="next" aria-label="CU next"></label><label>Password<input id="secret" type="password" aria-label="CU secure" value="fixture-secret"></label>
  <p id="status" aria-live="polite">ready</p><dialog><label>Find<input id="find" aria-label="CU find"></label></dialog>
  <div role="group" aria-label="Draft controls"><button id="edit">Edit draft</button><button id="details">Open details</button></div>
  <script>window.events=[]; for(const type of ['input','keydown','compositionstart','compositionupdate','compositionend'])document.addEventListener(type,e=>{const item={type,key:e.key,data:e.data,composing:e.isComposing,trusted:e.isTrusted};events.push(item);console.log('CU_EVENT:'+JSON.stringify(item));});
  document.querySelector('#edit').onclick = () => document.querySelector('#next').focus();
  document.querySelector('#details').onclick = () => {
    const detail = window.open('about:blank', 'details', 'width=360,height=240');
    detail.document.title = 'Draft details';
    detail.focus();
  };
  document.querySelector('dialog').addEventListener('close',()=>document.querySelector('#status').textContent='dialog closed');</script></body></html>`;
  await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
  if (process.argv.includes('--background-text')) {
    await win.webContents.executeJavaScript(`(() => {
      const draft = document.createElement('div');
      draft.setAttribute('role', 'textbox');
      draft.setAttribute('aria-multiline', 'true');
      draft.contentEditable = 'true';
      draft.style.whiteSpace = 'pre-wrap';
      draft.dataset.prefix = '\\u200b\\n\\n';
      draft.dataset.suffix = '\\u200b\\n';
      const style = document.createElement('style');
      style.textContent = '[data-prefix]::before { content: attr(data-prefix); } [data-suffix]::after { content: attr(data-suffix); }';
      document.head.append(style);
      document.body.append(draft);
    })()`);
  }
  if (process.argv.includes('--chat-draft')) {
    await win.webContents.executeJavaScript(`(() => {
      document.body.innerHTML = '<div id="history" style="height:80px;overflow:auto"></div><div role="textbox" aria-multiline="true" aria-label="Chat A" id="draft" contenteditable="true">前缀<b>旧字</b>后缀</div>';
      const history = document.querySelector('#history');
      for (let i = 0; i < 1200; i++) history.appendChild(document.createElement('p')).textContent = 'History ' + i;
      const draft = document.querySelector('#draft');
      document.addEventListener('paste', e => console.log('CU_PASTED:' + JSON.stringify(e.clipboardData.getData('text/plain'))));
      for (let i = 0; i < 6; i++) {
        const group = document.createElement('div');
        group.setAttribute('role','group');
        group.ariaLabel = 'Editor section ' + i;
        draft.replaceWith(group);
        group.append(draft);
      }
      let pastes = 0, returns = 0;
      const report = () => console.log('CU_DRAFT:' + JSON.stringify({
        text:draft.textContent, bold:draft.querySelector('b')?.textContent, recipient:draft.ariaLabel, pastes, returns
      }));
      draft.addEventListener('paste', e => { pastes++; if (draft.ariaLabel === 'Chat B') e.preventDefault(); report(); });
      draft.addEventListener('input', report);
      const section = document.createElement('section');
      section.innerHTML = '<h2>Notebook A</h2><div role="textbox" aria-multiline="true" contenteditable="true" data-hint="Write a note 🙂"><div>\u200b</div></div><textarea>untouched</textarea>';
      document.body.append(section);
      const heading = section.querySelector('h2');
      const note = section.querySelector('[contenteditable]');
      const other = section.querySelector('textarea');
      const style = document.createElement('style');
      style.textContent = '[data-hint]::before { content: attr(data-hint); display:block; }';
      document.head.append(style);
      let notePastes = 0, dropFirstLine = false;
      const reportNote = () => console.log('CU_NOTE:' + JSON.stringify({
        heading: heading.textContent, text: note.textContent, other: other.value, pastes: notePastes, returns
      }));
      const focusBody = () => {
        note.focus();
        getSelection().collapse(note.lastElementChild.firstChild, 0);
      };
      note.addEventListener('paste', () => { notePastes++; reportNote(); });
      note.addEventListener('input', () => {
        note.removeAttribute('data-hint');
        if (dropFirstLine) note.firstElementChild.remove();
        reportNote();
      });
      document.addEventListener('keydown', e => {
        if (e.key === 'Enter') { returns++; report(); reportNote(); }
        if (e.key === 'F2') { draft.ariaLabel = 'Chat B'; report(); }
        if (e.key === 'F3') focusBody();
        if (e.key === 'F4') { heading.textContent = 'Notebook B'; reportNote(); }
        if (e.key === 'F5' || e.key === 'F6') {
          note.innerHTML = '<div>Write a note 🙂</div><div>\u200b</div>';
          if (e.key === 'F6') note.firstElementChild.contentEditable = 'false';
          dropFirstLine = true;
          focusBody();
          reportNote();
        }
      });
      draft.focus();
      const range = document.createRange();
      range.setStart(draft.querySelector('b').firstChild, 0);
      range.setEnd(draft.querySelector('b').firstChild, 2);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      report();
      reportNote();
    })()`);
  }
  if(process.argv.includes('--live-text'))await win.webContents.executeJavaScript("{const input=document.querySelector('#editor');input.value='前缀[]后缀';input.setSelectionRange(2,4);}");
  // Background text is verified using the clipboard change count; it never pastes.
  if (!process.argv.includes('--background-text')) {
    clipboardBefore = await Promise.all((await clipboard.read()).map(async item =>
      new ClipboardItem(Object.fromEntries(await Promise.all(item.types.map(async type =>
        [type, await item.getType(type)]))))));
  }
  fs.writeFileSync(path.join(dir,label+'.json'),JSON.stringify({pid:process.pid}));
});
app.on('before-quit',event=>{
  if (!clipboardBefore || restoringClipboard) return;
  event.preventDefault();
  restoringClipboard = true;
  void (async () => {
    if (await clipboard.readText()===(lastDraftPaste ?? '剪贴板🙂')) {
      if (clipboardBefore.length) await clipboard.write(clipboardBefore);
      else clipboard.clear();
    }
  })().catch(error=>console.error('Failed to restore fixture clipboard:',error)).finally(()=>app.quit());
});
app.on('window-all-closed',()=>app.quit());
