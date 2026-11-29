const {pageTargets}=require('./page-targets.cjs');
const {evaluateJSON,clickTargetScript,clickValidateScript,inputModifiers}=require('./page-operations.cjs');
const {checkCancellation,operationDelay,releaseInput}=require('./browser-operation.cjs');

function validateDrag(input) {
  for(const name of ['source','target']) {
    const point=input[name];
    if(!point || typeof point!=='object' || Array.isArray(point)) throw new Error('invalid drag '+name);
    if(point.selector!==undefined) {
      if(typeof point.selector!=='string' || !point.selector || point.x!==undefined || point.y!==undefined || point.observationID!==undefined) throw new Error('invalid drag '+name+' selector');
    } else if(!Number.isFinite(point.x) || !Number.isFinite(point.y) || typeof point.observationID!=='string' || !point.observationID) throw new Error('drag coordinates require x/y and observationID');
  }
  const durationMs=input.durationMs ?? 400;
  if(!Number.isInteger(durationMs) || durationMs<100 || durationMs>2000) throw new Error('invalid drag durationMs: expected 100..2000');
  return {durationMs,modifiers:inputModifiers(input.modifiers)};
}

function validateDropScript(target,source) {
  return `(() => {
    const page=(${pageTargets.toString()})();
    const target=${JSON.stringify(target)},el=page.resolve(target.ref);
    if(!el || !page.visible(el) || page.disabled(el)) throw new Error('drag target expired or not interactable');
    const hit=page.hit(target.x,target.y),source=page.resolve(${JSON.stringify(source.ref)});
    if(!page.contains(el,hit) && !(source && page.contains(source,hit))) throw new Error('drag target moved or became obscured');
    const rect=page.bounds(el);
    if(target.x<rect.x || target.x>rect.x+rect.width || target.y<rect.y || target.y>rect.y+rect.height) throw new Error('drag target moved before drop');
    return JSON.stringify({ok:true});
  })()`;
}

// Mouse events serve sliders/canvas/pointer capture. Chromium's intercepted
// drag data serves native HTML5 DnD; never invent a DOM DragEvent or file path.
async function performDrag(page,input,options=validateDrag(input)) {
  const source=await evaluateJSON(page,clickTargetScript({...input.source,requireObservation:true},'drag'));
  const target=await evaluateJSON(page,clickTargetScript({...input.target,requireObservation:true},'hover'));
  await page.sendCDP('Input.dispatchMouseEvent',{type:'mouseMoved',x:source.x,y:source.y,button:'none',buttons:0});
  await operationDelay(25);
  await evaluateJSON(page,clickValidateScript());
  await evaluateJSON(page,validateDropScript(target,source));
  const contents=page.webContents,debug=contents.debugger;
  const cleanupCommand=async(method,params)=>{
    let timer;
    try {await Promise.race([debug.sendCommand(method,params),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('drag cleanup timed out')),8000);})]);}
    finally {clearTimeout(timer);}
  };
  let data,pressed=false,intercepting=false,dropped=false,entered=false;
  let point={x:source.x,y:source.y};
  const receive=(_event,method,params)=>{if(method==='Input.dragIntercepted') data=params.data;};
  debug.on('message',receive);
  try {
    await page.sendCDP('Input.setInterceptDrags',{enabled:true},{onDispatch:()=>{intercepting=true;}});
    await page.sendCDP('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',buttons:1,clickCount:1,modifiers:options.modifiers},{onDispatch:()=>{pressed=true;}});
    for(let step=1;step<=12;step++) {
      await operationDelay(options.durationMs/12);
      point={x:source.x+(target.x-source.x)*step/12,y:source.y+(target.y-source.y)*step/12};
      if(data) {
        if(!entered) {await page.sendCDP('Input.dispatchDragEvent',{...point,type:'dragEnter',data,modifiers:options.modifiers});entered=true;}
        await page.sendCDP('Input.dispatchDragEvent',{...point,type:'dragOver',data,modifiers:options.modifiers});
      } else await page.sendCDP('Input.dispatchMouseEvent',{...point,type:'mouseMoved',button:'left',buttons:1,modifiers:options.modifiers});
    }
    await evaluateJSON(page,validateDropScript(target,source));
    if(data) {
      if(!entered) await page.sendCDP('Input.dispatchDragEvent',{...point,type:'dragEnter',data,modifiers:options.modifiers});
      await page.sendCDP('Input.dispatchDragEvent',{...point,type:'dragOver',data,modifiers:options.modifiers});
      await page.sendCDP('Input.dispatchDragEvent',{...point,type:'drop',data,modifiers:options.modifiers});
    }
    dropped=true;
  } catch(error) {
    checkCancellation();
    if(pressed && !['browser_dialog_open','browser_authentication_required','browser_permission_required'].includes(error.code))
      throw Object.assign(new Error('drag outcome unknown; observe before retrying: '+error.message),{code:'browser_action_outcome_unknown'});
    throw error;
  } finally {
    debug.off('message',receive);
    // Each cleanup runs even if a preceding command fails. No reconnect or new
    // gesture is permitted when the page has disappeared.
    if(!contents.isDestroyed() && debug.isAttached()) {
      try {
        if(pressed && !dropped) {
          // Intercepted HTML5 drags need DragSourceEndedAt, which cancelDragging
          // only sends for its own synthetic drag controller.
          if(data) await releaseInput(()=>page.sendCDP('Input.dispatchDragEvent',{...point,type:'dragCancel',data,modifiers:options.modifiers}));
          else await cleanupCommand('Input.cancelDragging');
        }
      } finally {
        try {
          if(pressed) await releaseInput(()=>page.sendCDP('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',buttons:0,clickCount:1,modifiers:options.modifiers}));
        } finally {
          if(intercepting && !contents.isDestroyed() && debug.isAttached()) await cleanupCommand('Input.setInterceptDrags',{enabled:false});
        }
      }
    }
  }
  checkCancellation();
  return {source:{x:source.x,y:source.y},target:{x:target.x,y:target.y},mode:data?'html5':'pointer',delivered:true,effect:'unverified'};
}
module.exports={validateDrag,performDrag};
