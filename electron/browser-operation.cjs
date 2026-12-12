const { AsyncLocalStorage } = require('node:async_hooks');

// Request context follows queued callbacks without becoming mutable tab state.
const operations = new AsyncLocalStorage();
const interruptions = new AsyncLocalStorage();

function checkCancellation() {
  const operation = operations.getStore();
  if (!operation?.signal.aborted) {
    for(let state=interruptions.getStore();state;state=state.parent) {
      if(!state.error) continue;
      if(operation?.inputDispatched && /^browser_(renderer_|debugger_|page_closed)/.test(state.error.code)) {
        throw Object.assign(new Error('browser input outcome unknown; do not replay the action; observe after recovery: '+state.error.message),{code:'browser_action_outcome_unknown'});
      }
      throw state.error;
    }
    return;
  }
  const uncertain = operation.inputDispatched;
  throw Object.assign(new Error(uncertain
    ? 'browser operation cancelled after input dispatch; outcome unknown, observe before retrying'
    : 'browser operation cancelled before input dispatch'), {
    code: uncertain ? 'browser_action_outcome_unknown' : 'browser_operation_cancelled',
  });
}

function runBrowserOperation(signal, callback) {
  return operations.run({ signal, inputDispatched: false }, async () => {
    checkCancellation();
    try {
      const result = await callback();
      checkCancellation();
      return result;
    } catch (error) {
      checkCancellation();
      if (operations.getStore().inputDispatched && /timed out|cdp detached|destroyed|not_ready/.test(error.message)) {
        throw Object.assign(new Error('browser input outcome unknown; observe before retrying: ' + error.message), {code: 'browser_action_outcome_unknown'});
      }
      throw error;
    }
  });
}

function markInputDispatched() {
  checkCancellation();
  const operation = operations.getStore();
  if (operation) operation.inputDispatched = true;
}

// Only for releasing pressed keys/buttons or removing input guards, never for new input.
function releaseInput(callback) {
  return interruptions.run(undefined, () => operations.run(undefined, callback));
}

function operationDelay(ms) {
  checkCancellation();
  const signal = operations.getStore()?.signal;
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try { checkCancellation(); resolve(); } catch (error) { reject(error); }
    };
    // Event callbacks run in their emitter's context; bind our request context.
    const onAbort = AsyncLocalStorage.bind(finish);
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function interruptible(callback) {
  checkCancellation();
  const signal = operations.getStore()?.signal;
  return new Promise((resolve, reject) => {
    const onAbort = AsyncLocalStorage.bind(() => {
      try { checkCancellation(); } catch (error) { reject(error); }
    });
    signal?.addEventListener('abort', onAbort, {once: true});
    Promise.resolve().then(callback).then(resolve, reject).finally(() => signal?.removeEventListener('abort', onAbort));
  });
}

// Event-based waits need to release their own listeners and timers on abort.
function subscribeCancellation(listener) {
  const signal = operations.getStore()?.signal;
  const onAbort = AsyncLocalStorage.bind(() => {
    try { checkCancellation(); } catch (error) { listener(error); }
  });
  signal?.addEventListener('abort', onAbort, {once:true});
  if (signal?.aborted) onAbort();
  return () => signal?.removeEventListener('abort', onAbort);
}

// A modal suspends the renderer. Release the tool queue immediately, but leave
// a stop flag in the suspended continuation so it cannot dispatch more input
// when the user/next tool closes the dialog. Balanced releases remain allowed.
function interruptOnDialog(dialogs, callback) {
  if (!dialogs) return callback();
  dialogs.guard();
  const state = {error:null,parent:interruptions.getStore()};
  return interruptions.run(state, () => new Promise((resolve, reject) => {
    const unsubscribe = dialogs.subscribe(AsyncLocalStorage.bind(error => {
      state.error = error;
      try {checkCancellation();} catch(interrupted) {reject(interrupted);}
    }));
    Promise.resolve().then(()=>{checkCancellation();return callback();}).then(value=>{checkCancellation();return value;}).then(resolve, reject).finally(unsubscribe);
  }));
}

module.exports = { interruptOnDialog, runBrowserOperation, checkCancellation, markInputDispatched, releaseInput, operationDelay, interruptible, subscribeCancellation };
