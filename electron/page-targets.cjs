// Runs inside the guest. References bind observations to actual nodes in this
// document; positional CSS selectors remain available for explicit callers.
function pageTargets() {
  const key = Symbol.for('pudding.page.targets');
  const state = globalThis[key] ||= { prefix: Math.random().toString(36).slice(2), next: 0, refs: new Map(), nodes: new WeakMap() };
  const parent = el => el.assignedSlot || el.parentElement || el.getRootNode()?.host || el.ownerDocument?.defaultView?.frameElement;
  const password = el => el.tagName === 'INPUT' && el.type === 'password';
  const text = el => String(el.innerText || (password(el) ? '' : el.value) || el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ');
  const bindingIdentity = el => {
    // An inner action key must not mask a recycled outer record, including
    // records wrapping a shadow root or a same-origin frame.
    const scopes = [];
    for (let node = el; node; node = parent(node)) {
      if (node.matches('[data-id],[data-key]')) scopes.push([node.getAttribute('data-id'), node.getAttribute('data-key')]);
    }
    return JSON.stringify([el.tagName, el.id, el.getAttribute('href'), el.getAttribute('type'), el.getAttribute('name'), scopes]);
  };
  const identity = (el, binding = bindingIdentity(el)) => {
    const row = el.closest('tr,li,[role="row"],[role="listitem"]');
    return JSON.stringify([binding, el.textContent, el.getAttribute('aria-label'), row?.textContent]);
  };
  const disabled = el => {
    for (let node = el; node; node = parent(node)) {
      if (node.matches(':disabled,[inert],[aria-disabled="true"]')) return true;
    }
    return false;
  };
  const normalizeText = value => String(value || '').replace(/\s+/g, ' ').trim();
  const ariaName = el => {
    const root = el.getRootNode();
    const labelledBy = (el.getAttribute('aria-labelledby') || '').trim().split(/\s+/)
      .map(id => root.getElementById?.(id)?.textContent || '').join(' ');
    return normalizeText(labelledBy) || normalizeText(el.getAttribute('aria-label'));
  };
  const accessibleName = el => {
    const name = ariaName(el);
    if (name) return name;
    const labels = Array.from(el.labels || [], label => label.innerText || label.textContent).join(' ');
    if (normalizeText(labels)) return normalizeText(labels);
    if (el.matches('img,input[type="image"]')) return normalizeText(el.getAttribute('alt') || el.title);
    if (el.matches('input[type="button"],input[type="submit"],input[type="reset"]')) return normalizeText(el.value || el.title);
    const content = el.matches('input,textarea,select') ? '' : el.innerText || el.textContent;
    return normalizeText(content || el.title || el.getAttribute('placeholder'));
  };
  const controlValue = el => {
    if (el.matches('textarea,select') || (el.tagName === 'INPUT' && !['password','file','hidden','checkbox','radio','button','submit','reset','image'].includes(el.type))) return el.value;
    return undefined;
  };
  const controlState = el => {
    const result = {};
    const ariaChecked = el.getAttribute('aria-checked');
    if (el.matches('input[type="checkbox"],input[type="radio"]')) {
      result.checked = el.checked;
      if (el.indeterminate) result.indeterminate = true;
    } else if (['true','false'].includes(ariaChecked)) result.checked = ariaChecked === 'true';
    else if (ariaChecked === 'mixed') result.indeterminate = true;
    const expanded = el.getAttribute('aria-expanded');
    if (['true','false'].includes(expanded)) result.expanded = expanded === 'true';
    const readOnly = el.getAttribute('aria-readonly');
    if (['true','false'].includes(readOnly)) result.readOnly = readOnly === 'true';
    if (el.matches('textarea') || (el.tagName === 'INPUT' && ['text','search','email','tel','url','password','number','date','datetime-local','month','time','week'].includes(el.type))) result.readOnly = el.readOnly || result.readOnly === true;
    return result;
  };
  // Read the composed tree, including open shadow roots, assigned slots and
  // same-origin frames. Text ranges exclude unrendered nodes; values (especially
  // passwords) are not page text. Normalize whitespace equally on both sides.
  const renderedText = (root = document.body) => {
    if (!root) return '';
    for (let el = root; el; el = parent(el)) {
      const style = el.ownerDocument.defaultView.getComputedStyle(el);
      if (style.display === 'none' || style.contentVisibility === 'hidden') return '';
    }
    const read = (node, inheritedStyle) => {
      if (node.nodeType === 3) {
        if (['hidden','collapse'].includes(inheritedStyle?.visibility)) return '';
        const range = node.ownerDocument.createRange();
        range.selectNodeContents(node);
        return range.getClientRects().length ? node.textContent : '';
      }
      if (node.nodeType !== 1) return '';
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
      if (style.display === 'none' || style.contentVisibility === 'hidden' || node.matches('script,style,template,noscript,input,textarea')) return '';
      if (node.tagName === 'BR') return '\n';
      let children;
      if (node.tagName === 'SLOT' && node.getRootNode().host) {
        children = node.assignedNodes({flatten:true});
        if (!children.length) children = node.childNodes;
      } else if (node.matches('iframe,frame')) children = node.contentDocument?.body ? [node.contentDocument.body] : [];
      else if (node.tagName === 'DETAILS' && !node.open) children = Array.from(node.children).filter(child => child.tagName === 'SUMMARY').slice(0,1);
      else children = (node.shadowRoot || node).childNodes;
      const content = Array.from(children, child => read(child, style)).join('');
      return style.display === 'contents' || style.display.startsWith('inline') ? content : '\n' + content + '\n';
    };
    return normalizeText(read(root));
  };
  const roots = [], unavailableFrames = [];
  const visit = root => {
    roots.push(root);
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) visit(el.shadowRoot);
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        if (el.contentDocument?.documentElement) visit(el.contentDocument);
        else unavailableFrames.push(el.getAttribute('src') || el.title || 'embedded frame');
      }
    }
  };
  // Enumerate only when observation or a CSS lookup needs it.
  const allRoots = () => { if (!roots.length) visit(document); return roots; };
  // Coordinates belong to one document/viewport state, unlike element refs.
  // Track changes only once observations are requested; refs remain usable
  // across unrelated page changes and are checked against their own identity.
  const observationID = () => {
    const currentRoots = new Set(allRoots());
    // A detached iframe's nodes can still be connected to its old document.
    // Keep refs only in the live composed tree; text/binding checks stay with
    // action and wait resolution so ordinary mutations do not expire waits.
    for (const [token, saved] of state.refs) {
      const el = saved.node.deref();
      if (!el?.isConnected || !currentRoots.has(el.getRootNode())) state.refs.delete(token);
    }
    const tracking = state.coordinates ||= { revision: 0, roots: new WeakSet(), observers: [] };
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
    return [state.prefix, tracking.revision, innerWidth, innerHeight, devicePixelRatio, scrollX, scrollY].join(':');
  };
  const validateObservation = id => {
    if (!id) throw new Error('observationID required for coordinate clicks; observe or screenshot again');
    if (id !== observationID()) throw new Error('coordinate observation expired; observe or screenshot again, or use an element ref');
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
  const resolve = selector => {
    if (selector.startsWith('pudding-ref:')) {
      const saved = state.refs.get(selector), el = saved?.node.deref();
      if (!el?.isConnected || el.ownerDocument.defaultView?.document !== el.ownerDocument || !allRoots().includes(el.getRootNode()) || identity(el) !== saved.identity) {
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
    if (el.ownerDocument.defaultView?.document !== el.ownerDocument || !allRoots().includes(el.getRootNode()) || bindingIdentity(el) !== saved.bindingIdentity)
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
  const bounds = el => {
    const r = el.getBoundingClientRect();
    let x = r.x, y = r.y, width = r.width, height = r.height;
    for (let view = el.ownerDocument.defaultView; view !== window; view = view.parent) {
      const t = frameTransform(view.frameElement);
      x = t.x + x * t.sx; y = t.y + y * t.sy; width *= t.sx; height *= t.sy;
    }
    return { x, y, left: x, top: y, right: x + width, bottom: y + height, width, height };
  };
  const visible = el => {
    for (let node = el; node; node = parent(node)) {
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
      if (style.visibility === 'hidden' || style.visibility === 'collapse' || style.display === 'none') return false;
    }
    const r = bounds(el);
    return r.width > 0 && r.height > 0;
  };
  const hit = (x, y, root = document) => {
    let el = root.elementFromPoint(x, y);
    // Over empty shadow padding, elementFromPoint returns this root's host.
    // It is already the hit target; descending again would never terminate.
    if (el?.shadowRoot && el.shadowRoot !== root) el = hit(x, y, el.shadowRoot) || el;
    if ((el?.tagName === 'IFRAME' || el?.tagName === 'FRAME') && el.contentDocument) {
      const t = frameTransform(el);
      el = hit((x - t.x) / t.sx, (y - t.y) / t.sy, el.contentDocument) || el;
    }
    return el;
  };
  const contains = (el, node) => {
    for (; node; node = parent(node)) if (node === el) return true;
    return false;
  };
  const point = el => {
    const r = bounds(el), left = Math.max(0, r.left), top = Math.max(0, r.top);
    const right = Math.min(innerWidth, r.right), bottom = Math.min(innerHeight, r.bottom);
    if (!visible(el) || right <= left || bottom <= top) throw new Error('target element is not visible');
    // Try the visible center first, then exposed portions of the same element.
    for (const [fx, fy] of [[.5,.5],[.2,.2],[.8,.2],[.2,.8],[.8,.8],[.5,.2],[.5,.8],[.2,.5],[.8,.5]]) {
      const x = left + (right - left) * fx, y = top + (bottom - top) * fy;
      if (contains(el, hit(x, y))) return { x, y };
    }
    throw new Error('target element is not hittable');
  };
  const scroll = el => {
    el.scrollIntoView({behavior:'instant',block:'center',inline:'center'});
    for (let view = el.ownerDocument.defaultView; view !== window; view = view.parent)
      view.frameElement.scrollIntoView({behavior:'instant',block:'center',inline:'center'});
  };
  const active = () => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement || el?.contentDocument?.activeElement)
      el = el.shadowRoot?.activeElement || el.contentDocument.activeElement;
    return el;
  };
  return { state, parent, query, ref, resolve, resolveForWait, resolveAllForWait, bounds, visible, disabled, hit, contains, point, scroll, active, text, ariaName, accessibleName, controlValue, controlState, renderedText, normalizeText, unavailableFrames, observationID, validateObservation };
}

module.exports = { pageTargets };
