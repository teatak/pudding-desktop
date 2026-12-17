const {randomUUID} = require('node:crypto');
const path = require('node:path');
const {browserContentsLifetime}=require('./browser-contents-lifetime.cjs');
const managedBrowserPartition = 'persist:pudding-default';
const configuredSessions = new WeakMap();

function configureManagedBrowserPermissions(session, controller) {
  if (!session || typeof session !== 'object') throw new TypeError('managed browser session is required');
  const configured = configuredSessions.get(session);
  if (configured && (!controller || configured.controller === controller)) return;
  session.setPermissionCheckHandler((contents, permission, origin, details) => controller?.check(contents, permission, origin, details) || false);
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (controller) controller.request(contents, permission, callback, details);
    else callback(false);
  });
  session.setDevicePermissionHandler(() => false);
  if (!configured) {
    for (const type of ['frame', 'service-worker']) {
      session.registerPreloadScript({type, filePath: path.join(__dirname, 'browser-badge-preload.cjs')});
    }
    for (const name of ['select-hid-device','select-serial-port','select-usb-device']) session.on(name, denyDeviceSelection);
  }
  configuredSessions.set(session, {controller});
}
function denyDeviceSelection(event, ...args) {
  event?.preventDefault?.();
  args.findLast(value => typeof value === 'function')?.('');
}
function secureOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)) ? url.origin : null;
  } catch { return null; }
}
function permissionNames(permission, details, check = false) {
  if (permission === 'media') {
    const types = check ? [details.mediaType] : details.mediaTypes;
    if (!types?.length || types.some(type => !['audio','video'].includes(type))) return [];
    return [...new Set(types.map(type => type === 'video' ? 'camera' : 'microphone'))];
  }
  const name = {'geolocation':'location','geolocation-approximate':'location','clipboard-read':'clipboardRead',
    'deprecated-sync-clipboard-read':'clipboardRead'}[permission];
  return name ? [name] : [];
}
const pendingError = () => Object.assign(new Error('website permission needs user approval in Pudding; wait for the user, then observe; never replay the triggering action'), {code:'browser_permission_required'});

class BrowserPermissions {
  constructor({owner, prompt, changed = () => {}}) {
    this.owner = owner; this.prompt = prompt; this.changed = changed;
    this.states = new Map(); this.sessions=new Set();this.promptQueue = Promise.resolve();
  }
  bind(contents) {
    if (this.states.has(contents)) return this.states.get(contents).gate;
    const lifetime=browserContentsLifetime(contents);
    const state = {contents, decisions:new Map(), versions:new WeakMap(), navigating:new Set(), mainNavigating:false, pending:null, listeners:new Set(), waiters:new Set(), timer:null};
    const gate = state.gate = {
      cancel: () => state.pending?.finish(false),
      read: () => state.pending ? {type:'permission'} : null,
      guard: () => { if (state.pending) throw pendingError(); },
      subscribe: listener => {state.listeners.add(listener);return () => state.listeners.delete(listener);},
      waitForClose: () => state.pending ? new Promise(resolve => state.waiters.add(resolve)) : Promise.resolve(),
    };
    this.states.set(contents, state);
    if (contents.session) {configureManagedBrowserPermissions(contents.session, this);this.sessions.add(contents.session);}
    lifetime.on(contents,'did-start-navigation', event => {
      if (event.isSameDocument) return;
      const frames = event.isMainFrame || !event.frame ? null : event.frame.framesInSubtree;
      if (!frames) state.mainNavigating=true;
      else for (const frame of frames) state.navigating.add(frame.frameTreeNodeId);
      if (frames) for (const frame of frames) state.versions.set(frame, (state.versions.get(frame) || 0) + 1);
      else state.versions=new WeakMap();
      if (state.pending && (!frames || frames.includes(state.pending.target.frame))) state.pending.finish(false);
      for (const [key, decision] of state.decisions) if (!frames || frames.includes(decision.target.frame)) state.decisions.delete(key);
      this.notify(state);
    });
    const committed = (_event,_url,_code,_text,main,processId,routingId) => {
      if (main) state.mainNavigating=false;
      const frame=contents.mainFrame.framesInSubtree.find(frame=>frame.processId===processId && frame.routingId===routingId);
      if (frame) state.navigating.delete(frame.frameTreeNodeId);
    };
    lifetime.on(contents,'did-frame-navigate', committed);
    lifetime.on(contents,'did-stop-loading',()=>{state.mainNavigating=false;state.navigating.clear();});
    const clear = () => {
      state.pending?.finish(false);state.decisions.clear();state.versions=new WeakMap();state.navigating.clear();state.mainNavigating=false;this.notify(state);
    };
    lifetime.on(contents,'render-process-gone', clear);
    lifetime.add(() => {clear();state.listeners.clear();this.states.delete(contents);});
    return gate;
  }
  target(contents, details = {}, origin) {
    const state = this.states.get(contents), owner = contents && this.owner(contents);
    if (!state || state.revoking || state.mainNavigating || !owner || owner.disposed || contents.isDestroyed() || typeof details.isMainFrame !== 'boolean') return null;
    const top = contents.mainFrame;
    const frames = details.isMainFrame ? [top] : top.framesInSubtree.filter(frame => frame !== top);
    const matches = frames.filter(frame => !frame.isDestroyed() && !frame.detached && frame.url === details.requestingUrl);
    // Electron does not expose a request frame ID. Ambiguous same-URL frames
    // cannot safely share a grant; never fall back to the top-level origin.
    if (matches.length !== 1) return null;
    const frame = matches[0], requestOrigin = secureOrigin(frame.origin), topOrigin = secureOrigin(top.origin);
    if (state.navigating.has(frame.frameTreeNodeId)) return null;
    if (!requestOrigin || !topOrigin || secureOrigin(details.requestingUrl) !== requestOrigin ||
        (origin !== undefined && secureOrigin(origin) !== requestOrigin) ||
        (details.securityOrigin !== undefined && secureOrigin(details.securityOrigin) !== requestOrigin)) return null;
    return {frame, url:frame.url, origin:requestOrigin, topOrigin, version:state.versions.get(frame) || 0,
      sessionID:owner.sessionID, tabID:owner.tabID, windowID:owner.windowID || ''};
  }
  valid(state, target) {
    const contents = state.contents, owner = this.owner(contents);
    return owner && !owner.disposed && owner.sessionID === target.sessionID && owner.tabID === target.tabID &&
      (owner.windowID || '') === target.windowID && !contents.isDestroyed() && !target.frame.isDestroyed() && !target.frame.detached &&
      contents.mainFrame.framesInSubtree.includes(target.frame) &&
      target.frame.origin === target.origin && contents.mainFrame.origin === target.topOrigin &&
      (state.versions.get(target.frame) || 0) === target.version;
  }
  key(target, permission) { return `${target.frame.frameTreeNodeId}:${target.version}:${permission}`; }
  check(contents, permission, origin, details = {}) {
    if (permission === 'clipboard-sanitized-write') return Boolean(this.target(contents, details, origin));
    const target = this.target(contents, details, origin), names = permissionNames(permission, details, true);
    if (!target || !names.length) return false;
    const state = this.states.get(contents);
    return names.every(name => {
      const decision = state.decisions.get(this.key(target, name));
      return decision?.decision === 'allowed' && this.valid(state, decision.target);
    });
  }
  request(contents, permission, callback, details = {}) {
    if (permission === 'clipboard-sanitized-write') {callback(Boolean(this.target(contents, details)));return;}
    const target = this.target(contents, details), names = permissionNames(permission, details);
    if (!target || !names.length) {callback(false);return;}
    const state = this.states.get(contents);
    const decisions = names.map(name => state.decisions.get(this.key(target, name))).filter(decision => decision && this.valid(state, decision.target));
    if (decisions.some(decision => decision.decision === 'denied')) {callback(false);return;}
    if (decisions.length === names.length) {callback(true);return;}
    // A page cannot pile up permission dialogs while one decision is pending.
    if (state.pending) {callback(false);return;}
    const controller = new AbortController();
    const pending = {target, finish:(allow, remember = false) => {
      if (state.pending !== pending) return;
      const valid = this.valid(state, target);
      state.pending = null;controller.abort();
      if (remember && valid) for (const name of names) state.decisions.set(this.key(target,name), {
        id:randomUUID(), target, permission:name, decision:allow ? 'allowed' : 'denied',
      });
      this.notify(state);
      callback(Boolean(allow && valid));
    }};
    state.pending = pending;this.notify(state);
    const show = async () => {
      if (controller.signal.aborted) return;
      try {
        const allow = await this.prompt(contents, {origin:target.origin, topOrigin:target.topOrigin, permissions:names}, controller.signal);
        pending.finish(allow === true, true);
      } catch (error) {console.error('browser permission prompt failed',error);pending.finish(false);}
    };
    this.promptQueue = this.promptQueue.then(show,show);
  }
  notify(state) {
    if (state.pending) for (const listener of state.listeners) listener(pendingError());
    else {for (const resolve of state.waiters) resolve();state.waiters.clear();}
    // Frame removal has no WebContents permission-cancellation event. Monitor
    // only while a prompt or decision exists; never keep a grant for a dead frame.
    if ((state.pending || state.decisions.size) && !state.timer) {
      state.timer = setInterval(() => this.prune(state),250);state.timer.unref?.();
    } else if (!state.pending && !state.decisions.size) {clearInterval(state.timer);state.timer=null;}
    this.changed();
  }
  prune(state) {
    if (state.pending && !this.valid(state,state.pending.target)) state.pending.finish(false);
    let removed = false;
    for (const [key,decision] of state.decisions) if (!this.valid(state,decision.target)) {state.decisions.delete(key);removed=true;}
    if (removed) this.notify(state);
  }
  list() {
    const records=[];
    for (const state of this.states.values()) {
      this.prune(state);
      for (const decision of state.decisions.values()) {
        const {id,permission,decision:status,target} = decision;
        records.push({id,permission,decision:status,origin:target.origin,topOrigin:target.topOrigin,
          sessionID:target.sessionID,tabID:target.tabID,windowID:target.windowID});
      }
    }
    return records;
  }
  async revoke(id) {
    for (const state of this.states.values()) {
      if (![...state.decisions.values()].some(decision => decision.id === id)) continue;
      // Reload tears down active media tracks/geolocation watches too; removing
      // a permission-check flag alone cannot revoke an already running stream.
      state.pending?.finish(false);state.decisions.clear();this.notify(state);
      if (state.contents.isDestroyed()) return;
      state.revoking = true;
      try {
        await new Promise((resolve,reject) => {
          const contents = state.contents;
          const finish = error => {
            clearTimeout(timer);contents.off('did-finish-load',loaded);contents.off('did-fail-load',failed);contents.off('destroyed',closed);contents.off('will-prevent-unload',allowReload);
            error ? reject(error) : resolve();
          };
          const allowReload = event => event.preventDefault();
          const loaded = () => finish();
          const closed = () => finish();
          const failed = (_event,code,message,_url,main) => {if (main !== false) finish(new Error(`permission reset reload failed: ${message} (${code})`));};
          const timer = setTimeout(()=>finish(new Error('permission reset reload timed out')),15000);
          contents.once('did-finish-load',loaded);contents.on('did-fail-load',failed);contents.once('destroyed',closed);contents.on('will-prevent-unload',allowReload);
          try {contents.reload();} catch (error) {finish(error);}
        });
      } finally {state.revoking=false;}
      return;
    }
    throw new Error('browser permission expired');
  }
  close() {
    for (const state of this.states.values()) {state.pending?.finish(false);state.decisions.clear();this.notify(state);}
    this.states.clear();
    for(const session of this.sessions) if(configuredSessions.get(session)?.controller===this) {
      session.setPermissionCheckHandler(()=>false);
      session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
      configuredSessions.set(session,{controller:undefined});
    }
    this.sessions.clear();
  }
}
module.exports = {configureManagedBrowserPermissions, managedBrowserPartition, BrowserPermissions};
