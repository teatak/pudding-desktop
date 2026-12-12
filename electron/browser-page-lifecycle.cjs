const {interruptOnDialog, checkCancellation}=require('./browser-operation.cjs');

const messages={
  browser_renderer_crashed:'browser renderer stopped; reload the page and observe again; do not replay the previous action',
  browser_renderer_unresponsive:'browser renderer is unresponsive; wait for recovery or reload; do not replay the previous action',
  browser_debugger_detached:'browser debugger disconnected; observe again before continuing; do not replay the previous action',
  browser_page_closed:'browser page closed',
};
const failure=code=>Object.assign(new Error(messages[code]),{code});

// Each queued operation retains its generation even after the page recovers.
class BrowserPageLifecycle {
  constructor(){this.generation=0;this.error=null;this.lastError=null;this.listeners=new Set();this.needsReset=false;}
  fail(code){
    const error=failure(code);
    this.generation++;this.error=error;this.lastError=error;this.needsReset=true;
    for(const listener of [...this.listeners]) listener(error);
    return error;
  }
  // Native teardown can reach the same page through both its contents and window.
  close(){if(this.error?.code!=='browser_page_closed') this.fail('browser_page_closed');}
  recover(){this.error=null;}
  guard(){if(this.error)throw this.error;}
  lease(){
    const generation=this.generation;
    return {
      guard:()=>{checkCancellation();if(generation!==this.generation)throw this.lastError;this.guard();},
      subscribe:listener=>{this.listeners.add(listener);return()=>this.listeners.delete(listener);},
    };
  }
  async run(callback){return interruptOnDialog(this.lease(),callback);}
}

// Keep existing observers, but invalidate all refs, coordinates and input hints.
const resetTargetsScript=`(() => {
  const state=globalThis[Symbol.for('pudding.page.targets')];
  if(state){state.prefix=Math.random().toString(36).slice(2);state.refs.clear();state.nodes=new WeakMap();state.next=0;}
  for(const name of ['pudding.page.scrollTarget','pudding.browser.upload']) delete globalThis[Symbol.for(name)];
})()`;
module.exports={BrowserPageLifecycle,resetTargetsScript};
