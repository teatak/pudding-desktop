const {isolateAppBadge}=require('./browser-badge-preload.cjs');
const bindingName='__puddingWebAuthnFrameState';
const trackerKey='pudding.browser.webauthn.frame';

// Runs in each child document, with no Node or credential bridge. The binding
// reports advisory lifecycle state only; Chromium still owns the authentication.
function trackFrame(bindingName,trackerKey) {
  if (window.top===window || !isSecureContext || !globalThis.CredentialsContainer) return;
  const key=Symbol.for(trackerKey), existing=globalThis[key];
  if (existing) { existing.report();return; }
  const pending=new Map();
  const notify=(id,active,conditional)=>globalThis[bindingName](JSON.stringify({id,active,conditional}));
  Object.defineProperty(globalThis,key,{value:{
    pending:()=>[...pending.keys()].at(-1),
    report:()=>{for(const [id,conditional] of pending) notify(id,true,conditional);},
  }});
  for(const method of ['create','get']) {
    const original=CredentialsContainer.prototype[method];
    CredentialsContainer.prototype[method]=function(...args) {
      if (!args[0]?.publicKey) return original.apply(this,args);
      const id=crypto.randomUUID(), conditional=args[0].mediation==='conditional';
      const finish=()=>{pending.delete(id);notify(id,false,conditional);};
      pending.set(id,conditional);notify(id,true,conditional);
      try {return original.apply(this,args).finally(finish);}
      catch(error) {finish();throw error;}
    };
  }
  addEventListener('pagehide',()=>{for(const id of pending.keys()) notify(id,false,false);pending.clear();});
}

const {browserContentsLifetime}=require('./browser-contents-lifetime.cjs');
class WebAuthnFrameObserver {
  constructor(contents,{notify,clear,onFailure}) {
    this.contents=contents;this.notify=notify;this.clear=clear;this.onFailure=onFailure;
    this.contexts=new Map();this.sessions=new Map();this.failure=null;
    const debug=contents.debugger;
    this.message=(_event,method,params,sessionID='')=>this.onMessage(method,params,sessionID);
    this.detached=()=>{this.reset();};
    const lifetime=browserContentsLifetime(contents);
    lifetime.on(debug,'message',this.message);lifetime.on(debug,'detach',this.detached);
    lifetime.add(()=>this.reset());
  }

  reset() {
    for(const owner of this.contexts.keys()) this.clear(owner);
    this.contexts.clear();this.sessions.clear();this.failure=null;
  }

  clearSession(sessionID) {
    for(const [owner,context] of this.contexts) if(context.sessionID===sessionID) {
      this.clear(owner);this.contexts.delete(owner);
    }
  }

  async setup(sessionID='') {
    if(this.sessions.has(sessionID)) return this.sessions.get(sessionID);
    const send=(method,params={})=>this.contents.debugger.sendCommand(method,params,sessionID || undefined);
    const job=Promise.resolve().then(async()=>{
      await send('Page.enable');
      await send('Runtime.enable');
      await send('Runtime.addBinding',{name:bindingName});
      // Session preloads don't run in child frames with nodeIntegrationInSubFrames off.
      await send('Page.addScriptToEvaluateOnNewDocument',{
        source:`if (window.top !== window) (${isolateAppBadge.toString()})();
          (${trackFrame.toString()})(${JSON.stringify(bindingName)},${JSON.stringify(trackerKey)});`,runImmediately:true,
      });
      // Pause OOPIFs until their lifecycle hook is installed. Chromium also
      // pauses dedicated workers even when the filter excludes their events,
      // so subscribe to them on both the page and every nested OOPIF.
      await send('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true,
        filter:[{type:'iframe',exclude:false},{type:'worker',exclude:false},{exclude:true}]});
      if(sessionID) await send('Runtime.runIfWaitingForDebugger');
    });
    this.sessions.set(sessionID,job);
    return job;
  }

  onMessage(method,params,sessionID) {
    const owner=`${sessionID}:${params.executionContextId ?? params.context?.id}`;
    if(method==='Runtime.executionContextCreated' && params.context.auxData?.isDefault) {
      this.contexts.set(owner,{sessionID});
    } else if(method==='Runtime.executionContextDestroyed') {
      this.clear(owner);this.contexts.delete(owner);
    } else if(method==='Runtime.executionContextsCleared') {
      this.clearSession(sessionID);
    } else if(method==='Runtime.bindingCalled' && params.name===bindingName && this.contexts.has(owner)) {
      let payload;try {payload=JSON.parse(params.payload);} catch {return;}
      this.notify(payload,owner);
    } else if(method==='Target.attachedToTarget' && params.targetInfo.type==='worker' && params.waitingForDebugger) {
      // Workers have no document. Resume them without installing frame hooks.
      this.contents.debugger.sendCommand('Runtime.runIfWaitingForDebugger',{},params.sessionId).catch(error=>{
        if(!this.contents.isDestroyed()) console.error('Could not resume browser worker',error);
      });
    } else if(method==='Target.attachedToTarget' && params.targetInfo.type==='iframe') {
      const child=params.sessionId;
      this.setup(child).catch(error=>{
        // Detaching/navigating an iframe legitimately cancels its setup commands.
        if(!this.sessions.has(child) || this.contents.isDestroyed()) return;
        this.failure=Object.assign(new Error(`WebAuthn frame tracking failed: ${error.message}`),{code:'browser_authentication_tracking_failed'});
        this.onFailure(this.failure);
        // Never strand a renderer paused by our auto-attach policy.
        this.contents.debugger.sendCommand('Runtime.runIfWaitingForDebugger',{},child).catch(resumeError=>{
          if(this.sessions.has(child) && !this.contents.isDestroyed()) console.error('Could not resume WebAuthn frame after setup failure',resumeError);
        });
      });
    } else if(method==='Target.detachedFromTarget') {
      this.clearSession(params.sessionId);this.sessions.delete(params.sessionId);
    }
  }

  async pendingRequest(frame) {
    return frame.executeJavaScript(`globalThis[Symbol.for(${JSON.stringify(trackerKey)})]?.pending()`);
  }
}

module.exports={WebAuthnFrameObserver};
