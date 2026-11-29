class BrowserAuthReset {
  constructor({getSession,getTargets,closeTarget,cancelAuthentication}) {
    Object.assign(this,{getSession,getTargets,closeTarget,cancelAuthentication});this.resetting=false;
  }
  guard() {
    if(this.resetting) throw Object.assign(new Error('Browser authentication is being reset; wait until it finishes, then reopen the page'),{code:'browser_authentication_reset'});
  }
  async reset() {
    this.guard();this.resetting=true;
    try {
      const session=this.getSession(),targets=this.getTargets().filter(target=>!target.disposed);
      // Shared HTTP/proxy credentials cannot be cleared for a single origin.
      // The settings confirmation authorizes closing all managed pages, including
      // unsaved forms, so old documents cannot immediately restore the cache.
      for(const target of targets) this.cancelAuthentication(target.webContents);
      for(const target of targets) if(!target.disposed) this.closeTarget(target);
      await session.closeAllConnections();
      await session.clearAuthCache();
      return {closedPages:targets.length};
    } finally {this.resetting=false;}
  }
}

function registerBrowserAuthResetIPC(ipc,{authReset,authorize}) {
  ipc.handle('pudding:browser:auth-reset',event=>{authorize(event);return authReset.reset();});
}
module.exports={BrowserAuthReset,registerBrowserAuthResetIPC};
