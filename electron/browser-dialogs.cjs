const { randomUUID } = require('node:crypto');
const { checkCancellation, markInputDispatched } = require('./browser-operation.cjs');
const {browserContentsLifetime} = require('./browser-contents-lifetime.cjs');

const blocked = () => Object.assign(new Error('browser dialog is open; use builtin_browser_dialog to inspect and respond before continuing; do not replay the triggering action'), {code:'browser_dialog_open'});

// Electron 44 routes native dialogs through these internal events. Keep this
// adapter isolated and cover it with a real Electron smoke on version upgrades.
function bindBrowserDialogs(contents, showPrompt) {
  const lifetime = browserContentsLifetime(contents);
  const original = contents.listeners('-run-dialog');
  if (original.length !== 1) throw new Error('unsupported Electron dialog handler');
  contents.removeListener('-run-dialog', original[0]);
  let pending = null;
  const listeners = new Set();
  const closeWaiters = new Set();
  const clear = () => {
    const previous = pending;
    pending = null;
    previous?.controller.abort();
    for (const resolve of closeWaiters) resolve();
    closeWaiters.clear();
  };
  const onDialog = (info, callback) => {
    const controller = new AbortController();
    const state = {
      controller, callback,
      data: {dialogID:`dialog_${randomUUID()}`, type:info.dialogType,
        message:info.messageText, defaultPrompt:info.defaultPromptText,
        url:info.frame.url,
        frameID:`frame:${info.frame.frameTreeNodeId}:${info.frame.processId}:${info.frame.routingId}`},
    };
    pending = state;
    for (const listener of listeners) listener(blocked());
    const finish = (accept, text = '') => {
      if (pending !== state) return;
      clear();
      callback(accept, text);
    };
    if (info.dialogType === 'prompt') {
      showPrompt(contents, state.data, controller.signal).then(
        result => finish(result.accept, result.text),
        error => { console.error('browser prompt failed', error); finish(false); },
      );
    } else {
      original[0].call(contents, info, finish);
    }
  };
  lifetime.on(contents, '-run-dialog', onDialog);
  lifetime.on(contents, '-cancel-dialogs', clear);
  lifetime.add(() => {clear();listeners.clear();});
  lifetime.on(contents, 'render-process-gone',clear);
  return {
    read: () => pending ? {...pending.data} : null,
    waitForClose: () => pending ? new Promise(resolve => closeWaiters.add(resolve)) : Promise.resolve(),
    guard: () => { if (pending) throw blocked(); },
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    respond(request) {
      checkCancellation();
      if (!pending || request.dialogID !== pending.data.dialogID) {
        throw Object.assign(new Error('browser dialog expired; inspect the current dialog'), {code:'browser_dialog_expired'});
      }
      if (typeof request.accept !== 'boolean' || (request.promptText !== undefined && typeof request.promptText !== 'string') ||
          (request.promptText !== undefined && (!request.accept || pending.data.type !== 'prompt'))) throw new Error('invalid browser dialog response');
      const state = pending;
      markInputDispatched();
      clear();
      // Abort Electron's native message box before settling its Chromium callback.
      contents.emit('-cancel-dialogs', {resetState:false});
      state.callback(request.accept, request.promptText ?? state.data.defaultPrompt ?? '');
      return {dialogID:state.data.dialogID, responded:true, accepted:request.accept};
    },
  };
}
module.exports = { bindBrowserDialogs };
