const assert=require('node:assert/strict');
const test=require('node:test');
const {EventEmitter}=require('node:events');
const {readFileSync}=require('node:fs');
const {createRequire}=require('node:module');
const path=require('node:path');
const vm=require('node:vm');

function fixture(file) {
  const ipcMain=new EventEmitter(),windows=[];
  class BrowserWindow extends EventEmitter {
    static fromWebContents(){return null;}
    constructor(){super();windows.push(this);this.webContents=new EventEmitter();
      this.webContents.mainFrame={};this.messages=[];
      this.webContents.send=(_channel,data)=>this.messages.push(data);
      this.webContents.setWindowOpenHandler=()=>{};
    }
    isDestroyed(){return !!this.destroyed;}
    destroy(){this.destroyed=true;this.emit('closed');}
    show(){this.shown=true;}
    loadFile(){return Promise.resolve();}
  }
  const filename=path.join(__dirname,'..',file),localRequire=createRequire(filename),module={exports:{}};
  vm.runInNewContext(readFileSync(filename,'utf8'),{module,URL,__dirname:path.dirname(filename),
    require:name=>name==='electron'?{BrowserWindow,ipcMain}:localRequire(name)}, {filename});
  return {api:module.exports,ipcMain,windows};
}

for(const kind of ['prompt','webauthn']) for(const [url,origin] of [
  ['', ''],[undefined,''],['not a URL',''],['about:blank',''],['https://example.com/path?secret=x','https://example.com'],
]) {
  test(`${kind} stays usable with URL ${String(url)} and releases IPC on cancel`,async()=>{
    const f=fixture(kind==='prompt'?'browser-prompt.cjs':'browser-webauthn-picker.cjs');
    const controller=new AbortController();
    const show=kind==='prompt'?f.api.showBrowserPrompt:f.api.showWebAuthnAccounts;
    const result=show({}, {url,message:'fixture',relyingPartyId:'example.com',accounts:[]},controller.signal);
    const window=f.windows[0],event={sender:window.webContents,senderFrame:window.webContents.mainFrame};
    assert.doesNotThrow(()=>f.ipcMain.emit(kind==='prompt'?'pudding:browser:prompt-ready':'pudding:webauthn:ready',event));
    assert.equal(window.shown,true);assert.equal(window.messages[0][kind==='prompt'?'title':'origin'],origin);
    controller.abort();await result;
    assert.equal(window.isDestroyed(),true);assert.deepEqual(f.ipcMain.eventNames(),[]);
  });
}
