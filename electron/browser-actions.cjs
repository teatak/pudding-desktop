const { pageTargets, pagePopupFocus } = require('./page-targets.cjs');
const { evaluateJSON, inputModifiers } = require('./page-operations.cjs');
const { checkCancellation, markInputDispatched, operationDelay, releaseInput, interruptible } = require('./browser-operation.cjs');

const keys = {
  Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, Space: 32,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  Home: 36, End: 35, PageUp: 33, PageDown: 34,
};
const maxKeyPresses = 64;

function keyDefinition(input, platform = process.platform) {
  const key = input.key;
  if (typeof key !== 'string' || !(Object.hasOwn(keys, key) || /^[a-zA-Z0-9]$/.test(key))) {
    throw new Error('invalid key: use a named navigation/editing key or one ASCII letter/digit');
  }
  const mask = inputModifiers(input.modifiers,platform);
  const letter = /^[a-zA-Z]$/.test(key);
  const printable = letter ? (mask & 8 ? key.toUpperCase() : key.toLowerCase())
    : /^\d$/.test(key) && mask & 8 ? ')!@#$%^&*('[Number(key)] : key === 'Space' ? ' ' : key;
  const text = mask & 7 ? '' : key === 'Enter' ? '\r' : (key === 'Space' || /^[a-zA-Z0-9]$/.test(key)) ? printable : '';
  const code = letter ? 'Key' + key.toUpperCase() : /^\d$/.test(key) ? 'Digit' + key : key;
  const commands = platform === 'darwin' && mask === 4 && key.toUpperCase() === 'A' ? ['selectAll'] : [];
  return {key: printable, code, windowsVirtualKeyCode: keys[key] ?? key.toUpperCase().charCodeAt(0), modifiers: mask, text, commands};
}

// Validate the whole request before focusing anything or sending the first key.
function keyDefinitions(input) {
  const {sequence, key, modifiers, repeat} = input;
  if (sequence !== undefined && (!Array.isArray(sequence) || !sequence.length ||
      key !== undefined || modifiers !== undefined || repeat !== undefined)) {
    throw new Error('invalid key request: use key with optional modifiers/repeat or a nonempty sequence');
  }
  const definitions = [];
  for (const step of sequence ?? [{key, modifiers, repeat}]) {
    if (!step || typeof step !== 'object' || Array.isArray(step)) throw new Error('invalid key sequence step');
    if (step.text !== undefined) {
      if (step.key !== undefined || step.modifiers !== undefined || step.repeat !== undefined ||
          typeof step.text !== 'string' || !/^[a-zA-Z0-9 ]+$/.test(step.text)) {
        throw new Error('invalid key sequence text: use only ASCII letters, digits and spaces without other fields');
      }
      for (const char of step.text) {
        if (definitions.length >= maxKeyPresses) throw new Error(`invalid key sequence: maximum ${maxKeyPresses} presses`);
        definitions.push(keyDefinition({key: char === ' ' ? 'Space' : char, modifiers: /[A-Z]/.test(char) ? ['Shift'] : []}));
      }
    } else {
      const count = step.repeat === undefined ? 1 : step.repeat;
      if (!Number.isInteger(count) || count < 1 || definitions.length + count > maxKeyPresses) {
        throw new Error(`invalid repeat: use positive integers with at most ${maxKeyPresses} presses in total`);
      }
      const definition = keyDefinition(step);
      for (let i = 0; i < count; i++) definitions.push(definition);
    }
  }
  return definitions;
}

// Runs in the guest. sendInputEvent returns before Chromium has run the
// page's handlers, including link activation on Enter and buttons on Space.
function watchGuestKey(page, code, selectAll) {
  const target = page.active();
  const view = target ? page.viewOf(target) : window;
  const guard = new AbortController();
  const options = {capture:true, signal:guard.signal};
  let down;
  if (selectAll) view.addEventListener('keydown', event => { down = event; }, options);
  page.state.keyDelivery = new Promise(resolve => {
    const timer = setTimeout(() => {
      guard.abort();
      resolve({timedOut:true});
    }, 1000);
    // Tab can send keyup to a different frame after moving focus.
    view.addEventListener(code === 'Tab' ? 'keydown' : 'keyup', event => {
      if (event.code !== code) return;
      guard.abort();
      clearTimeout(timer);
      // macOS direct events lack the native Select All editing command.
      // Capture sees even stopped events. Only preventDefault cancels the edit.
      if (down?.isTrusted && down.code === code && down.metaKey && !down.defaultPrevented
          && page.active() === target) view.document.execCommand('selectAll');
      // Finish after this event's handlers and default action have run.
      setTimeout(() => resolve({received:true}), 0);
    }, options);
  });
}

function keyFocusScript(selector, trackPopup, directKey) {
  return `(async () => {
    const page = (${pageTargets.toString()})();
    const selector = ${JSON.stringify(selector || '')};
    const popup = ${trackPopup ? `(${pagePopupFocus.toString()})(page)` : 'null'};
    let popupCandidate;
    if (selector) {
      const el = page.resolve(selector);
      if (!el) throw new Error('target element not found');
      if (!page.visible(el) || page.disabled(el)) throw new Error('target element is not interactable');
      const ref = page.ref(el);
      popupCandidate = popup?.prepare(el);
      page.focus(el);
      // Let focus handlers finish before dispatching the key.
      await new Promise(resolve => setTimeout(resolve, 0));
      page.resolve(ref);
      if (!page.visible(el) || page.disabled(el)) throw new Error('target element is not interactable');
      if (page.active() !== el) throw new Error('target could not be focused');
    } else {
      popupCandidate = popup?.prepare(page.active());
    }
    ${directKey ? `(${watchGuestKey.toString()})(page, ${JSON.stringify(directKey.code)}, ${directKey.commands.includes('selectAll')});` : ''}
    return JSON.stringify({ok: true, prefix: page.state.prefix, popupCandidate});
  })()`;
}

function sendGuestKey(contents, definition) {
  // Electron addresses this event to the guest's main widget even when a
  // different webview or the composer owns the host keyboard focus.
  const {code, text, modifiers: mask} = definition;
  const keyCode = code.replace(/^(Key|Digit|Arrow)/, '');
  const modifiers = ['alt', 'control', 'meta', 'shift'].filter((_, i) => mask & (1 << i));
  markInputDispatched();
  contents.sendInputEvent({type: 'keyDown', keyCode, modifiers});
  try {
    if (text) contents.sendInputEvent({type: 'char', keyCode: text, modifiers});
  } finally {
    contents.sendInputEvent({type: 'keyUp', keyCode, modifiers});
  }
}

async function pressKey(slot, input, definitions = keyDefinitions(input), {trackPopup = false, direct = false} = {}) {
  let prefix, popupCandidate;
  for (const [index, definition] of definitions.entries()) {
    checkCancellation();
    const escape = definition.code === 'Escape';
    // Only the first key targets the selector. Tab and page handlers can move focus.
    const focused = await evaluateJSON(slot, keyFocusScript(index ? '' : input.selector, trackPopup && !escape, direct && definition));
    if (index && focused.prefix !== prefix) {
      throw Object.assign(new Error('Document changed during key sequence; observe before retrying'), {code:'browser_action_outcome_unknown'});
    }
    prefix = focused.prefix;
    popupCandidate = escape ? undefined : focused.popupCandidate || popupCandidate;
    checkCancellation();
    if (direct) {
      sendGuestKey(slot.webContents, definition);
      try {
        const delivery = await evaluateJSON(slot, "globalThis[Symbol.for('pudding.page.targets')]?.keyDelivery");
        if (delivery.timedOut) {
          throw Object.assign(new Error('Key delivery not confirmed; observe the page before retrying'), {code:'browser_action_outcome_unknown'});
        }
      } catch (error) {
        // Navigation can consume the final key. Never continue in another document.
        if (!pageContextChanged(error)) throw error;
        if (index + 1 < definitions.length) {
          throw Object.assign(new Error('Document changed during key sequence; observe before retrying'), {code:'browser_action_outcome_unknown'});
        }
      }
    } else await sendCDPKey(slot, definition);
  }
  checkCancellation();
  const summary = input.sequence || definitions.length > 1
    ? {count: definitions.length} : {key: input.key, modifiers: input.modifiers || []};
  return {...summary, delivered: true, effect: 'unverified', ...(popupCandidate ? {popupCandidate} : {})};
}

async function sendCDPKey(slot, definition) {
  const {text, commands, ...event} = definition;
  let pressed = false;
  try {
    await slot.sendCDP('Input.dispatchKeyEvent', {
      ...event, type: text ? 'keyDown' : 'rawKeyDown', ...(text ? {text, unmodifiedText: text} : {}),
      ...(commands.length ? {commands} : {}),
    }, {onDispatch: () => { pressed = true; }});
  } finally {
    if (pressed) await releaseInput(() => slot.sendCDP('Input.dispatchKeyEvent', {...event, type: 'keyUp'}));
  }
}

function pageContextChanged(error) {
  return error.code === 'browser_frame_expired' || /browser frame document changed|Execution context was destroyed|Cannot find context with specified id|Cannot find default execution context/.test(error.message);
}

async function checkPopupFocus({page, id}, {candidate = false, previousID, settle = true} = {}) {
  const script = `(async () => {
    const page = (${pageTargets.toString()})();
    const focus = (${pagePopupFocus.toString()})(page);
    ${settle ? `await new Promise(resolve => {
      // Let the event's render run, even if the page cannot deliver a frame.
      const frame = globalThis.requestAnimationFrame?.(() => { clearTimeout(timer); resolve(); });
      const timer = setTimeout(() => {
        if (frame !== undefined) globalThis.cancelAnimationFrame(frame);
        resolve();
      }, 25);
    });` : ''}
    return JSON.stringify(${candidate
      ? `focus.adopt(${JSON.stringify(id)}, ${JSON.stringify(previousID)})`
      : `focus.isOpen(${JSON.stringify(id)})`});
  })()`;
  try {
    return await evaluateJSON(page, script) === true;
  } catch (error) {
    // A delivered input can replace its document. Its popup cannot continue.
    if (pageContextChanged(error)) return false;
    throw error;
  }
}

function validateWait(input) {
  const {condition, selector, text, url, value, knownIDs} = input;
  const newTarget = ['newTab', 'newWindow'].includes(condition);
  const valueCondition = ['value', 'valueChanged'].includes(condition);
  const elementCondition = ['visible', 'hidden', 'enabled', 'disabled', 'checked', 'unchecked', 'expanded', 'collapsed', 'value', 'valueChanged'].includes(condition);
  if (!elementCondition && !['text', 'textAbsent', 'url', 'urlChanged', 'newTab', 'newWindow'].includes(condition)) throw new Error('invalid wait condition');
  if (newTarget) {
    if (!Array.isArray(knownIDs) || knownIDs.length > 128 || knownIDs.some(id => typeof id !== 'string' || !id)) throw new Error('knownIDs array required for new target wait; pass IDs observed before the triggering action');
    if (selector !== undefined || text !== undefined || value !== undefined || input.frameID) throw new Error('invalid fields for new target wait');
  } else if (knownIDs !== undefined) throw new Error('invalid knownIDs for page condition');
  if (elementCondition && !selector) throw new Error('selector required for element wait');
  if (['text', 'textAbsent'].includes(condition) && (typeof text !== 'string' || !text.trim())) throw new Error('text required for text wait');
  if (['url', 'urlChanged'].includes(condition) && !url) throw new Error('url required for URL wait');
  if (valueCondition && typeof value !== 'string') throw new Error('value required for form value wait (empty string is allowed)');
  if ((!valueCondition && value !== undefined) || (elementCondition && (text !== undefined || url !== undefined)) ||
      (['text', 'textAbsent'].includes(condition) && url !== undefined) ||
      (['url', 'urlChanged'].includes(condition) && (selector !== undefined || text !== undefined))) throw new Error('invalid fields for wait condition');
  for (const target of [selector, text, url, value]) if (target !== undefined && typeof target !== 'string') throw new Error('invalid wait target');
  const timeoutMs = input.timeoutMs ?? 5000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15000) throw new Error('invalid wait timeoutMs: expected 1..15000');
  return {condition, selector, text, url, timeoutMs, ...(valueCondition ? {value} : {}), ...(newTarget ? {knownIDs} : {})};
}

function waitConditionScript(input) {
  return `(() => {
    const input = ${JSON.stringify(input)};
    const page = (${pageTargets.toString()})();
    const multiWait = ['visible', 'hidden', 'text', 'textAbsent'].includes(input.condition);
    const matches = input.selector
      ? (multiWait
        ? page.resolveAllForWait(input.selector)
        : (() => { const el = page.resolveForWait(input.selector); return el ? [el] : []; })())
      : [];
    const el = matches[0] || null;
    let matched;
    switch (input.condition) {
      case 'visible': matched = matches.some(node => page.visible(node)); break;
      case 'hidden': matched = matches.every(node => !page.visible(node)); break;
      case 'enabled': matched = Boolean(el && page.visible(el) && !page.disabled(el)); break;
      case 'disabled': matched = Boolean(el && page.disabled(el)); break;
      case 'checked': case 'unchecked': {
        const state = el ? page.controlState(el) : {};
        matched = !state.indeterminate && state.checked === (input.condition === 'checked'); break;
      }
      case 'expanded': case 'collapsed': matched = Boolean(el && page.controlState(el).expanded === (input.condition === 'expanded')); break;
      case 'value': case 'valueChanged': {
        matched = false;
        if (el) {
          const value = page.controlValue(el);
          if (value === undefined) throw new Error('target does not expose a readable form value');
          matched = input.condition === 'value' ? value === input.value : value !== input.value;
        }
        break;
      }
      case 'text': case 'textAbsent': {
        const needle = page.normalizeText(input.text);
        const found = input.selector
          ? matches.some(node => page.renderedText(node).includes(needle))
          : page.renderedText(document.body).includes(needle);
        matched = input.condition === 'text' ? found : !found; break;
      }
      case 'url': matched = location.href === input.url; break;
      case 'urlChanged': matched = location.href !== input.url; break;
    }
    return JSON.stringify({matched, condition: input.condition, url: location.href});
  })()`;
}

async function waitForCondition(slot, input, enqueue, readCondition) {
  const started = Date.now();
  const deadline = started + input.timeoutMs;
  const timeout = () => Object.assign(new Error('browser wait timed out: ' + input.condition), {code: 'browser_wait_timeout'});
  const script = waitConditionScript(input);
  const read = readCondition || (() => evaluateJSON(slot, script));
  while (true) {
    checkCancellation();
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw timeout();
    let timer;
    try {
      const result = await interruptible(() => Promise.race([
        enqueue(() => { if (Date.now() >= deadline) throw timeout(); return read(); }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(timeout()), remaining); }),
      ]));
      if (result.matched) return {...result, elapsedMs: Date.now() - started};
    } catch (error) {
      // A navigation replaces the JS context; recheck only this transient case.
      if (error.code !== 'browser_frame_context_changed' && !/Execution context was destroyed|Cannot find context with specified id|Cannot find default execution context/.test(error.message)) throw error;
    } finally { clearTimeout(timer); }
    await operationDelay(Math.min(100, Math.max(1, deadline - Date.now())));
  }
}

module.exports = { keyDefinition, keyDefinitions, pressKey, checkPopupFocus, validateWait, waitConditionScript, waitForCondition };
