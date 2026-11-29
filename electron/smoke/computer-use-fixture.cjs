// Isolated local fixture: no network, no Pudding data, no forced AX enablement.
const {app, BrowserWindow, Menu, clipboard, ClipboardItem, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv[2];
const label = process.argv[3];
app.setPath('userData', path.join(dir, label));
let win;
let clipboardBefore;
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
  <script>window.events=[]; for(const type of ['input','keydown','compositionstart','compositionupdate','compositionend'])document.addEventListener(type,e=>{const item={type,key:e.key,data:e.data,composing:e.isComposing,trusted:e.isTrusted};events.push(item);console.log('CU_EVENT:'+JSON.stringify(item));});
  document.querySelector('dialog').addEventListener('close',()=>document.querySelector('#status').textContent='dialog closed');</script></body></html>`;
  await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
  if(process.argv.includes('--live-text'))await win.webContents.executeJavaScript("{const input=document.querySelector('#editor');input.value='前缀[]后缀';input.setSelectionRange(2,4);}");
  // Snapshot remains in this fixture process only, and is restored only if still our test value.
  clipboardBefore = await Promise.all((await clipboard.read()).map(async item =>
    new ClipboardItem(Object.fromEntries(await Promise.all(item.types.map(async type =>
      [type, await item.getType(type)]))))));
  fs.writeFileSync(path.join(dir,label+'.json'),JSON.stringify({pid:process.pid}));
});
app.on('before-quit',event=>{
  if (!clipboardBefore || restoringClipboard) return;
  event.preventDefault();
  restoringClipboard = true;
  void (async () => {
    if (await clipboard.readText()==='剪贴板🙂') {
      if (clipboardBefore.length) await clipboard.write(clipboardBefore);
      else clipboard.clear();
    }
  })().catch(error=>console.error('Failed to restore fixture clipboard:',error)).finally(()=>app.quit());
});
app.on('window-all-closed',()=>app.quit());
