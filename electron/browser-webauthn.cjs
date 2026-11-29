const { execFileSync } = require('node:child_process');
const {WebAuthnFrameObserver}=require('./browser-webauthn-frames.cjs');
const {browserContentsLifetime}=require('./browser-contents-lifetime.cjs');

const channel = 'pudding:browser:webauthn-state';
const pendingError = () => Object.assign(new Error('browser authentication requires the user to finish or cancel the system WebAuthn prompt; wait for the user, then observe the page; do not replay the login or registration action'), {code:'browser_authentication_required'});

// Inspect the actual executable's entitlements, not an environment assertion.
// Ad-hoc development builds keep platform authentication unavailable.
function configureBrowserWebAuthn(app, appID, {platform=process.platform, executable=process.execPath, exec=execFileSync} = {}) {
  if (platform !== 'darwin') return {enabled:false, reason:'platform'};
  let xml;
  try {
    xml = exec('/usr/bin/codesign', ['-d', '--entitlements', ':-', executable], {encoding:'utf8', stdio:['pipe','pipe','pipe']});
  } catch (error) {
    if (error.status === 1 && String(error.stderr).includes('code object is not signed at all')) return {enabled:false, reason:'signing'};
    throw error;
  }
  if (!xml.trim()) return {enabled:false, reason:'signing'};
  const entitlements = JSON.parse(exec('/usr/bin/plutil', ['-convert','json','-o','-','-'], {input:xml, encoding:'utf8'}));
  const group = (entitlements['keychain-access-groups'] || []).find(value =>
    typeof value === 'string' && new RegExp(`^[A-Z0-9]{10}\\.${appID.replaceAll('.', '\\.')}\\.webauthn$`).test(value));
  if (!group) return {enabled:false, reason:'signing'};
  app.configureWebAuthn({touchID:{keychainAccessGroup:group}});
  return {enabled:true};
}

class BrowserWebAuthn {
  constructor({chooseAccount, contentsForFrame}) {
    this.chooseAccount = chooseAccount;
    this.contentsForFrame = contentsForFrame;
    this.states = new WeakMap();
    this.sessions = new Map();
  }

  bind(contents) {
    if (this.states.has(contents)) return this.states.get(contents);
    const lifetime = browserContentsLifetime(contents);
    const requests = new Map(), listeners = new Set(), closed = new Set(), selections = new Map();
    const active = () => [...requests.values()].some(request=>!request.conditional) || selections.size > 0;
    const changed = () => {
      if (active()) { for (const listener of listeners) listener(pendingError()); }
      else { for (const resolve of closed) resolve(); closed.clear(); }
    };
    const clear = () => {
      requests.clear();
      for (const selection of selections.keys()) selection.abort();
      selections.clear();
      changed();
    };
    const endRequest=id=>{
      requests.delete(id);
      for(const [controller,selection] of selections) if(selection.id===id) controller.abort();
    };
    const notify=(payload,owner)=>{
      if(typeof payload?.id!=='string' || payload.id.length>100) return;
      const current=requests.get(payload.id);
      if(current && current.owner!==owner) return;
      if(payload.active===true && requests.size<32) requests.set(payload.id,{owner,conditional:payload.conditional===true});
      if(payload.active===false && current) endRequest(payload.id);
      changed();
    };
    const frames=new WebAuthnFrameObserver(contents,{
      notify,
      clear:owner=>{for(const [id,request] of requests) if(request.owner===owner) endRequest(id);changed();},
      onFailure:error=>{for(const listener of listeners) listener(error);console.error(error);},
    });
    const state = {
      // Abort our account chooser, not advisory OS-request tracking. If the
      // user cancels beforeunload, a still-active system prompt must stay gated.
      cancel: () => { for (const controller of selections.keys()) controller.abort(); },
      read: () => active() ? {type:'webauthn'} : null,
      guard: () => { if(frames.failure) throw frames.failure;if (active()) throw pendingError(); },
      setupFrames:()=>frames.setup(),
      subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      waitForClose: () => active() ? new Promise(resolve => closed.add(resolve)) : Promise.resolve(),
      select: (controller, frame) => {
        // Match the native chooser to its exact document/request. A cancellation
        // in a sibling frame must never dismiss this chooser.
        const selection={id:undefined};
        selections.set(controller,selection);
        if(frame===contents.mainFrame) {
          selection.id=[...requests].findLast(([_id,request])=>request.owner===frame)?.[0];
        } else {
          frames.pendingRequest(frame).then(id=>{
            if(!selections.has(controller)) return;
            selection.id=id;
            if(!id || !requests.has(id)) controller.abort();
          },()=>{controller.abort();});
        }
        changed(); return () => { selections.delete(controller); changed(); };
      },
    };
    lifetime.on(contents,'ipc-message', (event, name, payload) => {
      // Preload notifications are advisory pause signals, never approval or
      // credential data. Native account choices are handled separately below.
      if (name !== channel || event.senderFrame !== contents.mainFrame ||
          typeof payload?.id !== 'string' || payload.id.length > 100) return;
      notify(payload,event.senderFrame);
    });
    lifetime.on(contents,'did-start-navigation', (_event, _url, inPlace, main) => { if (!inPlace && main) clear(); });
    lifetime.on(contents,'render-process-gone', clear);
    lifetime.add(() => {clear();listeners.clear();this.states.delete(contents);});
    this.states.set(contents, state);
    this.bindSession(contents.session);
    return state;
  }

  bindSession(session) {
    if (!session || this.sessions.has(session)) return;
    const selectAccount = (_event, details, callback) => {
      const frame = details.frame;
      const contents = frame && this.contentsForFrame(frame);
      const state = contents && this.states.get(contents);
      // Only an already registered managed tab/popup may show the chooser.
      if (!state || frame.isDestroyed() || frame.detached) { callback(); return; }
      const url = frame.url, controller = new AbortController();
      const release = state.select(controller, frame);
      let settled = false;
      const finish = credentialID => {
        if (settled) return;
        settled = true;
        clearInterval(checkFrame);
        controller.abort();
        release();
        callback(credentialID);
      };
      const checkFrame = setInterval(() => {
        if (contents.isDestroyed() || frame.isDestroyed() || frame.detached || frame.url !== url) finish();
      }, 200);
      controller.signal.addEventListener('abort', () => finish(), {once:true});
      Promise.resolve().then(() => this.chooseAccount(contents, {
        relyingPartyId:details.relyingPartyId, url, accounts:details.accounts,
      }, controller.signal)).then(id => {
        const valid = !frame.isDestroyed() && !frame.detached && frame.url === url &&
          details.accounts.some(account => account.credentialId === id);
        finish(valid ? id : undefined);
      }, error => {
        console.error('browser WebAuthn account selection failed', error);
        finish();
      });
    };
    this.sessions.set(session,selectAccount);
    session.on('select-webauthn-account',selectAccount);
  }
  close() {
    for (const [session,listener] of this.sessions) session.off('select-webauthn-account',listener);
    this.sessions.clear();
  }
}

function browserInteractionGate(...gates) {
  return {
    cancel: () => { for (const gate of gates) gate.cancel?.(); },
    read: () => gates.map(gate=>gate.read()).find(Boolean) || null,
    guard: () => { for (const gate of gates) gate.guard(); },
    subscribe: listener => { const dispose=gates.map(gate=>gate.subscribe(listener));return () => dispose.forEach(unsubscribe=>unsubscribe()); },
    waitForClose: async () => {
      while (gates.some(gate=>gate.read())) await Promise.all(gates.map(gate=>gate.waitForClose()));
    },
  };
}

module.exports = {BrowserWebAuthn, configureBrowserWebAuthn, browserInteractionGate};
