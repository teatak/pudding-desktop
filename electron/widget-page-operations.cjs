const {
  evaluateJSON, observeScript, performClick, performContentEditableInput,
  typePrepareScript, typeTargetInputScript, typeResultScript,
  scrollTargetScript, waitForScrollResult,
} = require('./page-operations.cjs');

const guests = new WeakMap();

// Only fixed operations are accepted. The caller resolves the session-scoped
// target; native ownership is checked again before touching the guest.
async function operateWidgetGuest(sender, guest, widgetSession, input) {
  if (!guest || guest.isDestroyed() || guest.hostWebContents !== sender || guest.session !== widgetSession)
    throw new Error('Invalid widget interaction target');
  if (!input || !['observe', 'click', 'type', 'scroll'].includes(input.action))
    throw new Error('Unknown widget page operation');
  let entry = guests.get(guest);
  if (!entry) {
    entry = { generation: 0, failed: false, queue: Promise.resolve() };
    guests.set(guest, entry);
    guest.on('did-start-loading', () => { entry.generation++; entry.failed = false; });
  }
  const generation = entry.generation;
  const slot = { sendCDP: async (method, params, options = {}) => {
    if (guest.isDestroyed() || entry.failed || generation !== entry.generation)
      throw new Error('Widget target expired; discover it again');
    if (!guest.debugger.isAttached()) guest.debugger.attach('1.3');
    options.onDispatch?.();
    return guest.debugger.sendCommand(method, params);
  } };
  let timer;
  const run = async () => {
    switch (input.action) {
      case 'observe':
        return evaluateJSON(slot, observeScript(6000, 100, Math.max(0, Math.floor(Number(input.offset) || 0)), {
          text: input.include.includes('text'), controls: input.include.includes('controls'),
        }));
      case 'click': {
        await performClick(slot, input);
        return { delivered: true };
      }
      case 'type': {
        const expectation = await evaluateJSON(slot, typePrepareScript(input));
        if (expectation.isContentEditable) await performContentEditableInput(slot, input, expectation);
        else await evaluateJSON(slot, typeTargetInputScript(input, expectation), { userGesture: true });
        const result = await evaluateJSON(slot, typeResultScript(input, 'target', expectation));
        if (!result.matchesExpected) throw new Error('Widget input did not retain the requested text; observe before retrying');
        return { delivered: true };
      }
      case 'scroll': {
        const before = await evaluateJSON(slot, scrollTargetScript(input));
        return waitForScrollResult(slot, input, before);
      }
    }
  };
  const execute = async () => {
    try {
      return await Promise.race([run(), new Promise((_, reject) => {
        timer = setTimeout(() => {
          entry.failed = true;
          reject(new Error('Widget operation timed out; outcome unknown. Reload before further interaction'));
        }, 5000);
      })]);
    } finally { clearTimeout(timer); }
  };
  // Target preparation and validation share guest state. Keep the complete
  // operation together, just as BrowserHost serializes commands for a tab.
  const result = entry.queue.then(execute);
  entry.queue = result.catch(() => {});
  return result;
}

module.exports = { operateWidgetGuest };
