const path = require('node:path');
const { browserOwner } = require('./browser-presentation.cjs');
const { nativeText } = require('./native-i18n.cjs');
const { promptOrigin } = require('./browser-prompt-origin.cjs');

function showBrowserPrompt(contents, data, signal, locale = 'en') {
  const { BrowserWindow, ipcMain } = require('electron');
  if (signal.aborted) return Promise.resolve({accept:false});
  const parent = BrowserWindow.fromWebContents(browserOwner(contents) || contents);
  const height = data.confirmOnly ? (data.warning ? 320 : data.heading ? 276 : 260) : 220;
  const window = new BrowserWindow({width:440, height, show:false, parent:parent || undefined,
    modal:Boolean(parent), autoHideMenuBar:true, minimizable:false, maximizable:false, resizable:false,
    webPreferences:{sandbox:true, contextIsolation:true, nodeIntegration:false, preload:path.join(__dirname,'browser-prompt-preload.cjs')},
  });
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (result, error) => {
      if (settled) return;
      settled = true;
      ipcMain.removeListener('pudding:browser:prompt-ready', ready);
      ipcMain.removeListener('pudding:browser:prompt-response', response);
      signal.removeEventListener('abort', abort);
      if (!window.isDestroyed()) window.destroy();
      error ? reject(error) : resolve(result);
    };
    const abort = () => finish({accept:false});
    const ready = event => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return;
      event.sender.send('pudding:browser:prompt-init', {
        title:promptOrigin(data.url),
        kind:data.kind || '',
        heading:data.heading || '',
        origin:data.origin || '',
        message:data.message,
        detail:data.detail || '',
        warning:data.warning || '',
        defaultPrompt:data.defaultPrompt || '',
        confirmOnly:data.confirmOnly === true,
        accept:data.acceptLabel || nativeText(locale,'browserDialogAccept'),
        cancel:data.cancelLabel || nativeText(locale,'browserDialogCancel'),
      });
      window.show();
    };
    const response = (event, result) => {
      if (event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && typeof result?.accept === 'boolean' && typeof result.text === 'string') finish(result);
    };
    ipcMain.on('pudding:browser:prompt-ready', ready);
    ipcMain.on('pudding:browser:prompt-response', response);
    signal.addEventListener('abort', abort, {once:true});
    window.once('closed', abort);
    window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    window.webContents.on('will-navigate', event => event.preventDefault());
    void window.loadFile(path.join(__dirname,'browser-prompt.html')).catch(error => finish(null,error));
  });
}
module.exports = {showBrowserPrompt};
