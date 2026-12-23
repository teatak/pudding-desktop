const path = require('node:path');
const { browserOwner } = require('./browser-presentation.cjs');
const {nativeText} = require('./native-i18n.cjs');
const {promptOrigin} = require('./browser-prompt-origin.cjs');

function showWebAuthnAccounts(contents, data, signal, locale='en') {
  if (signal.aborted) return Promise.resolve();
  const {BrowserWindow, ipcMain} = require('electron');
  const parent = BrowserWindow.fromWebContents(browserOwner(contents) || contents);
  const window = new BrowserWindow({width:460, height:340, show:false, parent:parent || undefined,
    modal:Boolean(parent), minimizable:false, maximizable:false, resizable:false,
    webPreferences:{sandbox:true, contextIsolation:true, nodeIntegration:false,
      preload:path.join(__dirname,'browser-webauthn-picker-preload.cjs')},
  });
  return new Promise((resolve, reject) => {
    let settled=false;
    const finish = (id, error) => {
      if (settled) return;
      settled=true;
      ipcMain.removeListener('pudding:webauthn:ready', ready);
      ipcMain.removeListener('pudding:webauthn:choose', choose);
      signal.removeEventListener('abort', cancel);
      if (!window.isDestroyed()) window.destroy();
      error ? reject(error) : resolve(id);
    };
    const cancel = () => finish();
    const ready = event => {
      if (event.sender !== window.webContents) return;
      event.sender.send('pudding:webauthn:init', {
        title:nativeText(locale,'browserWebAuthnTitle'),
        message:nativeText(locale,'browserWebAuthnAccount'),
        site:data.relyingPartyId, origin:promptOrigin(data.url),
        accounts:data.accounts.map(account => ({id:account.credentialId, label:account.name || account.displayName || nativeText(locale,'browserWebAuthnUnnamed')})),
        accept:nativeText(locale,'browserDialogAccept'), cancel:nativeText(locale,'browserDialogCancel'),
      });
      window.show();
    };
    const choose = (event, id) => {
      if (event.sender !== window.webContents) return;
      if (id === null || data.accounts.some(account => account.credentialId === id)) finish(id || undefined);
    };
    ipcMain.on('pudding:webauthn:ready',ready);
    ipcMain.on('pudding:webauthn:choose',choose);
    signal.addEventListener('abort',cancel,{once:true});
    window.once('closed',cancel);
    window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    window.webContents.on('will-navigate',event=>event.preventDefault());
    void window.loadFile(path.join(__dirname,'browser-webauthn-picker.html')).catch(error=>finish(undefined,error));
  });
}
module.exports = {showWebAuthnAccounts};
