const { pageTargets, pagePopupFocus } = require('./page-targets.cjs');
const { browserControlTree } = require('./browser-control-tree.cjs');
const { browserTable } = require('./browser-table.cjs');
const { browserPageText, browserViewport } = require('./browser-page-text.cjs');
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

function observeScript(maxText, maxElements, offset = 0, {text = true, controls = true, structure = false, query = '', linkFilter = '', mainOnly, wholeBlock, textOffset = 0, textMode = 'document', optionOffset, tableIndex} = {}) {
  // Search a literal phrase, including when a table or line break splits it.
  const pattern = query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const setup = `
  const page = (${pageTargets.toString()})();
  const maxElements = ${JSON.stringify(maxElements)};
  const offset = ${JSON.stringify(offset)};
  const keyword = ${pattern ? `new RegExp(${JSON.stringify(pattern)}, 'iu')` : 'null'};
  const info = {
    title: document.title,
    url: location.href,
    readyState: document.readyState,
    viewport: {width: innerWidth, height: innerHeight, devicePixelRatio, scrollX, scrollY},
  };`;
  if (tableIndex !== undefined) {
    return `(() => {
      ${setup}
      const result = (${browserTable.toString()})(page, ${JSON.stringify(tableIndex)}, offset, maxElements, keyword);
      return JSON.stringify({...info, ...result});
    })()`;
  }
  return `(() => {
  ${setup}
  const maxText = ${JSON.stringify(maxText)};
  const includeText = ${JSON.stringify(text)};
  const includeControls = ${JSON.stringify(controls)};
  const viewport = (${browserViewport.toString()})(page);
  const visible = page.visible;
  const selectState = el => {
    const optionCount = el.options.length;
    const state = {multiple: el.multiple, optionCount};
    const offset = ${JSON.stringify(optionOffset)};
    let options;
    if (!${structure}) {
      // Widget observations have no option cursor. Keep their bounded preview.
      options = Array.from(el.options).filter((option,i) => i < 50 || option.selected);
    } else if (offset !== undefined) {
      state.optionOffset = Math.min(offset, optionCount);
      options = Array.prototype.slice.call(el.options, offset, offset + 50);
      if (offset + options.length < optionCount) state.nextOptionOffset = offset + options.length;
    } else if (optionCount > 10) {
      options = Array.from(el.querySelectorAll('option:checked'));
      state.nextOptionOffset = 0;
    } else options = Array.from(el.options);
    state.options = options.map(option => ({label: option.label, value: option.value, selected: option.selected, disabled: page.disabled(option)}));
    return state;
  };
  // Repeated rows often share the same name or aria-label. Check each CSS
  // candidate only once per observation, across all reachable roots.
  const uniqueTargets = new Map();
  const selectorFor = (el, ref, button = false) => {
    const tagName = page.property(el, 'tagName').toLowerCase();
    const unique = (selector, target = el) => {
      if (!uniqueTargets.has(selector)) {
        const matches = page.query(selector);
        uniqueTargets.set(selector, matches.length === 1 ? matches[0] : null);
      }
      return uniqueTargets.get(selector) === target;
    };
    const id = page.attr(el, 'id');
    if (id && unique("#" + CSS.escape(id))) return "#" + CSS.escape(id);
    for (const attr of ["name", "aria-label"]) {
      const value = page.attr(el, attr);
      if (!value || value.length > 160) continue;
      const selector = tagName + "[" + attr + "=" + CSS.escape(value) + "]";
      if (unique(selector)) return selector;
    }
    if (button) {
      // Only action inputs have a public caption in value. Never use the
      // contents of an editable (or password) field as a selector.
      const value = tagName === 'input' && page.attr(el, 'value');
      const leaf = value && value.length <= 160
        ? 'input[type=' + el.type + '][value="' + CSS.escape(value) + '"]'
        : tagName === 'button' ? 'button' : '';
      const parent = page.property(el, 'parentElement');
      const parentID = parent && page.attr(parent, 'id');
      if (leaf && parentID) {
        const anchor = '#' + CSS.escape(parentID);
        const scoped = anchor + ' > ' + leaf;
        if (unique(anchor, parent) && unique(scoped)) return scoped;
      }
      if (value && leaf && unique(leaf)) return leaf;
    }
    // In the browser, prefer the observed node to an expensive, unstable
    // nth-of-type path. Widgets still expose positional CSS when possible.
    if (${structure}) return ref;
    const parts = [];
    for (let node = el; node; node = page.property(node, 'parentElement')) {
      const anchor = page.attr(node, 'id');
      if (anchor) {
        const anchored = ["#" + CSS.escape(anchor), ...parts].join(" > ");
        if (unique(anchored)) return anchored;
      }
      const tag = page.property(node, 'tagName').toLowerCase();
      const simple = [tag, ...parts].join(" > ");
      if (unique(simple)) return simple;
      let position = 1;
      for (let sibling = page.property(node, 'previousElementSibling'); sibling; sibling = page.property(sibling, 'previousElementSibling')) {
        if (page.property(sibling, 'tagName') === page.property(node, 'tagName')) position++;
      }
      parts.unshift(tag + ":nth-of-type(" + position + ")");
      if (unique(parts.join(" > "))) return parts.join(" > ");
    }
    return ref;
  };
  const nodes = includeControls ? page.query("*") : [];
  const viewportNodes = [];
  const offscreenNodes = [];
  for (const el of nodes) {
    if (!page.matches(el, '[role=gridcell]') && !page.hasAction(el)) continue;
    if (!visible(el) && !page.matches(el, 'input[type="file"]')) continue;
    (viewport.intersects(el) ? viewportNodes : offscreenNodes).push(el);
  }
  // Keep DOM order within each group and retain offscreen targets for selector
  // clicks, but do not let collapsed, translated menus consume the first page.
  const orderedNodes = viewportNodes.concat(offscreenNodes);
  const {observedNodes, totalElements, controlTree} = ${structure && controls
    ? `(${browserControlTree.toString()})(page, orderedNodes, offset, maxElements, keyword)`
    : '{observedNodes: orderedNodes.slice(offset, offset + maxElements), totalElements: orderedNodes.length}'};
  const activeControl = ${structure && controls ? 'page.active()' : 'null'};
  const elements = [];
  for (const el of observedNodes) {
    const index = offset + elements.length;
    const tag = page.property(el, 'tagName').toLowerCase();
    const text = page.text(el).slice(0, 160);
    const href = typeof el.href === "string" ? el.href : typeof el.href?.baseVal === "string" ? el.href.baseVal : "";
    const ariaLabel = (page.attr(el, "aria-label") || "").trim().replace(/\\s+/g, " ").slice(0, 160);
    const role = page.attr(el, "role") || (page.editingHost(el) ? 'textbox' : '');
    const inputType = page.attr(el, "type");
    const disabled = page.disabled(el);
    const accessibleName = page.accessibleName(el).slice(0,160);
    const placeholder = (page.attr(el, 'placeholder') || '').slice(0,160);
    const value = page.controlValue(el);
    const rect = page.bounds(el);
    const ref = page.ref(el);
    const button = ${structure} && (tag === 'button' || page.actionInput(el));
    const selector = selectorFor(el, ref, button);
    if (button) {
      page.state.refs.get(ref).button = selector === ref ? undefined
        : {selector, parent: new WeakRef(page.property(el, 'parentNode'))};
    }
    const round = (n) => Math.round(n * 100) / 100;
    elements.push({
      index,
      tag,
      ...(text ? {text} : {}),
      ...(href ? {href} : {}),
      ...(role && role !== tag ? {role} : {}),
      ...(ariaLabel && ariaLabel !== text ? {ariaLabel} : {}),
      ...(accessibleName ? {accessibleName} : {}),
      ...(placeholder ? {placeholder} : {}),
      ...page.controlState(el),
      ...(page.matches(el, 'input[type="file"]') ? {multiple:el.multiple, hidden:!visible(el), accept:el.accept,
        directory:el.webkitdirectory, files:Array.from(el.files).slice(0,10).map(file=>({name:file.name,size:file.size,type:file.type}))} : {}),
      ...(value !== undefined ? {value: value.slice(0,160), ...(value.length > 160 ? {valueTruncated:true} : {})} : {}),
      selector,
      ref,
      ...(el === activeControl ? {focused: true} : {}),
      ...(inputType ? {inputType} : {}),
      ...(page.attr(el, 'aria-selected') !== null ? {selected: page.attr(el, 'aria-selected') === 'true'} : {}),
      ...(tag === 'select' ? selectState(el) : {}),
      bounds: {x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height)},
      ...(disabled ? {disabled: true} : {})
    });
  }
  const textResult = !includeText ? {} : ${structure
    ? `(${browserPageText.toString()})(page, viewport, maxText, ${JSON.stringify(textOffset)}, ${JSON.stringify(textMode)}, keyword, ${JSON.stringify({linkFilter, mainOnly, wholeBlock})})`
    : `(() => {
      const fullText = document.body ? document.body.innerText.trim() : "";
      return {text: fullText.slice(0, maxText), textChars: fullText.length, truncated: fullText.length > maxText};
    })()`};
  const scrollContainers = [];
  for (const el of nodes) {
    const maxScrollX = Math.max(0, el.scrollWidth - el.clientWidth);
    const maxScrollY = Math.max(0, el.scrollHeight - el.clientHeight);
    if ((!maxScrollX && !maxScrollY) || !visible(el) || !viewport.intersects(el)) continue;
    const style = page.viewOf(el).getComputedStyle(el);
    if (el !== page.property(el, 'ownerDocument').scrollingElement && !((maxScrollX && /^(auto|scroll)$/.test(style.overflowX)) || (maxScrollY && /^(auto|scroll)$/.test(style.overflowY)))) continue;
    const rect = page.bounds(el), ref = page.ref(el);
    scrollContainers.push({selector: selectorFor(el, ref), ref, bounds: {x: rect.x, y: rect.y, width: rect.width, height: rect.height}, scrollX: el.scrollLeft, scrollY: el.scrollTop, maxScrollX, maxScrollY});
    if (scrollContainers.length >= maxElements) break;
  }
  return JSON.stringify({
    ...info,
    ...(includeControls ? {coordinateSpace: 'viewport_css_pixels', observationID: page.observationID()} : {}),
    ...textResult,
    ...(includeControls ? {
      elements, totalElements, scrollContainers, unavailableFrames: page.unavailableFrames,
      controlTree,
      nextOffset: offset + elements.length < totalElements ? offset + elements.length : null
    } : {})
  });
})()`;
}

function clickTargetScript(input, method, trackPopup = false) {
  return `(async () => {
  const page = (${pageTargets.toString()})();
  const selector = ${JSON.stringify(String(input.selector || ""))};
  const x = ${JSON.stringify(input.x ?? null)}, y = ${JSON.stringify(input.y ?? null)};
  const forClick = ${method === 'pointer'};
  const el = selector ? page.resolve(selector, {forClick}) : ${input.requireObservation
    ? `page.validateObservation(${JSON.stringify(input.observationID || '')}, x, y)` : 'page.hit(x, y)'};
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
  const point = selector ? page.point(el, forClick) : {x,y};
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error("target coordinates not found");
  if (!page.visible(el) || !page.contains(el, page.hit(point.x, point.y), forClick)) throw new Error("target element is not hittable");
  if (${method !== 'hover'}) {
    page.state.click = {ref, rect: page.bounds(el), ...point, forClick};
  }
  const popupCandidate = ${trackPopup ? `(${pagePopupFocus.toString()})(page).prepare(el)` : 'undefined'};
  return JSON.stringify({ok: true, ref, tag: el.tagName.toLowerCase(), text: page.text(el).slice(0,160), ...point, cursorX: point.x, cursorY: point.y, method: ${JSON.stringify(method)}, popupCandidate});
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
    if (!page.visible(el) || !page.contains(el, page.hit(target.x, target.y), target.forClick)) throw new Error("target element is not hittable");
    return JSON.stringify({ok:true});
  })()`;
}

async function performClick(slot, input, trackPopup = false) {
  const options=clickOptions(input);
  const target = await evaluateJSON(slot, clickTargetScript(input, "pointer", trackPopup));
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

async function performHover(slot, input, trackPopup = false) {
  const target = await evaluateJSON(slot, clickTargetScript(input, 'hover', trackPopup));
  checkCancellation();
  await slot.sendCDP('Input.dispatchMouseEvent', {
    type:'mouseMoved', button:'none', buttons:0, clickCount:0,
    x:target.x, y:target.y, pointerType:'mouse',
  }, {onDispatch:markInputDispatched});
  checkCancellation();
  return {...target, delivered:true, effect:'unverified'};
}

function inputFingerprint(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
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
  const fingerprint = ${inputFingerprint.toString()};
  const el = selector ? page.resolve(selector) : page.active();
  if (!el || el === document.body) throw new Error("target input not found");
  if (!isEditable(el)) throw new Error("target is not editable");
  if (page.disabled(el) || el.readOnly || el.getAttribute("aria-readonly") === "true") {
    throw new Error("target is not editable");
  }
  const ref = page.ref(el);
  // Take the baseline before focus handlers can restore a different draft.
  const contentEditable = !isTextInput(el) && Boolean(el.isContentEditable);
  const originalValue = contentEditable ? editableText(el) : el.value;
  page.scroll(el);
  el.focus();
  page.resolve(ref);
  if (page.active() !== el) throw new Error("target input could not be focused");
  if (!contentEditable && el.value !== originalValue) throw new Error("target reference expired: input value changed on focus; observe again");
  page.state.typing = ref;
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
    } else if (originalValue.length) {
      // Select only this editor. The subsequent native edit replaces the
      // selection without deleting a draft if the page cancels beforeinput.
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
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
    ...(!contentEditable && {originalLength:originalValue.length, originalHash:fingerprint(originalValue)}),
    cursorX: cx,
    cursorY: cy,
    expectedValueLength: expectedValue.length,
    expectedValueHash: fingerprint(expectedValue),
    expectedCompactLength: expectedCompact.length,
    expectedCompactHash: fingerprint(expectedCompact)
  });
})()`;
}

function typeTargetInputScript(input, expectation) {
  return `(() => {
  const page = (${pageTargets.toString()})();
  const selector = ${JSON.stringify(String(input.selector || ""))};
  const text = ${JSON.stringify(String(input.text || ""))};
  const clear = ${JSON.stringify(Boolean(input.clear))};
  const textInputTypes = new Set(["text", "search", "email", "tel", "url", "password", "number", "date", "datetime-local", "month", "time", "week"]);
  const isTextInput = (node) => node instanceof node.ownerDocument.defaultView.HTMLTextAreaElement ||
    (node instanceof node.ownerDocument.defaultView.HTMLInputElement && textInputTypes.has(String(node.type || "text").toLowerCase()));
  const isEditable = (node) => isTextInput(node) || Boolean(node?.isContentEditable);
  if (!page.state.typing) throw new Error("target reference expired before typing; observe again");
  const el = page.resolve(page.state.typing);
  if (!el || el === document.body) throw new Error("target input not found");
  if (!isEditable(el)) throw new Error("target is not editable");
  const ref = page.ref(el);
  const currentValue = isTextInput(el) ? el.value : "";
  // A microtask between the two renderer calls can change the value without
  // touching the DOM or the element reference. Stop before any input events.
  if (isTextInput(el) && (currentValue.length !== ${JSON.stringify(expectation.originalLength)} ||
      (${inputFingerprint.toString()})(currentValue) !== ${JSON.stringify(expectation.originalHash)})) {
    throw new Error("target reference expired: input value changed before typing; observe again");
  }
  const nextValue = clear ? text : currentValue + text;
  const validate = () => {
    page.resolve(ref);
    if (page.active() !== el) throw new Error("target input could not be focused");
    if (page.disabled(el) || el.readOnly || el.getAttribute("aria-readonly") === "true") throw new Error("target is not editable");
    if (!isTextInput(el)) return;
    if (el.value !== currentValue) throw new Error("target reference expired: input value changed before typing; observe again");
    // The native value setter bypasses maxlength. Check before and after beforeinput.
    if (el.maxLength >= 0 && ["textarea", "text", "search", "email", "tel", "url", "password"].includes(el.type) &&
        nextValue.length > el.maxLength) {
      throw new Error("invalid input: text exceeds target maxlength");
    }
    // Native setters silently clear invalid dates/numbers or strip characters.
    // Probe the same kind of control off-document before changing the real one.
    const probe = el.cloneNode(false);
    probe.value = nextValue;
    if (probe.value !== nextValue) throw new Error("invalid input: target would discard or change the supplied value");
  };
  if (selector && (page.active() !== el || !el.ownerDocument.hasFocus())) el.focus();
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
  if (!accepted) throw new Error("browser input did not produce the expected value: beforeinput was canceled");
  // Page focus/beforeinput handlers can recycle or lock this same DOM node.
  // Revalidate the original record before applying the requested value.
  validate();
  const dispatchInput = () => el.dispatchEvent(inputEvent("input", false));
  if (isTextInput(el)) {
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
    const verify = () => {
      const result = JSON.parse(${typeResultScript(input, 'target', expectation)});
      if (!result.matchesExpected) throw new Error('browser input did not produce the expected value');
    };
    verify();
    const page = (${pageTargets.toString()})();
    const ref = page.state.typing;
    const el = page.resolveForWait(ref);
    if (!el) throw new Error('target input not found');
    el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', {bubbles:true, composed:true}));
    if (!page.resolveForWait(ref)) throw new Error('target input was removed during change');
    verify();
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
    if(found.length!==1) throw new Error('select option is ambiguous; use a unique label or value');
    if(page.disabled(found[0])) throw new Error('select option is not interactable');
    return found[0];
  });
  if(new Set(chosen).size!==chosen.length) throw new Error('duplicate select option');
  // Resolve and validate the entire set before changing any option.
  const expected=all.filter(option=>chosen.includes(option));
  const values=expected.map(option=>option.value),labels=expected.map(option=>option.label);
  const ref=page.ref(el);
  page.scroll(el);el.focus();
  await Promise.resolve();
  page.resolve(ref);
  if (!page.visible(el) || page.disabled(el)) throw new Error('target element is not interactable');
  if (page.active() !== el) throw new Error('target select could not be focused');
  if (el.options.length!==all.length || all.some((option,index)=>el.options[index]!==option) ||
      expected.some((option,index)=>option.value!==values[index] || option.label!==labels[index]))
    throw new Error('select options changed before input; observe again');
  if (chosen.some(page.disabled)) throw new Error('select option is not interactable');
  // Select the matched option itself: distinct labels can share a value.
  const set=Object.getOwnPropertyDescriptor(el.ownerDocument.defaultView.HTMLOptionElement.prototype,'selected').set;
  if(el.multiple) {
    for(const option of all) set.call(option,chosen.includes(option));
  } else set.call(chosen[0],true);
  const verify = type => {
    if (!page.resolveForWait(ref)) throw new Error('target select was removed during ' + type);
    const actual=Array.from(el.selectedOptions);
    if(actual.length!==expected.length || actual.some((option,index)=>option!==expected[index] || option.value!==values[index] || option.label!==labels[index]))
      throw new Error('browser select did not produce the expected value; observe again before retrying');
  };
  const dispatch = type => el.dispatchEvent(new el.ownerDocument.defaultView.Event(type,{bubbles:true,composed:true}));
  dispatch('input');
  // Allow a controlled select to restore its value before publishing change.
  await Promise.resolve();
  verify('input');
  dispatch('change');
  await new Promise(resolve=>setTimeout(resolve,0));
  verify('change');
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
  const fingerprint = ${inputFingerprint.toString()};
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

function scrollTextScript({maxTextChars, mainOnly, linkFilter, skipOverlap}) {
  return `(async () => {
    // Let scroll listeners render the new rows. Hidden views may not paint.
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 100);
      requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
    });
    const page = (${pageTargets.toString()})();
    const viewport = (${browserViewport.toString()})(page);
    return JSON.stringify((${browserPageText.toString()})(page, viewport, ${JSON.stringify(maxTextChars)}, 0, 'viewport', null, ${JSON.stringify({mainOnly, linkFilter, skipOverlap})}));
  })()`;
}

async function waitForScrollResult(slot, input, target, readOptions) {
  let latest = {};
  for (let attempt = 0; attempt < 10; attempt += 1) {
    latest = await evaluateJSON(slot, scrollResultScript(input, target));
    const movedX = Number(input.deltaX) !== 0 && Number(latest.targetX) !== Number(target.startX);
    const movedY = Number(input.deltaY) !== 0 && Number(latest.targetY) !== Number(target.startY);
    if (movedX || movedY || (!Number(input.deltaX) && !Number(input.deltaY)) || attempt === 9) {
      if (readOptions) Object.assign(latest, await evaluateJSON(slot, scrollTextScript(readOptions)));
      return latest;
    }
    await operationDelay(20);
  }
  return latest;
}

async function performContentEditableInput(slot, input, expectation, insertText = text => slot.sendCDP('Input.insertText', {text})) {
  const text = String(input.text || '').replace(/\r\n?/g, '\n');
  if (text || (input.clear && expectation.hasExistingText)) {
    checkCancellation();
    await evaluateJSON(slot, `(() => {
      const page = (${pageTargets.toString()})();
      const el = page.resolve(page.state.typing);
      if (page.active() !== el) throw new Error("target input could not be focused before typing");
      const guard = new AbortController();
      let beforeInput;
      page.state.editGuard = () => {
        const redirected = guard.signal.aborted;
        guard.abort();
        return {redirected, canceled: beforeInput?.defaultPrevented};
      };
      // Chromium applies insertText to the focus *after* beforeinput. Cancel
      // the native edit if a handler blurs the editor during that event.
      el.ownerDocument.defaultView.addEventListener("beforeinput", event => {
        if (!event.isTrusted) return;
        beforeInput = event;
        const cancel = () => {
          if (event.eventPhase === Event.NONE) return; // A later input handler may move focus normally.
          event.preventDefault();
          guard.abort();
        };
        if (event.composedPath()[0] !== el || page.active() !== el) return cancel();
        el.addEventListener("blur", cancel, {once:true, signal:guard.signal});
      }, {once:true, capture:true, signal:guard.signal});
      return true;
    })()`);
    let edit;
    try {
      // Enter can send a message. Insert the entire edit (including newlines)
      // at once so an input handler cannot redirect the remaining lines.
      checkCancellation();
      await insertText(text);
    } finally {
      edit = await releaseInput(() => evaluateJSON(slot, `(() => {
        const state = globalThis[Symbol.for('pudding.page.targets')];
        const result = state?.editGuard?.();
        delete state?.editGuard;
        return result;
      })()`));
    }
    checkCancellation();
    if (edit.redirected) throw new Error("target input could not be focused: focus changed during beforeinput");
    if (edit.canceled) throw new Error("browser input did not produce the expected value: beforeinput was canceled");
  }
  return { ok: true, tag: expectation.tag };
}

module.exports = { inputModifiers, clickOptions, selectInput, performHover, performClick, performContentEditableInput, clickValidateScript, evaluateJSON, dispatchMouseClick, observeScript, observationScript, selectScript, clickTargetScript, typePrepareScript, typeTargetInputScript, typeCommitScript, typeResultScript, scrollTargetScript, scrollResultScript, waitForScrollResult };
