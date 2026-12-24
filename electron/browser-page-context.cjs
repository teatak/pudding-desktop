const { pageTargets } = require('./page-targets.cjs');
const { checkCancellation } = require('./browser-operation.cjs');

const frameID = frame => `frame:${frame.frameTreeNodeId}:${frame.processId}:${frame.routingId}`;
const targetsSubframe = (contents, requestedID) => Boolean(requestedID && requestedID !== frameID(contents.mainFrame));
const expired = () => Object.assign(new Error('browser frame expired or detached; observe again'), {code: 'browser_frame_expired'});

function frames(contents) {
  return (contents.mainFrame?.framesInSubtree || []).filter(frame => !frame.isDestroyed() && !frame.detached);
}

function listFrames(contents) {
  return frames(contents).map(frame => ({
    frameID: frameID(frame), parentFrameID: frame.parent ? frameID(frame.parent) : '',
    url: frame.url, name: frame.name, main: !frame.parent,
  }));
}

// Read-only waits may follow the same FrameTreeNode across renderer swaps.
// Action targets still require the complete observed ID and document refs.
async function evaluateFrameWait(page, requestedID, expression) {
  const match = /^frame:(\d+):\d+:\d+$/.exec(requestedID);
  const current = () => match && frames(page.webContents).find(frame => String(frame.frameTreeNodeId) === match[1]);
  const frame = current();
  if (!frame) throw expired();
  const changed = () => Object.assign(new Error('browser frame navigated while waiting'), {code:'browser_frame_context_changed'});
  try {
    const value = await execute(frame, expression);
    if (current() !== frame) {
      if (!current()) throw expired();
      throw changed();
    }
    return {value, frameID:frameID(frame)};
  } catch (error) {
    const next = current();
    if (next && (next !== frame || frame.isDestroyed() || frame.detached)) throw changed();
    if (!next) throw expired();
    throw error;
  }
}

async function execute(frame, expression, userGesture = false) {
  checkCancellation();
  if (frame.isDestroyed() || frame.detached) throw expired();
  let timer;
  try {
    return await Promise.race([
      frame.executeJavaScript(expression, userGesture),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('browser frame evaluation timed out')), 8000); }),
    ]);
  } catch (error) {
    // WebFrameMain rejects guest exceptions as strings. The bridge and drag
    // cleanup read error.message to report what actually blocked the input.
    throw typeof error === 'string' ? new Error(error) : error;
  } finally { clearTimeout(timer); }
}

// The child can compare WindowProxy identities even across origins. Resolve
// that exact proxy in its parent's DOM, including open shadow roots; never use
// URL/name matching (both may be duplicated by a page).
function ownerScript(index, point, scroll) {
  return `(() => {
    // A frame may be inside a form whose controls shadow DOM properties.
    const property = (el, name) => Reflect.get(Element.prototype, name, el);
    const parent = el => property(el, 'assignedSlot') || property(el, 'parentElement') || Node.prototype.getRootNode.call(el).host;
    const roots = [document]; let owner;
    for (const root of roots) for (const el of root.querySelectorAll('*')) {
      const shadow = property(el, 'shadowRoot');
      if (shadow) roots.push(shadow);
      if ((el.tagName === 'IFRAME' || el.tagName === 'FRAME') && el.contentWindow === window.frames[${index}]) owner = el;
    }
    if (!owner) throw new Error('browser frame owner disappeared; observe again');
    for (let el = owner; el; el = parent(el)) {
      const style = getComputedStyle(el);
      if (style.rotate !== 'none' || style.perspective !== 'none' ||
          (style.scale !== 'none' && style.scale.split(/\\s+/).some(value => Number(value) <= 0))) {
        throw new Error('rotated, mirrored or perspective iframe is not supported');
      }
      if (style.transform !== 'none') {
        const m = new DOMMatrixReadOnly(style.transform);
        if (!m.is2D || m.b || m.c || m.a <= 0 || m.d <= 0) throw new Error('rotated or perspective iframe is not supported');
      }
      if (style.visibility !== 'visible' || style.display === 'none') throw new Error('browser frame is not visible');
    }
    const p = ${JSON.stringify(point)};
    const mappedPoint = () => {
      const r = owner.getBoundingClientRect(), sx = r.width / owner.offsetWidth, sy = r.height / owner.offsetHeight;
      const x = r.left + (owner.clientLeft + p.x) * sx, y = r.top + (owner.clientTop + p.y) * sy;
      let hit = document.elementFromPoint(x, y);
      while (hit) {
        const next = property(hit, 'shadowRoot')?.elementFromPoint(x,y);
        if (!next || next === hit) break;
        hit = next;
      }
      return hit === owner ? {x, y} : null;
    };
    let mapped = mappedPoint();
    if (!mapped && ${scroll}) {
      owner.scrollIntoView({behavior:'instant', block:'center', inline:'center'});
      mapped = mappedPoint();
    }
    if (!mapped) throw new Error('browser frame is obscured or outside the viewport');
    return mapped;
  })()`;
}

async function frameContext(page, requestedID) {
  if (!requestedID) return page;
  const frame = frames(page.webContents).find(frame => frameID(frame) === requestedID);
  if (!frame) throw expired();
  const prefix = await execute(frame, `(${pageTargets.toString()})().state.prefix`);
  const checked = expression => `(() => {
    if (globalThis[Symbol.for('pudding.page.targets')]?.prefix !== ${JSON.stringify(prefix)}) throw new Error('browser frame document changed; observe again');
    return (${expression});
  })()`;
  const validate = async () => {
    if (!frames(page.webContents).includes(frame)) throw expired();
    await execute(frame, checked('true'));
  };
  const mapPoint = async (point, scroll) => {
    await validate();
    for (let child = frame; child.parent; child = child.parent) {
      const index = await execute(child, 'Array.from({length:parent.length}, (_, i) => i).find(i => parent[i] === window)');
      if (!Number.isInteger(index)) throw expired();
      point = await execute(child.parent, ownerScript(index, point, scroll));
      const stillSame = await execute(child, `parent[${index}] === window`);
      if (!stillSame) throw expired();
    }
    await validate();
    return point;
  };
  let pressedPoint;
  return {
    ...page, frameID: requestedID,
    validateFramePoint: ({x,y}) => mapPoint({x,y}, false),
    sendCDP: async (method, params, options) => {
      if (method === 'Runtime.evaluate') {
        return {result: {value: await execute(frame, checked(params.expression), Boolean(params.userGesture))}};
      }
      if (method === 'Input.dispatchMouseEvent' || method === 'Input.dispatchDragEvent') {
        // Always release at the dispatched point, even if navigation/cancel
        // invalidates the frame between press and release.
        const point = ['mouseReleased','dragCancel'].includes(params.type) && pressedPoint
          ? pressedPoint : await mapPoint(params, params.type === 'mouseMoved' && !params.buttons && options?.scrollFrame !== false);
        const result = await page.sendCDP(method, {...params, x:point.x, y:point.y}, {
          ...options, onDispatch: () => { if (params.type === 'mousePressed' || params.type === 'dragOver' || (params.type === 'mouseMoved' && params.buttons)) pressedPoint = point; options?.onDispatch?.(); },
        });
        return result;
      }
      if ((method === 'Input.dispatchKeyEvent' && params.type !== 'keyUp') || method === 'Input.insertText') {
        await validate();
        await execute(frame, checked(`(() => { window.focus(); if (!document.hasFocus()) throw new Error('browser frame focus failed'); return true; })()`));
      }
      return page.sendCDP(method, params, options);
    },
  };
}

module.exports = { frameContext, listFrames, evaluateFrameWait, targetsSubframe };
