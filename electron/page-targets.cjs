// Runs inside the guest. References bind observations to actual nodes in this
// document; positional CSS selectors remain available for explicit callers.
function pageTargets() {
  // Form fields are named properties in Chromium. A field named "matches"
  // can hide the method, and "parentElement" can point back into the form.
  // Read the DOM prototypes without changing the page or wrapping its nodes.
  const attr = (el, name) => Element.prototype.getAttribute.call(el, name);
  const matches = (el, selector) => Element.prototype.matches.call(el, selector);
  const property = (el, name) => Reflect.get(Element.prototype, name, el);
  const rootOf = el => Node.prototype.getRootNode.call(el);
  const viewOf = el => property(el, 'ownerDocument').defaultView;
  const localRect = el => typeof el.getBoundingClientRect === 'function'
    ? el.getBoundingClientRect() : Element.prototype.getBoundingClientRect.call(el);
  const key = Symbol.for('pudding.page.targets');
  const state = globalThis[key] ||= { prefix: Math.random().toString(36).slice(2), next: 0, refs: new Map(), nodes: new WeakMap() };
  const parent = el => property(el, 'assignedSlot') || property(el, 'parentElement') || rootOf(el)?.host || viewOf(el)?.frameElement;
  const bindingIdentity = el => {
    // An inner action key must not mask a recycled outer record, including
    // records wrapping a shadow root or a same-origin frame.
    const scopes = [];
    for (let node = el; node; node = parent(node)) {
      if (matches(node, '[data-id],[data-key]')) scopes.push([attr(node, 'data-id'), attr(node, 'data-key')]);
    }
    return JSON.stringify([property(el, 'tagName'), attr(el, 'id'), attr(el, 'href'), attr(el, 'type'), attr(el, 'name'), scopes]);
  };
  const disabled = el => {
    for (let node = el, child; node; child = node, node = parent(node)) {
      if (matches(node, '[inert],[aria-disabled="true"]')) return true;
      if (!matches(node, ':disabled')) continue;
      // Only the first legend is exempt, and only from its own fieldset.
      if (child && matches(node, 'fieldset') && matches(child, 'legend:first-of-type')) continue;
      return true;
    }
    return false;
  };
  const normalizeText = value => String(value || '').replace(/\s+/g, ' ').trim();
  // innerText may omit nested shadow content and textContent can include
  // unassigned light DOM. Native selects can also contribute every option
  // to the caption of a wrapping label, including collapsed choices.
  const composedCaption = el => {
    if (property(el, 'shadowRoot') || el.tagName === 'SLOT') return renderedText(el);
    if (!el.childElementCount || matches(el, 'select,textarea')) return;
    for (const child of Element.prototype.querySelectorAll.call(el, '*')) {
      if (property(child, 'shadowRoot') || child.tagName === 'SLOT' || child.tagName === 'SELECT') return renderedText(el);
    }
  };
  const labelText = el => composedCaption(el) ?? (el.innerText || el.textContent);
  const isPasswordInput = el => el.tagName === 'INPUT' && el.type === 'password';
  const text = el => {
    if (el.tagName === 'SELECT') return normalizeText(Array.from(el.querySelectorAll('option:checked'), option => option.label).join(' '));
    const value = matches(el, 'input[type="file"]') || isPasswordInput(el) ? "" : el.value;
    const caption = composedCaption(el);
    return normalizeText((caption ?? el.innerText) || value || attr(el, 'aria-label') || (caption ?? el.textContent));
  };
  const ariaName = el => {
    const root = rootOf(el);
    const labelledBy = (attr(el, 'aria-labelledby') || '').trim().split(/\s+/)
      .map(id => root.getElementById?.(id)).filter(Boolean)
      .map(label => composedCaption(label) ?? label.textContent).join(' ');
    return normalizeText(labelledBy) || normalizeText(attr(el, 'aria-label'));
  };
  const actionInput = el => matches(el, 'input[type="button"],input[type="submit"],input[type="reset"]');
  const accessibleName = (el, caption) => {
    const name = ariaName(el);
    if (name) return name;
    const labels = Array.from(el.labels || [], labelText).join(' ');
    if (normalizeText(labels)) return normalizeText(labels);
    if (matches(el, 'img,input[type="image"]')) return normalizeText(attr(el, 'alt') || el.title);
    if (actionInput(el)) return normalizeText(el.value || el.title);
    const content = matches(el, 'input,textarea,select') ? '' : caption ?? labelText(el);
    return normalizeText(content || el.title || attr(el, 'placeholder'));
  };
  const submission = el => {
    // A stable caption can submit a different operation, even through an
    // external button or a replacement form reusing the previous DOM id.
    const button = Element.prototype.closest.call(el, 'button,input');
    if (!button || !['submit','image'].includes(button.type)) return;
    const form = button.form;
    if (!form) return button.value;
    const forms = state.forms ||= new WeakMap();
    if (!forms.has(form)) forms.set(form, ++state.next);
    const effective = name => attr(button, 'form' + name) ?? attr(form, name);
    const action = effective('action');
    return [forms.get(form), button.name, button.value, action, action ? button.baseURI : button.ownerDocument.URL,
      effective('method'), effective('target'), effective('enctype'), button.formNoValidate || attr(form, 'novalidate') !== null];
  };
  const identity = (el, binding = bindingIdentity(el)) => {
    const row = Element.prototype.closest.call(el, 'tr,li,[role="row"],[role="listitem"]');
    // A control can be renamed outside its subtree. Only button values are
    // captions; ordinary field contents must remain editable across actions.
    const caption = actionInput(el) ? el.value : composedCaption(el);
    const destination = el.tagName === 'A' ? el.href : el.tagName === 'LABEL' ? el.htmlFor : undefined;
    return JSON.stringify([binding, el.textContent, attr(el, 'aria-label'), row?.textContent,
      accessibleName(el, caption), caption, submission(el), destination, toggleState(el),
      el.tagName === 'SELECT' ? el.multiple : undefined]);
  };
  const controlValue = el => {
    if (matches(el, 'textarea,select') || (el.tagName === 'INPUT' && !['password','file','hidden','checkbox','radio','button','submit','reset','image'].includes(el.type))) return el.value;
    return undefined;
  };
  const controlState = el => {
    const result = {};
    const ariaChecked = attr(el, 'aria-checked');
    if (matches(el, 'input[type="checkbox"],input[type="radio"]')) {
      result.checked = el.checked;
      if (el.indeterminate) result.indeterminate = true;
    } else if (['true','false'].includes(ariaChecked)) result.checked = ariaChecked === 'true';
    else if (ariaChecked === 'mixed') result.indeterminate = true;
    const expanded = attr(el, 'aria-expanded');
    if (['true','false'].includes(expanded)) result.expanded = expanded === 'true';
    const readOnly = attr(el, 'aria-readonly');
    if (['true','false'].includes(readOnly)) result.readOnly = readOnly === 'true';
    if (matches(el, 'textarea') || (el.tagName === 'INPUT' && ['text','search','email','tel','url','password','number','date','datetime-local','month','time','week'].includes(el.type))) result.readOnly = el.readOnly || result.readOnly === true;
    return result;
  };
  // Native checked/indeterminate properties can change without a DOM mutation.
  // A label or an icon in a switch can toggle the same control as a direct click.
  const toggleState = el => {
    const owner = Element.prototype.closest.call(el, 'input[type="checkbox"],input[type="radio"],label,[aria-checked]');
    const control = owner?.tagName === 'LABEL' ? owner.control : owner;
    if (!control) return;
    const {checked, indeterminate} = controlState(control);
    return JSON.stringify([checked, indeterminate]);
  };
  // Read the composed tree, including open shadow roots, assigned slots and
  // same-origin frames. Text ranges exclude unrendered nodes; values (especially
  // passwords) are not page text. Waits and control labels use normalized text.
  const renderedText = (root = document.body, {lines = false, viewport, excludeTables = false, linkFilter, mainOnly, onBlock} = {}) => {
    if (!root) return '';
    for (let el = root; el; el = parent(el)) {
      const style = viewOf(el).getComputedStyle(el);
      if (style.display === 'none' || style.contentVisibility === 'hidden') return '';
    }
    const chrome = 'nav,aside,[role=navigation],[role=complementary],[role=banner],[role=contentinfo],body > header,body > footer';
    // Preserve native paragraph/table/pre formatting on ordinary documents.
    if (lines && !viewport && !linkFilter && !onBlock && allRoots().length === 1 &&
        !Element.prototype.querySelector.call(root, mainOnly ? 'select,' + chrome : 'select')) return root.innerText.trim();
    // Merge adjacent block boundaries without folding explicit breaks in code.
    const parts = [];
    let boundary = false;
    const append = value => {
      if (!value) return;
      if (boundary) parts.push('\n');
      parts.push(value);
      boundary = false;
    };
    // Keep the author, permalink and paragraphs of a feed item together.
    // Outside items the rendered block boundaries delimit paragraphs.
    let blockStart = 0, blockNode;
    const finishBlock = () => {
      if (parts.length > blockStart) {
        const value = parts.slice(blockStart).join('').trim();
        if (value) onBlock(value, blockNode);
        blockStart = parts.length;
      }
      blockNode = undefined;
    };
    const read = (node, inheritedStyle, clip, itemLinks) => {
      const nodeType = property(node, 'nodeType');
      if (nodeType === 3) {
        if (['hidden','collapse'].includes(inheritedStyle.visibility)) return;
        const range = node.ownerDocument.createRange();
        range.selectNodeContents(node);
        if (!viewport && !range.getClientRects().length) return;
        const value = viewport ? viewport.read(range, clip) : node.data;
        if (onBlock && value) blockNode ||= node;
        return append(lines && inheritedStyle.whiteSpaceCollapse === 'collapse' ? value.replace(/[ \t\n\r]+/g, ' ') : value);
      }
      if (nodeType !== 1) return;
      if (excludeTables && matches(node, 'table,[role=table],[role=grid],[role=treegrid]')) return;
      if (mainOnly && matches(node, chrome)) return;
      const style = viewOf(node).getComputedStyle(node);
      if (style.display === 'none' || style.contentVisibility === 'hidden' || matches(node, 'script,style,template,noscript,input,textarea,select')) return;
      if (viewport) {
        clip = viewport.clip(clip, node, style);
        if (!clip) return;
      }
      if (node.tagName === 'BR') return append('\n');
      let children;
      if (node.tagName === 'SLOT' && rootOf(node).host) {
        children = node.assignedNodes({flatten:true});
        if (!children.length) children = node.childNodes;
      } else if (matches(node, 'iframe,frame')) children = node.contentDocument?.body ? [node.contentDocument.body] : [];
      else if (node.tagName === 'DETAILS' && !node.open) children = Array.from(node.children).filter(child => child.tagName === 'SUMMARY').slice(0,1);
      else children = property(node, 'shadowRoot')?.childNodes || property(node, 'childNodes');
      const cell = lines && style.display === 'table-cell';
      const block = !cell && style.display !== 'contents' && !style.display.startsWith('inline');
      const item = (linkFilter || onBlock) && matches(node, 'article,li,[role=article],[role=listitem],[role=comment]');
      const split = onBlock && !itemLinks && (item || block);
      // Several labels can point to one post. Keep all labels, but annotate
      // a destination only once per item, before search and pagination.
      if (item) itemLinks = new Set();
      if (split) {
        finishBlock();
        if (item) blockNode = node;
      }
      if (block) boundary = true;
      const start = parts.length;
      for (const child of children) read(child, style, clip, itemLinks);
      // Bind each destination to its own rendered label, even when several
      // posts share the same timestamp. Omit image-only and clipped links.
      if (linkFilter && parts.length > start && matches(node, 'a[href]')) {
        const label = parts.slice(start).join('').trim();
        const href = attr(node, 'href').trim();
        const url = label && href && href !== '#' && URL.parse(href, node.baseURI);
        if (url && (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password &&
            url.href !== label && (linkFilter === '*' || url.href.includes(linkFilter)) && !itemLinks?.has(url.href)) {
          itemLinks?.add(url.href);
          parts.push(' <' + url.href + '>');
        }
      }
      if (block) boundary = true;
      if (cell) append('\t');
      if (split) finishBlock();
    };
    const clip = viewport && viewport.childClip(parent(root));
    if (viewport && !clip) return '';
    read(root, null, clip);
    if (onBlock) finishBlock();
    const value = parts.join('');
    return lines ? value.trim() : normalizeText(value);
  };
  const roots = [], unavailableFrames = [];
  const visit = root => {
    roots.push(root);
    for (const el of root.querySelectorAll('*')) {
      const shadow = property(el, 'shadowRoot');
      if (shadow) visit(shadow);
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        if (el.contentDocument?.documentElement) visit(el.contentDocument);
        else unavailableFrames.push(attr(el, 'src') || el.title || 'embedded frame');
      }
    }
  };
  // Enumerate only when observation or a CSS lookup needs it.
  const allRoots = () => { if (!roots.length) visit(document); return roots; };
  // Coordinates belong to one document/viewport state, unlike element refs.
  // Track changes only once observations are requested; refs remain usable
  // across unrelated page changes and are checked against their own identity.
  const coordinateTracking = () => {
    const currentRoots = new Set(allRoots());
    // A detached iframe's nodes can still be connected to its old document.
    // Keep refs only in the live composed tree; text/binding checks stay with
    // action and wait resolution so ordinary mutations do not expire waits.
    for (const [token, saved] of state.refs) {
      const el = saved.node.deref();
      if (!el?.isConnected || !currentRoots.has(rootOf(el))) state.refs.delete(token);
    }
    const tracking = state.coordinates ||= { revision: 0, roots: new WeakSet(), observers: [], layout: [] };
    const observers = [];
    for (const record of tracking.observers) {
      const root = record.root.deref();
      if (currentRoots.has(root)) { observers.push(record); continue; }
      record.observer.disconnect();
      record.events.abort();
      if (root) tracking.roots.delete(root);
      tracking.revision++;
    }
    tracking.observers = observers;
    const invalidate = () => { tracking.revision++; };
    for (const root of currentRoots) {
      if (tracking.roots.has(root)) continue;
      tracking.roots.add(root);
      tracking.revision++;
      const observer = new MutationObserver(invalidate), events = new AbortController();
      observer.observe(root, {subtree: true, childList: true, attributes: true, characterData: true});
      tracking.observers.push({root: new WeakRef(root), observer, events});
      root.addEventListener('scroll', invalidate, {capture: true, signal: events.signal});
      if (root.defaultView) root.defaultView.addEventListener('resize', invalidate, {signal: events.signal});
    }
    for (const {observer} of tracking.observers) if (observer.takeRecords().length) invalidate();
    return tracking;
  };
  const coordinateID = tracking => [state.prefix, tracking.revision, innerWidth, innerHeight, devicePixelRatio, scrollX, scrollY].join(':');
  const sameRect = (a, b) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
  const intersects = (r, view) => r.width > 0 && r.height > 0 && r.x + r.width > 0 && r.y + r.height > 0 &&
    r.x < view.innerWidth && r.y < view.innerHeight;
  // Transforms can move controls without a DOM mutation. Keep just the latest
  // viewport, independent of control pagination, and never retain old nodes.
  const observationID = () => {
    const tracking = coordinateTracking(), layout = [];
    for (const root of roots) for (const el of root.querySelectorAll('*')) {
      const local = localRect(el);
      if (!intersects(local, viewOf(el))) continue;
      const rect = bounds(el, local);
      if (!intersects(rect, window)) continue;
      const old = tracking.layout[layout.length], toggle = toggleState(el);
      layout.push(old && old.node.deref() === el && sameRect(old.rect, rect) && old.toggle === toggle
        ? old : {node:new WeakRef(el), rect, toggle});
    }
    if (layout.length !== tracking.layout.length || layout.some((entry,i) => entry !== tracking.layout[i])) tracking.revision++;
    tracking.layout = layout;
    return coordinateID(tracking);
  };
  const validateObservation = (id, x, y) => {
    if (!id) throw new Error('observationID required for coordinate clicks; observe or screenshot again');
    const expired = () => new Error('coordinate observation expired; observe or screenshot again, or use an element ref');
    const tracking = coordinateTracking();
    if (id !== coordinateID(tracking)) throw expired();
    // Only remeasure boxes that covered the requested point. This catches
    // both a new target moving in and a previous one uncovering a button.
    const target = hit(x, y);
    let found = false;
    for (const {node, rect, toggle} of tracking.layout) {
      if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) continue;
      const el = node.deref();
      if (!el || !sameRect(rect, bounds(el))) throw expired();
      if (el === target) {
        if (toggle !== toggleState(el)) throw expired();
        found = true;
      }
    }
    if (target && !found) {
      // A pseudo-element can make its owner clickable beyond its layout box.
      // Only diagnose this when the original target itself is still unchanged.
      const saved = tracking.layout.find(entry => entry.node.deref() === target);
      if (saved && sameRect(saved.rect, bounds(target)) && saved.toggle === toggleState(target)) {
        throw new Error('coordinate outside target bounds. Use the intended control’s element ref from observe instead of retrying these coordinates.');
      }
      throw expired();
    }
    return target;
  };
  const query = selector => allRoots().flatMap(root => Array.from(root.querySelectorAll(selector)));
  const ref = el => {
    const binding = bindingIdentity(el), fingerprint = identity(el, binding);
    let token = state.nodes.get(el);
    if (!token || state.refs.get(token)?.identity !== fingerprint) {
      if (token) state.refs.delete(token);
      token = `pudding-ref:${state.prefix}:${++state.next}`;
      state.nodes.set(el, token);
      state.refs.set(token, { node: new WeakRef(el), identity: fingerprint, bindingIdentity: binding });
    }
    return token;
  };
  const matchSelector = selector => {
    const contains = selector.match(/^(.*):contains\((["']?)(.*?)\2\)\s*$/);
    let matches;
    try { matches = query(contains ? contains[1].trim() || '*' : selector); }
    catch { throw new Error('invalid selector: ' + selector); }
    if (contains) matches = matches.filter(el => text(el).includes(contains[3]) && visible(el));
    return matches;
  };
  const resolve = (selector, {forClick = false} = {}) => {
    if (selector.startsWith('pudding-ref:')) {
      const saved = state.refs.get(selector);
      let el = saved?.node.deref();
      // A polling page can recreate a button in place. Consume the old ref
      // once, before pointer movement. Later validation pins the new node.
      if (forClick && saved?.button && !el?.isConnected) {
        state.refs.delete(selector);
        const candidates = query(saved.button.selector);
        if (candidates.length === 1 && property(candidates[0], 'parentNode') === saved.button.parent.deref()) {
          el = candidates[0];
        }
      }
      if (!el?.isConnected || viewOf(el)?.document !== property(el, 'ownerDocument') || !allRoots().includes(rootOf(el)) || identity(el) !== saved.identity) {
        state.refs.delete(selector);
        throw new Error('target reference expired or changed; observe again');
      }
      return el;
    }
    const matches = matchSelector(selector);
    if (matches.length > 1) throw new Error('target selector is ambiguous; use a reference from observe');
    return matches[0] || null;
  };
  // Waiting observes changes to this node; changing its text/label is often the
  // desired result. Keep action resolution strict, and still reject unknown
  // refs, another document or a node recycled for a different business record.
  const resolveForWait = selector => {
    if (!selector.startsWith('pudding-ref:')) return resolve(selector);
    const saved = state.refs.get(selector);
    if (!saved) throw new Error('target reference expired or changed; observe again');
    const el = saved.node.deref();
    if (!el?.isConnected) return null;
    if (viewOf(el)?.document !== property(el, 'ownerDocument') || !allRoots().includes(rootOf(el)) || bindingIdentity(el) !== saved.bindingIdentity)
      throw new Error('target reference expired or changed; observe again');
    return el;
  };
  const resolveAllForWait = selector => {
    if (selector.startsWith('pudding-ref:')) {
      const el = resolveForWait(selector);
      return el ? [el] : [];
    }
    return matchSelector(selector);
  };
  const frameTransform = frame => {
    const r = frame.getBoundingClientRect();
    const sx = r.width / frame.offsetWidth, sy = r.height / frame.offsetHeight;
    return { x: r.left + frame.clientLeft * sx, y: r.top + frame.clientTop * sy, sx, sy };
  };
  const bounds = (el, r = localRect(el)) => {
    let x = r.x, y = r.y, width = r.width, height = r.height;
    for (let view = viewOf(el); view !== window; view = view.parent) {
      const t = frameTransform(view.frameElement);
      x = t.x + x * t.sx; y = t.y + y * t.sy; width *= t.sx; height *= t.sy;
    }
    return { x, y, left: x, top: y, right: x + width, bottom: y + height, width, height };
  };
  const waitForStable = async (...refs) => {
    const measure = () => refs.map(ref => bounds(resolve(ref)));
    let previous = measure();
    for (let attempt = 0; attempt < 5; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 25));
      const next = measure();
      if (next.every((r, i) => ['x','y','width','height'].every(key => Math.abs(r[key] - previous[i][key]) < .5))) return;
      previous = next;
    }
    throw new Error('target element is moving; observe again');
  };
  const visible = el => {
    for (let node = el; node; node = parent(node)) {
      const style = viewOf(node).getComputedStyle(node);
      if (style.visibility === 'hidden' || style.visibility === 'collapse' || style.display === 'none') return false;
    }
    const r = bounds(el);
    return r.width > 0 && r.height > 0;
  };
  const hit = (x, y, root = document) => {
    let el = root.elementFromPoint(x, y);
    // Over empty shadow padding, elementFromPoint returns this root's host.
    // It is already the hit target; descending again would never terminate.
    const shadow = el && property(el, 'shadowRoot');
    if (shadow && shadow !== root) el = hit(x, y, shadow) || el;
    if ((el?.tagName === 'IFRAME' || el?.tagName === 'FRAME') && el.contentDocument) {
      const t = frameTransform(el);
      el = hit((x - t.x) / t.sx, (y - t.y) / t.sy, el.contentDocument) || el;
    }
    return el;
  };
  // Observation and click hit testing must agree on which descendants own
  // an action. A grid cell is also useful to observe even when it is plain text.
  const atomicControls = 'a,button,input,textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=option],[role=switch],[role=menuitemcheckbox],[role=menuitemradio]';
  const controls = atomicControls + ',canvas,[role=slider],[role=combobox],[role=listbox]';
  const editingHost = el => matches(el, '[contenteditable=""],[contenteditable="true" i],[contenteditable="plaintext-only" i]') &&
    !property(el, 'parentElement')?.isContentEditable;
  const controlRole = el => attr(el, 'role') || (editingHost(el) ? 'textbox' : '');
  const hasAction = el => {
    if (matches(el, controls) || editingHost(el) || el.tabIndex >= 0 || typeof el.onclick === 'function' ||
        /(^|;)\s*click\s*:/.test(attr(el, 'jsaction') || '')) return true;
    if (viewOf(el).getComputedStyle(el).cursor !== 'pointer') return false;
    for (let anc = parent(el), pointerBroken = false; anc; anc = parent(anc)) {
      if (matches(anc, atomicControls) && visible(anc)) return false;
      if (!pointerBroken) {
        if (viewOf(anc).getComputedStyle(anc).cursor !== 'pointer') pointerBroken = true;
        else if (visible(anc)) return false;
      }
    }
    return true;
  };
  const contains = (el, node, forClick = false) => {
    for (; node; node = parent(node)) {
      if (node === el) return true;
      // Icons and text belong to the target. A nested action owns its hit
      // even if its event would also bubble up to the requested container.
      if (forClick && (hasAction(node) || matches(node, 'summary,iframe,frame') ||
          (node.tagName === 'LABEL' && node.control))) return false;
    }
    return false;
  };
  const point = (el, {forClick = false, probe = false} = {}) => {
    const r = bounds(el), left = Math.max(0, r.left), top = Math.max(0, r.top);
    const right = Math.min(innerWidth, r.right), bottom = Math.min(innerHeight, r.bottom);
    if (right <= left || bottom <= top || !visible(el)) {
      if (probe) return null;
      throw new Error('target element is not visible');
    }
    // Try the visible center first, then exposed portions of the same element.
    for (const [fx, fy] of [[.5,.5],[.2,.2],[.8,.2],[.2,.8],[.8,.8],[.5,.2],[.5,.8],[.2,.5],[.8,.5]]) {
      const x = left + (right - left) * fx, y = top + (bottom - top) * fy;
      if (contains(el, hit(x, y), forClick)) return { x, y };
    }
    if (probe) return null;
    throw new Error('target element is not hittable');
  };
  const scrollIfNeeded = (el, {forClick = false, forFocus = false} = {}) => {
    if (point(el, {forClick, probe:true})) {
      // An explicit frame only sees its own viewport. Pointer dispatch checks
      // the parent separately, but focus must also reveal an offscreen frame.
      if (forFocus && window !== window.top)
        el.scrollIntoView({behavior:'instant',block:'nearest',inline:'nearest'});
      return;
    }
    el.scrollIntoView({behavior:'instant',block:'center',inline:'center'});
    for (let view = viewOf(el); view !== window; view = view.parent)
      view.frameElement.scrollIntoView({behavior:'instant',block:'center',inline:'center'});
  };
  const focus = el => {
    scrollIfNeeded(el, {forFocus:true});
    // Only positioning the target is ours. Edits and keys can still scroll normally.
    el.focus({preventScroll:true});
  };
  const active = () => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement || el?.contentDocument?.activeElement)
      el = el.shadowRoot?.activeElement || el.contentDocument.activeElement;
    return el;
  };
  return { state, attr, matches, property, viewOf, localRect, controlRole, parent, query, ref, resolve, resolveForWait, resolveAllForWait, bounds, waitForStable, visible, disabled, hit, contains, point, scrollIfNeeded, focus, active, text, ariaName, accessibleName, actionInput, controlValue, controlState, renderedText, normalizeText, unavailableFrames, observationID, validateObservation, hasAction };
}

// The candidate and the currently tracked popup are separate. An action inside
// a menu can dismiss it, or open a different popup such as a submenu.
function pagePopupFocus(page) {
  const {state, attr, matches, parent, viewOf, visible} = page;
  const selectors = {
    menu: '[role~="menu"]', listbox: '[role~="listbox"]',
    dialog: 'dialog,[role~="dialog"],[role~="alertdialog"]',
    tree: '[role~="tree"]', grid: '[role~="grid"]',
  };
  const surfaces = [selectors.menu, selectors.listbox, selectors.dialog, '[popover]'].join(',');
  const rootOf = el => Node.prototype.getRootNode.call(el);
  const shown = el => {
    if (!el?.isConnected || (el.tagName === 'DIALOG' && !el.open) || attr(el, 'data-state') === 'closed') return false;
    if (matches(el, '[popover]') &&
        !(viewOf(el).CSS?.supports?.('selector(:popover-open)') && matches(el, ':popover-open'))) return false;
    for (let node = el; node; node = parent(node)) {
      if (matches(node, '[hidden],[aria-hidden="true"],[inert]')) return false;
    }
    return visible(el);
  };
  const isOpen = ({surface, trigger}) => {
    const owner = trigger?.deref();
    return !(owner?.isConnected && attr(owner, 'aria-expanded') === 'false') && shown(surface.deref());
  };
  const links = (el, selector) => {
    const ids = [attr(el, 'popovertarget'), attr(el, 'aria-controls'), attr(el, 'aria-owns')]
      .filter(Boolean).join(' ').match(/\S+/g) || [];
    const nodes = ids.map(id => rootOf(el).getElementById(id));
    return {
      linked: nodes.length > 0,
      missing: nodes.includes(null),
      surfaces: nodes.filter(node => node && matches(node, selector ? surfaces + ',' + selector : surfaces)),
    };
  };
  // An explicit frame can see its same-origin embedding element, but popup
  // candidates must belong to this viewport or one of its descendants.
  const rootFrame = window.frameElement;
  const prepare = el => {
    const ancestors = [];
    let trigger;
    for (let node = el; node && node !== rootFrame; node = parent(node)) {
      if (matches(node, surfaces)) ancestors.push(new WeakRef(node));
      if (trigger) continue;
      const declared = attr(node, 'aria-haspopup');
      const role = declared === 'true' ? 'menu' : declared;
      const selector = Object.hasOwn(selectors, role) ? selectors[role]
        : matches(node, '[role~="combobox"]') ? selectors.listbox : '';
      if (!selector && !matches(node, '[popovertarget],[aria-expanded][aria-controls]')) continue;
      const related = links(node, selector);
      if (!selector && !related.missing && !related.surfaces.length) continue;
      // An unlinked trigger may open a portaled popup. Only consider a popup
      // of the advertised kind that becomes visible in this DOM scope.
      const before = selector && !related.linked
        ? new WeakSet(Array.from(rootOf(node).querySelectorAll(selector)).filter(shown))
        : null;
      trigger = {node: new WeakRef(node), selector, before};
    }
    if (!trigger && !ancestors.length) return;
    const id = state.prefix + ':' + ++state.next;
    state.popupCandidate = {id, trigger, ancestors};
    return id;
  };
  const adopt = (id, previousID) => {
    const candidate = state.popupCandidate;
    if (candidate?.id !== id) return false;
    state.popupCandidate = null;
    const previous = state.openPopup && state.openPopup.id === previousID ? state.openPopup.surfaces : [];
    const panels = candidate.ancestors.map(surface =>
      previous.find(panel => panel.surface.deref() === surface.deref()) || {surface});
    const trigger = candidate.trigger;
    const owner = trigger?.node.deref();
    if (owner?.isConnected && attr(owner, 'aria-expanded') !== 'false') {
      const related = links(owner, trigger.selector);
      if (!related.linked && trigger.before) {
        const opened = Array.from(rootOf(owner).querySelectorAll(trigger.selector))
          .filter(node => !trigger.before.has(node) && shown(node));
        if (opened.length === 1) related.surfaces = opened;
      }
      for (const surface of related.surfaces) panels.push({surface: new WeakRef(surface), trigger: trigger.node});
    }
    const opened = panels.filter(isOpen);
    if (!opened.length) return false;
    state.openPopup = {id, surfaces: opened};
    return true;
  };
  return {prepare, adopt, isOpen: id => state.openPopup?.id === id && state.openPopup.surfaces.some(isOpen)};
}

module.exports = { pageTargets, pagePopupFocus };
