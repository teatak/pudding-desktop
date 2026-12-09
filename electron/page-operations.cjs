const { pageTargets } = require('./page-targets.cjs');
const { browserControlTree } = require('./browser-control-tree.cjs');
const { checkCancellation, markInputDispatched, releaseInput, operationDelay } = require('./browser-operation.cjs');
// Fixed page operations shared by browser and Widget guests. Callers own scope and lifecycle.
async function evaluateJSON(slot, script, options = {}) {
  const params = {
    expression: script,
    returnByValue: true,
    awaitPromise: true,
  };
  if (options.userGesture) params.userGesture = true;
  const evaluated = await slot.sendCDP("Runtime.evaluate", params);
  if (evaluated?.exceptionDetails) {
    throw new Error(evaluated.exceptionDetails.exception?.description || evaluated.exceptionDetails.text || "browser evaluation failed");
  }
  const raw = evaluated?.result?.value;
  if (typeof raw === "string") {
    return JSON.parse(raw);
  }
  return raw || {};
}

function inputModifiers(modifiers = [], platform = process.platform) {
  if (!Array.isArray(modifiers) || modifiers.some(name => !['Alt','Control','Meta','Shift','ControlOrMeta'].includes(name))) throw new Error('invalid input modifiers');
  return modifiers.reduce((bits,name) => bits | ({Alt:1,Control:2,Meta:4,Shift:8,ControlOrMeta:platform==='darwin'?4:2})[name],0);
}

function clickOptions(input) {
  const button=input.button ?? 'left',clickCount=input.clickCount ?? 1;
  if (!['left','right'].includes(button) || ![1,2].includes(clickCount) || (button==='right' && clickCount!==1)) throw new Error('invalid click button or clickCount');
  return {button,clickCount,modifiers:inputModifiers(input.modifiers)};
}

async function dispatchMouseClick(slot, x, y, move = true, {button='left',clickCount=1,modifiers=0} = {}) {
  const pointX = Number(x);
  const pointY = Number(y);
  if (!Number.isFinite(pointX) || !Number.isFinite(pointY)) {
    throw new Error("target coordinates not found");
  }
  const point = { x: pointX, y: pointY, pointerType: 'mouse', modifiers };
  if (move) await slot.sendCDP('Input.dispatchMouseEvent', { ...point, type: 'mouseMoved', button: 'none', buttons: 0, clickCount: 0 });
  checkCancellation();
  let pressed = false;
  try {
    await slot.sendCDP('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', button, buttons: button==='right'?2:1, clickCount }, {onDispatch: () => { pressed = true; }});
  } finally {
    if (pressed) await releaseInput(() => slot.sendCDP('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', button, buttons: 0, clickCount }));
  }
  checkCancellation();
}

function observeScript(maxText, maxElements, offset = 0, {text = true, controls = true, structure = false} = {}) {
  return `(() => {
  const page = (${pageTargets.toString()})();
  const maxText = ${JSON.stringify(maxText)};
  const maxElements = ${JSON.stringify(maxElements)};
  const offset = ${JSON.stringify(offset)};
  const includeText = ${JSON.stringify(text)};
  const includeControls = ${JSON.stringify(controls)};
  const isPasswordInput = (el) => el instanceof el.ownerDocument.defaultView.HTMLInputElement && ['password','file'].includes(String(el.type || "").toLowerCase());
  const pickText = (el) => ((el.innerText || (isPasswordInput(el) ? "" : el.value) || el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\\s+/g, " "));
  const visible = page.visible;
  const selectorFor = (el) => {
    if (!el || !el.tagName) return "";
    const unique = (selector) => {
      const matches = page.query(selector);
      return matches.length === 1 && matches[0] === el;
    };
    if (el.id && unique("#" + CSS.escape(el.id))) return "#" + CSS.escape(el.id);
    for (const attr of ["name", "aria-label"]) {
      const value = el.getAttribute(attr);
      if (!value || value.length > 160) continue;
      const selector = el.tagName.toLowerCase() + "[" + attr + "=" + CSS.escape(value) + "]";
      if (unique(selector)) return selector;
    }
    const parts = [];
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      if (node.id) {
        const anchored = ["#" + CSS.escape(node.id), ...parts].join(" > ");
        if (unique(anchored)) return anchored;
      }
      const tag = node.tagName.toLowerCase();
      const simple = [tag, ...parts].join(" > ");
      if (unique(simple)) return simple;
      const siblings = Array.from(node.parentNode?.children || [node]).filter(s => s.tagName === node.tagName);
      parts.unshift(tag + ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")");
      if (unique(parts.join(" > "))) return parts.join(" > ");
    }
    return page.ref(el);
  };
  const controls = "a,button,input,textarea,select,canvas,[role=button],[role=link],[role=tab],[role=menuitem],[role=gridcell],[role=checkbox],[role=radio],[role=slider],[role=combobox],[role=listbox],[role=option],[contenteditable=true]";
  const atomicControls = "a,button,input,textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=option]";
  const isInheritedPointerOnly = (el) => {
    for (let anc = page.parent(el), pointerBroken = false; anc; anc = page.parent(anc)) {
      if (anc.nodeType !== 1) continue;
      if (anc.matches(atomicControls) && visible(anc)) return true;
      if (!pointerBroken) {
        if (anc.ownerDocument.defaultView.getComputedStyle(anc).cursor !== "pointer") pointerBroken = true;
        else if (visible(anc)) return true;
      }
    }
    return false;
  };
  const nodes = includeControls ? page.query("*") : [];
  const viewportNodes = [];
  const offscreenNodes = [];
  for (const el of nodes) {
    const explicit = el.matches(controls) || el.tabIndex >= 0 || typeof el.onclick === "function" || /(^|;)\\s*click\\s*:/.test(el.getAttribute("jsaction") || "");
    if (!explicit && el.ownerDocument.defaultView.getComputedStyle(el).cursor !== "pointer") continue;
    if (!visible(el) && !el.matches('input[type="file"]')) continue;
    if (!explicit && isInheritedPointerOnly(el)) continue;
    const rect = page.bounds(el);
    const inViewport = rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight;
    (inViewport ? viewportNodes : offscreenNodes).push(el);
  }
  // Keep DOM order within each group and retain offscreen targets for selector
  // clicks, but do not let collapsed, translated menus consume the first page.
  const orderedNodes = viewportNodes.concat(offscreenNodes);
  const totalElements = orderedNodes.length;
  const observedNodes = orderedNodes.slice(offset, offset + maxElements);
  const activeControl = ${structure ? 'page.active()' : 'null'};
  const elements = [];
  for (const el of observedNodes) {
    const index = offset + elements.length;
    const text = pickText(el).slice(0, 160);
    const href = typeof el.href === "string" ? el.href : typeof el.href?.baseVal === "string" ? el.href.baseVal : "";
    const ariaLabel = (el.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ").slice(0, 160);
    const role = el.getAttribute("role");
    const inputType = el.getAttribute("type");
    const disabled = page.disabled(el);
    const accessibleName = page.accessibleName(el).slice(0,160);
    const placeholder = (el.getAttribute('placeholder') || '').slice(0,160);
    const value = page.controlValue(el);
    const rect = page.bounds(el);
    const round = (n) => Math.round(n * 100) / 100;
    elements.push({
      index,
      tag: el.tagName.toLowerCase(),
      ...(text ? {text} : {}),
      ...(href ? {href} : {}),
      ...(role && role !== el.tagName.toLowerCase() ? {role} : {}),
      ...(ariaLabel && ariaLabel !== text ? {ariaLabel} : {}),
      ...(accessibleName ? {accessibleName} : {}),
      ...(placeholder ? {placeholder} : {}),
      ...page.controlState(el),
      ...(el.matches('input[type="file"]') ? {multiple:el.multiple, hidden:!visible(el), accept:el.accept,
        directory:el.webkitdirectory, files:Array.from(el.files).slice(0,10).map(file=>({name:file.name,size:file.size,type:file.type}))} : {}),
      ...(value !== undefined ? {value: value.slice(0,160), ...(value.length > 160 ? {valueTruncated:true} : {})} : {}),
      selector: selectorFor(el),
      ref: page.ref(el),
      ...(el === activeControl ? {focused: true} : {}),
      ...(inputType ? {inputType} : {}),
      ...(el.hasAttribute('aria-selected') ? {selected: el.getAttribute('aria-selected') === 'true'} : {}),
      ...(el.tagName === 'SELECT' ? {optionCount: el.options.length,
        options: Array.from(el.options).slice(0,50).map(option => ({label: option.label, value: option.value, selected: option.selected, disabled: page.disabled(option)}))} : {}),
      bounds: {x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height)},
      ...(disabled ? {disabled: true} : {})
    });
  }
  const fullText = includeText && document.body ? document.body.innerText.trim() : "";
  const text = fullText.slice(0, maxText);
  const scrollContainers = [];
  if (includeControls) for (const el of page.query("*")) {
    const maxScrollX = Math.max(0, el.scrollWidth - el.clientWidth);
    const maxScrollY = Math.max(0, el.scrollHeight - el.clientHeight);
    if ((!maxScrollX && !maxScrollY) || !visible(el)) continue;
    const rect = page.bounds(el);
    if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) continue;
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    if (el !== el.ownerDocument.scrollingElement && !((maxScrollX && /^(auto|scroll)$/.test(style.overflowX)) || (maxScrollY && /^(auto|scroll)$/.test(style.overflowY)))) continue;
    scrollContainers.push({selector: selectorFor(el), ref: page.ref(el), bounds: {x: rect.x, y: rect.y, width: rect.width, height: rect.height}, scrollX: el.scrollLeft, scrollY: el.scrollTop, maxScrollX, maxScrollY});
    if (scrollContainers.length >= maxElements) break;
  }
  return JSON.stringify({
    title: document.title,
    url: location.href,
    readyState: document.readyState,
    viewport: {width: innerWidth, height: innerHeight, devicePixelRatio, scrollX, scrollY},
    ...(includeControls ? {coordinateSpace: 'viewport_css_pixels', observationID: page.observationID()} : {}),
    ...(includeText ? {text, textChars: fullText.length, truncated: fullText.length > text.length} : {}),
    ...(includeControls ? {
      elements, totalElements, scrollContainers, unavailableFrames: page.unavailableFrames,
      ${structure ? `controlTree: (${browserControlTree.toString()})(page, observedNodes, offset),` : ''}
      nextOffset: offset + elements.length < totalElements ? offset + elements.length : null
    } : {})
  });
})()`;
}

function clickTargetScript(input, method) {
  return `(async () => {
  const page = (${pageTargets.toString()})();
  const selector = ${JSON.stringify(String(input.selector || ""))};
  const x = ${JSON.stringify(input.x ?? null)}, y = ${JSON.stringify(input.y ?? null)};
  if (!selector && ${JSON.stringify(Boolean(input.requireObservation))}) page.validateObservation(${JSON.stringify(input.observationID || '')});
  const el = selector ? page.resolve(selector) : page.hit(x, y);
  if (!el) throw new Error("target element not found");
  if (${method !== 'hover'} && page.disabled(el)) throw new Error("target element is not interactable");
  if (selector) page.scroll(el);
  const ref = page.ref(el);
  let previous = page.bounds(el), stable = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 25));
    page.resolve(ref);
    const rect = page.bounds(el);
    if (["x","y","width","height"].every(key => Math.abs(rect[key] - previous[key]) < .5)) { stable = true; break; }
    previous = rect;
  }
  if (!stable) throw new Error("target element is moving; observe again");
  const point = selector ? page.point(el) : {x,y};
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error("target coordinates not found");
  if (!page.visible(el) || !page.contains(el, page.hit(point.x, point.y))) throw new Error("target element is not hittable");
  if (${method !== 'hover'}) {
    page.state.click = {ref, rect: page.bounds(el), ...point};
    const editableTarget = el.closest?.('input,textarea,[contenteditable]:not([contenteditable="false"])') || el;
    globalThis[Symbol.for("pudding.page.lastClickTarget")] = editableTarget;
  }
  return JSON.stringify({ok: true, ref, tag: el.tagName.toLowerCase(), text: page.text(el).slice(0,160), ...point, cursorX: point.x, cursorY: point.y, method: ${JSON.stringify(method)}});
})()`;
}

function clickValidateScript() {
  return `(() => {
    const page = (${pageTargets.toString()})();
    const target = page.state.click;
    if (!target) throw new Error("click target expired; observe again");
    const el = page.resolve(target.ref), rect = page.bounds(el);
    if (page.disabled(el)) throw new Error("target element is not interactable");
    if (!["x","y","width","height"].every(key => Math.abs(rect[key] - target.rect[key]) < .5))
      throw new Error("target moved before click; observe again");
    if (!page.visible(el) || !page.contains(el, page.hit(target.x, target.y))) throw new Error("target element is not hittable");
    return JSON.stringify({ok:true});
  })()`;
}

async function performClick(slot, input) {
  const options=clickOptions(input);
  const target = await evaluateJSON(slot, clickTargetScript(input, "pointer"));
  await slot.sendCDP("Input.dispatchMouseEvent", {type:"mouseMoved",button:"none",buttons:0,clickCount:0,x:target.x,y:target.y,pointerType:"mouse"});
  // Hover can reveal an overlay or move the target. No button event has been
  // sent yet, so an invalid target can fail without replaying a side effect.
  await operationDelay(25);
  await evaluateJSON(slot, clickValidateScript());
  for(let count=1;count<=options.clickCount;count++) {
    if(count>1) {
      await operationDelay(30);
      try {await evaluateJSON(slot, clickValidateScript());}
      catch(error) {throw Object.assign(new Error('double click interrupted after first click; observe before retrying: '+error.message),{code:'browser_action_outcome_unknown'});}
    }
    await dispatchMouseClick(slot, target.x, target.y, false, {...options,clickCount:count});
  }
  return {...target, button:options.button, clickCount:options.clickCount, delivered:true, effect:"unverified"};
}

async function performHover(slot, input) {
  const target = await evaluateJSON(slot, clickTargetScript(input, 'hover'));
  checkCancellation();
  await slot.sendCDP('Input.dispatchMouseEvent', {
    type:'mouseMoved', button:'none', buttons:0, clickCount:0,
    x:target.x, y:target.y, pointerType:'mouse',
  }, {onDispatch:markInputDispatched});
  checkCancellation();
  return {...target, delivered:true, effect:'unverified'};
}

function typePrepareScript(input) {
  return `(() => {
  const page = (${pageTargets.toString()})();
  const selector = ${JSON.stringify(String(input.selector || ""))};
  const text = ${JSON.stringify(String(input.text || ""))};
  const clear = ${JSON.stringify(Boolean(input.clear))};
  const textInputTypes = new Set(["text", "search", "email", "tel", "url", "password", "number", "date", "datetime-local", "month", "time", "week"]);
  const isTextInput = (node) => node instanceof node.ownerDocument.defaultView.HTMLTextAreaElement ||
    (node instanceof node.ownerDocument.defaultView.HTMLInputElement && textInputTypes.has(String(node.type || "text").toLowerCase()));
  const isEditable = (node) => isTextInput(node) || Boolean(node?.isContentEditable);
  const normalizeEditable = (value) => String(value || "").replace(/\uFEFF/g, "").replace(/\u200B/g, "").replace(/\\r\\n?/g, "\\n").replace(/\\n+$/g, "");
  const collapseNewlines = (value) => normalizeEditable(value).replace(/\\n+/g, "\\n");
  const editableText = (node) => normalizeEditable(typeof node?.innerText === "string" ? node.innerText : node?.textContent);
  const fingerprint = (value) => {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  };
  const lastClickTargetKey = Symbol.for("pudding.page.lastClickTarget");
  const lastClickTarget = globalThis[lastClickTargetKey];
  if (!selector) globalThis[lastClickTargetKey] = null;
  let el = selector ? page.resolve(selector) : (lastClickTarget?.isConnected ? lastClickTarget : page.active());
  if (!el || el === document.body) throw new Error("target input not found");
  if (!isEditable(el)) throw new Error("target is not editable");
  if (page.disabled(el) || el.readOnly || el.getAttribute("aria-readonly") === "true") {
    throw new Error("target is not editable");
  }
  const ref = page.ref(el);
  page.scroll(el);
  el.focus();
  page.resolve(ref);
  if (page.active() !== el) throw new Error("target input could not be focused");
  page.state.typing = ref;
  const contentEditable = !isTextInput(el) && Boolean(el.isContentEditable);
  const originalValue = contentEditable ? editableText(el) : String(el.value || "");
  const expectedValue = contentEditable
    ? (clear ? normalizeEditable(text) : normalizeEditable(originalValue + text))
    : (clear ? text : originalValue + text);
  const expectedCompact = contentEditable ? collapseNewlines(expectedValue) : expectedValue;
  if (isTextInput(el)) {
    try {
      if (typeof el.setSelectionRange === "function") {
        const end = String(el.value || "").length;
        el.setSelectionRange(clear ? 0 : end, end);
      }
    } catch (_) {}
  } else {
    const selection = el.ownerDocument.defaultView.getSelection();
    const hasInnerSelection = Boolean(selection?.rangeCount && selection.anchorNode && el.contains(selection.anchorNode) && (selection.anchorNode !== el || !el.firstElementChild));
    if (!clear) {
      let lastText = null;
      const walker = el.ownerDocument.createTreeWalker(el, 4);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) lastText = node;
      if (lastText) {
        const range = el.ownerDocument.createRange();
        range.setStart(lastText, lastText.length);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
      } else if (!hasInnerSelection) {
        let leaf = el;
        while (leaf.lastElementChild && leaf.lastElementChild.tagName !== "BR") leaf = leaf.lastElementChild;
        const range = el.ownerDocument.createRange();
        range.setStart(leaf, leaf.lastElementChild?.tagName === "BR" ? 0 : leaf.childNodes.length);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } else if (!hasInnerSelection) {
      let firstText = null;
      const walker = el.ownerDocument.createTreeWalker(el, 4);
      firstText = walker.nextNode();
      const range = el.ownerDocument.createRange();
      if (firstText) {
        range.setStart(firstText, 0);
      } else {
        let leaf = el;
        while (leaf.firstElementChild && leaf.firstElementChild.tagName !== "BR") leaf = leaf.firstElementChild;
        range.setStart(leaf, 0);
      }
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }
  const rect = page.bounds(el);
  if (rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) {
    throw new Error("target input is not visible");
  }
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + Math.min(rect.height / 2, 18);
  return JSON.stringify({
    ok: true,
    tag: el.tagName.toLowerCase(),
    isContentEditable: contentEditable,
    hasExistingText: originalValue.length > 0,
    cursorX: cx,
    cursorY: cy,
    expectedValueLength: expectedValue.length,
    expectedValueHash: fingerprint(expectedValue),
    expectedCompactLength: expectedCompact.length,
    expectedCompactHash: fingerprint(expectedCompact)
  });
})()`;
}

function typeTargetInputScript(input) {
  return `(() => {
  const page = (${pageTargets.toString()})();
  const selector = ${JSON.stringify(String(input.selector || ""))};
  const text = ${JSON.stringify(String(input.text || ""))};
  const clear = ${JSON.stringify(Boolean(input.clear))};
  const textInputTypes = new Set(["text", "search", "email", "tel", "url", "password", "number", "date", "datetime-local", "month", "time", "week"]);
  const isTextInput = (node) => node instanceof node.ownerDocument.defaultView.HTMLTextAreaElement ||
    (node instanceof node.ownerDocument.defaultView.HTMLInputElement && textInputTypes.has(String(node.type || "text").toLowerCase()));
  const isEditable = (node) => isTextInput(node) || Boolean(node?.isContentEditable);
  const el = page.resolve(page.state.typing || selector);
  if (!el || el === document.body) throw new Error("target input not found");
  if (!isEditable(el)) throw new Error("target is not editable");
  const ref = page.ref(el);
  const validate = () => {
    page.resolve(ref);
    if (page.active() !== el) throw new Error("target input could not be focused");
    if (page.disabled(el) || el.readOnly || el.getAttribute("aria-readonly") === "true") throw new Error("target is not editable");
  };
  if (page.active() !== el || !el.ownerDocument.hasFocus()) el.focus();
  validate();
  const inputEvent = (type, cancelable) => {
    let event;
    try {
      event = new el.ownerDocument.defaultView.InputEvent(type, {bubbles: true, cancelable, composed: true, inputType: "insertText", data: text});
    } catch (_) {
      event = new el.ownerDocument.defaultView.Event(type, {bubbles: true, cancelable, composed: true});
    }
    return event;
  };
  const accepted = el.dispatchEvent(inputEvent("beforeinput", true));
  if (!accepted) return JSON.stringify({ok: true, tag: el.tagName.toLowerCase(), canceled: true});
  // Page focus/beforeinput handlers can recycle or lock this same DOM node.
  // Revalidate the original record before applying the requested value.
  validate();
  const dispatchInput = () => el.dispatchEvent(inputEvent("input", false));
  if (isTextInput(el)) {
    const currentValue = String(el.value || "");
    const nextValue = clear ? text : currentValue + text;
    let proto = Object.getPrototypeOf(el);
    let setter = null;
    while (proto && !setter) {
      setter = Object.getOwnPropertyDescriptor(proto, "value")?.set || null;
      proto = Object.getPrototypeOf(proto);
    }
    if (!setter) throw new Error("target is not editable: native value setter missing");
    setter.call(el, nextValue);
    try {
      if (typeof el.setSelectionRange === "function") el.setSelectionRange(nextValue.length, nextValue.length);
    } catch (_) {}
    dispatchInput();
  } else if (el.isContentEditable) {
    let inserted = false;
    let sawInput = false;
    const observeInput = () => { sawInput = true; };
    el.addEventListener("input", observeInput, true);
    try {
      inserted = el.ownerDocument.execCommand("insertText", false, text);
    } catch (_) {
    } finally {
      el.removeEventListener("input", observeInput, true);
    }
    if (inserted && !sawInput) dispatchInput();
    if (!inserted) {
      const selection = el.ownerDocument.defaultView.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : el.ownerDocument.createRange();
      if (!selection?.rangeCount) {
        range.selectNodeContents(el);
        if (!clear) range.collapse(false);
      }
      if (clear) range.selectNodeContents(el);
      range.deleteContents();
      const node = el.ownerDocument.createTextNode(text);
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      selection?.removeAllRanges();
      selection?.addRange(range);
      dispatchInput();
    }
  } else {
    throw new Error("target is not editable");
  }
  // Editing text may change the action fingerprint, but must not change the
  // business record before a later commit or result check.
  try {
    if (!page.resolveForWait(ref)) throw new Error('target input was removed during input');
  } catch (error) {
    throw new Error('input outcome unknown after typing; observe before retrying: ' + error.message);
  }
  page.state.typing = page.ref(el);
  return JSON.stringify({ok: true, tag: el.tagName.toLowerCase()});
})()`;
}

function observationScript() {
  return `(() => { const page = (${pageTargets.toString()})(); return JSON.stringify({observationID:page.observationID()}); })()`;
}

function typeCommitScript(input, expectation) {
  return `(() => {
    // Check in the same renderer task as change/blur, so a page cannot reject
    // the value between a host-side result check and the commit command.
    const before = JSON.parse(${typeResultScript(input, 'target', expectation)});
    if (!before.matchesExpected) throw new Error('browser input did not produce the expected value');
    const page = (${pageTargets.toString()})();
    const ref = page.state.typing;
    const el = page.resolveForWait(ref);
    if (!el) throw new Error('target input not found');
    el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', {bubbles:true, composed:true}));
    if (!page.resolveForWait(ref)) throw new Error('target input was removed during change');
    el.blur();
    return JSON.stringify({committed:true});
  })()`;
}

function selectInput(input) {
  const keys=['label','value','labels','values'].filter(key=>input[key]!==undefined);
  if(keys.length!==1) throw new Error('exactly one of label, value, labels or values is required');
  const key=keys[0],many=key.endsWith('s'),items=many?input[key]:[input[key]];
  if(!Array.isArray(items) || items.length>100 || items.some(item=>typeof item!=='string') || new Set(items).size!==items.length) throw new Error('invalid select options');
  return {byLabel:key.startsWith('label'),many,items};
}

function selectScript(input) {
  const selection=selectInput(input);
  return `(async () => {
  const page = (${pageTargets.toString()})();
  const el = page.resolve(${JSON.stringify(input.selector)});
  if (!el) throw new Error('target element not found');
  if (!(el instanceof el.ownerDocument.defaultView.HTMLSelectElement)) throw new Error('select requires a native select; for custom comboboxes observe and click an option ref');
  if (!page.visible(el) || page.disabled(el)) throw new Error('target element is not interactable');
  const {byLabel,many,items}=${JSON.stringify(selection)};
  if(many && !el.multiple) throw new Error('select arrays require a native multiple select');
  const all=Array.from(el.options);
  const chosen=items.map(item=>{
    const found=all.filter(option=>byLabel?option.label.trim()===item.trim():option.value===item);
    if(!found.length) throw new Error('select option not found');
    if(found.length!==1) throw new Error('select option is ambiguous; use a unique value');
    if(page.disabled(found[0])) throw new Error('select option is not interactable');
    return found[0];
  });
  if(new Set(chosen).size!==chosen.length) throw new Error('duplicate select option');
  // Resolve and validate the entire set before changing any option.
  const expected=all.filter(option=>chosen.includes(option));
  const values=expected.map(option=>option.value),labels=expected.map(option=>option.label);
  const ref=page.ref(el);
  page.scroll(el);el.focus();
  page.resolve(ref);
  if (!page.visible(el) || page.disabled(el)) throw new Error('target element is not interactable');
  if (page.active() !== el) throw new Error('target select could not be focused');
  if (el.options.length!==all.length || all.some((option,index)=>el.options[index]!==option) ||
      expected.some((option,index)=>option.value!==values[index] || option.label!==labels[index]))
    throw new Error('select options changed before input; observe again');
  if (chosen.some(page.disabled)) throw new Error('select option is not interactable');
  if(el.multiple) {
    const set=Object.getOwnPropertyDescriptor(el.ownerDocument.defaultView.HTMLOptionElement.prototype,'selected').set;
    for(const option of all) set.call(option,chosen.includes(option));
  } else Object.getOwnPropertyDescriptor(el.ownerDocument.defaultView.HTMLSelectElement.prototype,'value').set.call(el,values[0]);
  for(const type of ['input','change']) {
    if (!page.resolveForWait(ref)) throw new Error('target select was removed during input');
    el.dispatchEvent(new el.ownerDocument.defaultView.Event(type,{bubbles:true,composed:true}));
  }
  await new Promise(resolve=>setTimeout(resolve,0));
  if (!page.resolveForWait(ref)) throw new Error('target select was removed during change');
  const actual=Array.from(el.selectedOptions);
  if(!el.isConnected || actual.length!==expected.length || actual.some((option,index)=>option!==expected[index] || option.value!==values[index] || option.label!==labels[index]))
    throw new Error('browser select did not produce the expected value; observe again before retrying');
  return JSON.stringify({ok:true,value:el.value,label:labels[0] ?? '',values,labels,multiple:el.multiple,delivered:true,effect:'unverified'});
})()`;
}

function typeResultScript(input, method, expectation) {
  return `(() => {
  const page = (${pageTargets.toString()})();
  const selector = ${JSON.stringify(String(input.selector || ""))};
  const expectedValueLength = ${JSON.stringify(Math.max(0, Math.round(Number(expectation?.expectedValueLength) || 0)))};
  const expectedValueHash = ${JSON.stringify(String(expectation?.expectedValueHash || ""))};
  const expectedCompactLength = ${JSON.stringify(Math.max(0, Math.round(Number(expectation?.expectedCompactLength ?? expectation?.expectedValueLength) || 0)))};
  const expectedCompactHash = ${JSON.stringify(String(expectation?.expectedCompactHash || expectation?.expectedValueHash || ""))};
  const textInputTypes = new Set(["text", "search", "email", "tel", "url", "password", "number", "date", "datetime-local", "month", "time", "week"]);
  const isTextInput = (node) => node instanceof node.ownerDocument.defaultView.HTMLTextAreaElement ||
    (node instanceof node.ownerDocument.defaultView.HTMLInputElement && textInputTypes.has(String(node.type || "text").toLowerCase()));
  const isPasswordInput = (node) => node instanceof node.ownerDocument.defaultView.HTMLInputElement && String(node.type || "").toLowerCase() === "password";
  const isEditable = (node) => isTextInput(node) || Boolean(node?.isContentEditable);
  const normalizeEditable = (value) => String(value || "").replace(/\uFEFF/g, "").replace(/\u200B/g, "").replace(/\\r\\n?/g, "\\n").replace(/\\n+$/g, "");
  const collapseNewlines = (value) => normalizeEditable(value).replace(/\\n+/g, "\\n");
  const editableText = (node) => normalizeEditable(typeof node?.innerText === "string" ? node.innerText : node?.textContent);
  const fingerprint = (value) => {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  };
  const el = page.resolveForWait(page.state.typing || selector);
  if (!el || el === document.body) throw new Error("target input not found after typing");
  if (!isEditable(el)) throw new Error("target is not editable after typing");
  const rect = page.bounds(el);
  const contentEditable = !isTextInput(el) && Boolean(el.isContentEditable);
  const value = contentEditable ? editableText(el) : String(el.value || "");
  const compactValue = contentEditable ? collapseNewlines(value) : value;
  const matchesExpected = (value.length === expectedValueLength && fingerprint(value) === expectedValueHash) ||
    (contentEditable && Boolean(expectedCompactHash) && compactValue.length === expectedCompactLength && fingerprint(compactValue) === expectedCompactHash);
  const result = {ok: true, tag: el.tagName.toLowerCase(), textLength: ${JSON.stringify(Array.from(String(input.text || "")).length)}, matchesExpected, cursorX: rect.left + rect.width / 2, cursorY: rect.top + Math.min(rect.height / 2, 18), method: ${JSON.stringify(method)}};
  if (isPasswordInput(el)) result.sensitive = true;
  else result.valueLength = value.length;
  return JSON.stringify(result);
})()`;
}

function scrollTargetScript(input) {
  return `(() => {
  const page = (${pageTargets.toString()})();
  const selector = ${JSON.stringify(String(input.selector || ""))};
  const deltaX = ${JSON.stringify(Number(input.deltaX) || 0)};
  const deltaY = ${JSON.stringify(Number(input.deltaY) || 0)};
  let target = selector ? page.resolve(selector) : null;
  if (!selector) {
    for (let node = page.hit(innerWidth / 2, innerHeight / 2); node; node = page.parent(node)) {
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
      const canScroll = (delta, position, maximum, overflow) => delta && (node === node.ownerDocument.scrollingElement || /^(auto|scroll)$/.test(overflow)) && (delta > 0 ? position < maximum : position > 0);
      if (canScroll(deltaY, node.scrollTop, node.scrollHeight - node.clientHeight, style.overflowY) || canScroll(deltaX, node.scrollLeft, node.scrollWidth - node.clientWidth, style.overflowX)) {
        target = node;
        break;
      }
    }
    target ||= document.scrollingElement;
  }
  if (!target) throw new Error("scroll target not found");
  let cursorX = window.innerWidth / 2;
  let cursorY = window.innerHeight / 2;
  if (target !== document.scrollingElement) {
    const rect = page.bounds(target);
    if (rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) {
      throw new Error("scroll target is outside the viewport");
    }
    cursorX = Math.max(0, Math.min(window.innerWidth - 1, rect.left + rect.width / 2));
    cursorY = Math.max(0, Math.min(window.innerHeight - 1, rect.top + rect.height / 2));
    const hit = page.hit(cursorX, cursorY);
    if (!hit || !page.contains(target, hit)) throw new Error("scroll target is not hittable");
  }
  const startX = target.scrollLeft;
  const startY = target.scrollTop;
  globalThis[Symbol.for("pudding.page.scrollTarget")] = target;
  target.scrollBy({left: deltaX, top: deltaY, behavior: "instant"});
  return JSON.stringify({ok: true, x: cursorX, y: cursorY, cursorX, cursorY, startX, startY});
})()`;
}

function scrollResultScript(input, target) {
  return `(() => {
  const scrollTarget = globalThis[Symbol.for("pudding.page.scrollTarget")];
  if (!scrollTarget?.isConnected) throw new Error("scroll target no longer exists");
  return JSON.stringify({
    ok: true,
    x: window.scrollX,
    y: window.scrollY,
    targetX: scrollTarget.scrollLeft,
    targetY: scrollTarget.scrollTop,
    moved: scrollTarget.scrollLeft !== ${JSON.stringify(target.startX)} || scrollTarget.scrollTop !== ${JSON.stringify(target.startY)},
    cursorX: ${JSON.stringify(target.x)},
    cursorY: ${JSON.stringify(target.y)},
    method: "target"
  });
})()`;
}

async function waitForScrollResult(slot, input, target) {
  let latest = {};
  for (let attempt = 0; attempt < 10; attempt += 1) {
    latest = await evaluateJSON(slot, scrollResultScript(input, target));
    const movedX = Number(input.deltaX) !== 0 && Number(latest.targetX) !== Number(target.startX);
    const movedY = Number(input.deltaY) !== 0 && Number(latest.targetY) !== Number(target.startY);
    if (movedX || movedY || (!Number(input.deltaX) && !Number(input.deltaY)) || attempt === 9) {
      return latest;
    }
    await operationDelay(20);
  }
  return latest;
}

async function dispatchCDPKey(slot, event) {
  const { text, commands, ...base } = event;
  let pressed = false;
  try {
    await slot.sendCDP('Input.dispatchKeyEvent', {
      ...base,
      type: text ? 'keyDown' : 'rawKeyDown',
      ...(text ? { text, unmodifiedText: text } : {}),
      ...(commands?.length ? { commands } : {}),
    }, { onDispatch: () => { pressed = true; } });
  } finally {
    if (pressed) {
      await releaseInput(() => slot.sendCDP('Input.dispatchKeyEvent', { ...base, type: 'keyUp' }));
    }
  }
  checkCancellation();
}

async function performContentEditableInput(slot, input, expectation, platform = process.platform) {
  const clear = Boolean(input.clear);
  const text = String(input.text || '');
  if (clear && expectation?.hasExistingText) {
    const selectAllModifiers = platform === 'darwin' ? 4 : 2;
    await dispatchCDPKey(slot, {
      key: 'a',
      code: 'KeyA',
      windowsVirtualKeyCode: 65,
      modifiers: selectAllModifiers,
      commands: platform === 'darwin' ? ['selectAll'] : [],
    });
    await dispatchCDPKey(slot, {
      key: 'Backspace',
      code: 'Backspace',
      windowsVirtualKeyCode: 8,
      modifiers: 0,
    });
  }
  if (!text) return { ok: true, tag: expectation?.tag || '' };
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    checkCancellation();
    if (lines[i]) {
      await slot.sendCDP('Input.insertText', { text: lines[i] });
    }
    if (i < lines.length - 1) {
      await dispatchCDPKey(slot, {
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        modifiers: 0,
        text: '\r',
      });
    }
  }
  checkCancellation();
  return { ok: true, tag: expectation?.tag || '' };
}

module.exports = { inputModifiers, clickOptions, selectInput, performHover, performClick, performContentEditableInput, clickValidateScript, evaluateJSON, dispatchMouseClick, observeScript, observationScript, selectScript, clickTargetScript, typePrepareScript, typeTargetInputScript, typeCommitScript, typeResultScript, scrollTargetScript, scrollResultScript, waitForScrollResult };
