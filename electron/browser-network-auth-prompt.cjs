const path=require('node:path');
const { browserOwner } = require('./browser-presentation.cjs');
const {nativeText}=require('./native-i18n.cjs');

function showBrowserNetworkAuth(contents,data,signal,locale='en') {
  const {BrowserWindow,ipcMain}=require('electron');
  if(signal.aborted) return Promise.resolve({accept:false});
  const parent=BrowserWindow.fromWebContents(browserOwner(contents) || contents);
  const window=new BrowserWindow({width:540,height:620,show:false,parent:parent || undefined,
    modal:Boolean(parent),minimizable:false,maximizable:false,resizable:false,
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'browser-network-auth-preload.cjs')},
  });
  const labels=Object.fromEntries(['httpTitle','proxyTitle','certificateTitle','site','proxy','realm','scheme','username','password','signIn','choose','cancel','retry','insecure','proxyNotice','cacheNotice','certificateNotice','empty','issuer','validity','serial'].map(key=>[key,nativeText(locale,`browserAuth.${key}`)]));
  return new Promise((resolve,reject)=>{
    let settled=false;
    const finish=(result,error)=>{
      if(settled) return;
      settled=true;ipcMain.removeListener('pudding:browser:auth-ready',ready);ipcMain.removeListener('pudding:browser:auth-response',response);
      signal.removeEventListener('abort',abort);
      if(!window.isDestroyed()) window.destroy();
      error ? reject(error) : resolve(result);
    };
    const abort=()=>finish({accept:false});
    const trusted=event=>event.sender===window.webContents && event.senderFrame===window.webContents.mainFrame;
    const ready=event=>{
      if(!trusted(event)) return;
      event.sender.send('pudding:browser:auth-init',{...data,labels,locale});window.show();
    };
    const response=(event,result)=>{
      if(!trusted(event) || typeof result?.accept!=='boolean') return;
      if(!result.accept) {abort();return;}
      if(data.kind==='certificate') {
        if(Number.isInteger(result.index) && result.index>=0 && result.index<data.certificates.length) finish({accept:true,index:result.index});
      } else if(typeof result.username==='string' && typeof result.password==='string') {
        finish({accept:true,username:result.username,password:result.password});
      }
    };
    ipcMain.on('pudding:browser:auth-ready',ready);ipcMain.on('pudding:browser:auth-response',response);
    signal.addEventListener('abort',abort,{once:true});window.once('closed',abort);
    window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    window.webContents.on('will-navigate',event=>event.preventDefault());
    window.webContents.once('render-process-gone',()=>finish(null,new Error('Authentication dialog renderer stopped')));
    void window.loadFile(path.join(__dirname,'browser-network-auth.html')).catch(error=>finish(null,error));
  });
}
module.exports={showBrowserNetworkAuth};
