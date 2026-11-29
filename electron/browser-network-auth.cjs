const {showBrowserNetworkAuth}=require('./browser-network-auth-prompt.cjs');
const {browserContentsLifetime}=require('./browser-contents-lifetime.cjs');

const pendingError=()=>Object.assign(new Error('browser network authentication requires the user to finish or cancel the native sign-in or client certificate dialog; wait for the user, then observe again; do not replay the action'),{code:'browser_authentication_required'});
const origin=url=>{try {return new URL(url).origin;} catch {return '';}};

// Credentials stay between a dedicated native dialog and Chromium's callback.
// No credential persistence, renderer bridge or automation response is involved.
class BrowserNetworkAuth {
  constructor({owner,prompt=showBrowserNetworkAuth}) {
    this.owner=owner;this.prompt=prompt;this.states=new WeakMap();this.queue=Promise.resolve();
  }
  cancel(contents) {this.states.get(contents)?.cancel();}
  bind(contents) {
    if(this.states.has(contents)) return this.states.get(contents);
    const lifetime=browserContentsLifetime(contents);
    const pending=new Set(),listeners=new Set(),waiters=new Set();
    const changed=()=>{
      if(pending.size) {for(const listener of listeners) listener(pendingError());}
      else {for(const resolve of waiters) resolve();waiters.clear();}
    };
    const cancel=()=>{for(const request of [...pending]) request.finish();};
    const gate={
      cancel,
      read:()=>pending.size ? {type:'network-authentication'} : null,
      guard:()=>{if(pending.size) throw pendingError();},
      subscribe:listener=>{listeners.add(listener);return()=>listeners.delete(listener);},
      waitForClose:()=>pending.size ? new Promise(resolve=>waiters.add(resolve)) : Promise.resolve(),
    };
    this.states.set(contents,gate);
    const request=(data,callback,certificates)=>{
      const owner=this.owner(contents);
      if(!owner || pending.size>=8) {callback();return;}
      const frame=contents.mainFrame;
      const controller=new AbortController();
      const valid=()=>!contents.isDestroyed() && this.owner(contents)===owner && !owner.disposed &&
        contents.mainFrame===frame && !frame.isDestroyed() && !frame.detached;
      let settled=false,monitor;
      const entry={finish:result=>{
        if(settled) return;
        settled=true;clearInterval(monitor);controller.abort();pending.delete(entry);changed();
        if(result?.accept && valid()) {
          if(data.kind==='certificate' && Number.isInteger(result.index) && certificates[result.index]) {callback(certificates[result.index]);return;}
          if(data.kind!=='certificate' && typeof result.username==='string' && typeof result.password==='string') {callback(result.username,result.password);return;}
        }
        callback();
      }};
      pending.add(entry);changed();
      monitor=setInterval(()=>{if(!valid()) entry.finish();},250);monitor.unref?.();
      const show=async()=>{
        if(settled) return;
        if(!valid()) {entry.finish();return;}
        try {entry.finish(await this.prompt(contents,data,controller.signal));}
        catch {entry.finish();console.warn('Browser network authentication dialog failed; request cancelled.');}
      };
      // One modal at a time, including requests from other managed tabs/popups.
      this.queue=this.queue.then(show,show);
    };
    lifetime.on(contents,'login',(event,details,authInfo,callback)=>{
      event.preventDefault();
      request({kind:authInfo.isProxy?'proxy':'http',origin:origin(details.url),
        host:authInfo.host,port:authInfo.port,scheme:authInfo.scheme,realm:authInfo.realm,
        retry:details.firstAuthAttempt===false},callback);
    });
    lifetime.on(contents,'select-client-certificate',(event,hostAndPort,certificates,callback)=>{
      event.preventDefault(); // Never let Electron silently select the first identity.
      // Electron sends SSLCertRequestInfo.host_and_port, not a full URL. Use
      // the challenged TLS endpoint, never the tab URL (it may be a subrequest).
      request({kind:'certificate',origin:origin(`https://${hostAndPort}`),certificates:certificates.map(cert=>({
        subject:cert.subjectName,issuer:cert.issuerName,serial:cert.serialNumber,
        validStart:cert.validStart,validExpiry:cert.validExpiry,
      }))},callback,certificates);
    });
    // Chromium's callback owns the challenge; unrelated subframe churn must
    // not dismiss it. Never carry credentials across a top-level navigation.
    lifetime.on(contents,'did-start-navigation',(_event,_url,inPlace,main)=>{if(!inPlace && main) cancel();});
    lifetime.on(contents,'render-process-gone',cancel);
    lifetime.add(()=>{cancel();listeners.clear();this.states.delete(contents);});
    return gate;
  }
}
module.exports={BrowserNetworkAuth};
