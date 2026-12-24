const {pageTargets}=require('./page-targets.cjs');
const {evaluateJSON,clickValidateScript,inputModifiers}=require('./page-operations.cjs');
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

// Runs in the selected document. Resolve both endpoints before moving anything:
// an observation's viewport coordinates expire as soon as a scroll occurs.
async function prepareDrag(page,from,to) {
  const endpoint=input=>{
    const el=input.selector ? page.resolve(input.selector) : page.validateObservation(input.observationID,input.x,input.y);
    if(!el) throw new Error('target element not found');
    if(!page.visible(el) || page.disabled(el)) throw new Error('drag element is not interactable');
    const r=page.bounds(el);
    const offset=input.selector ? null : {x:input.x-r.x,y:input.y-r.y};
    return {el,ref:page.ref(el),offset};
  };
  const source=endpoint(from), target=endpoint(to);
  if(page.viewOf(source.el)!==page.viewOf(target.el)) throw new Error('drag across frames is not supported');
  const anchor=({el,offset})=>{
    const r=page.bounds(el);
    return {x:r.x+(offset?.x ?? r.width/2),y:r.y+(offset?.y ?? r.height/2)};
  };
  const point=item=>{
    if(!item.offset) return page.point(item.el,{probe:true});
    const p=anchor(item);
    return page.contains(item.el,page.hit(p.x,p.y)) ? p : null;
  };
  const scrolls=[];
  // Prefer a landing point a little inside the edge. Reduce the inset if
  // needed to keep the other endpoint in the same scrollport.
  const shift=(value,keep,start,size)=>{
    const end=start+size;
    if(value>=start && value<end) return 0;
    const inset=Math.min(64,size/5);
    const delta=value-(value<start ? start+inset : end-inset);
    if(keep==null || Math.abs(value-keep)>=size-2) return delta;
    return Math.max(keep-end+1,Math.min(keep-start-1,delta));
  };
  const reveal=(item,keep)=>{
    const {el}=item, doc=el.ownerDocument, p=anchor(item);
    // A fixed panel can scroll its own contents, but scrolling the document
    // behind it cannot reveal them.
    const view=page.viewOf(el);
    const parent=node=>view.getComputedStyle(node).position==='fixed' ? null : page.parent(node);
    for(let node=parent(el);node && node.ownerDocument===doc;node=parent(node)) {
      const style=view.getComputedStyle(node);
      const root=node===doc.scrollingElement;
      const horizontal=node.scrollWidth>node.clientWidth && (root || /^(auto|scroll)$/.test(style.overflowX));
      const vertical=node.scrollHeight>node.clientHeight && (root || /^(auto|scroll)$/.test(style.overflowY));
      if(!horizontal && !vertical) continue;
      const r=root ? page.bounds(node,{x:0,y:0,width:node.clientWidth,height:node.clientHeight}) : page.bounds(node);
      const sx=r.width/(root?node.clientWidth:node.offsetWidth),sy=r.height/(root?node.clientHeight:node.offsetHeight);
      const left=r.left+node.clientLeft*sx,top=r.top+node.clientTop*sy;
      const w=node.clientWidth*sx,h=node.clientHeight*sy;
      const start=keep && page.contains(node,source.el) ? point(source) : null;
      const dx=horizontal ? shift(p.x,start?.x,left,w) : 0;
      const dy=vertical ? shift(p.y,start?.y,top,h) : 0;
      if(!dx && !dy) continue;
      const x=node.scrollLeft,y=node.scrollTop;
      if(start && (start.x-dx<left || start.x-dx>=left+w || start.y-dy<top || start.y-dy>=top+h)) {
        // This container cannot show both points. Move it only after drag start.
        scrolls.push({node:new WeakRef(node),x,y,dx:dx/sx,dy:dy/sy});
        p.x-=dx;p.y-=dy;
      } else {
        node.scrollBy({left:dx/sx,top:dy/sy,behavior:'instant'});
        p.x-=(node.scrollLeft-x)*sx;p.y-=(node.scrollTop-y)*sy;
      }
    }
    return p;
  };
  if(!point(source)) {
    reveal(source,false);
    if(!point(source)) throw new Error('drag source is not hittable');
  }
  const projected=point(target) || reveal(target,true);
  await page.waitForStable(source.ref,target.ref);
  const start=point(source), end=scrolls.length ? projected : point(target);
  if(!start || !end) throw new Error('drag endpoint is not hittable');
  // Two distant rows can land at the same screen position. Cross Chromium's
  // drag threshold while the source is still under the pointer.
  let pickup;
  if(scrolls.length) {
    const {dx,dy}=scrolls[0];
    const nudge=(value,delta,limit)=>{
      const distance=Math.sign(delta)*12;
      return value+(value+distance>=limit || value+distance<0 ? -distance : distance);
    };
    pickup={x:nudge(start.x,dx,innerWidth),y:nudge(start.y,dy,innerHeight)};
  }
  page.state.click={ref:source.ref,rect:page.bounds(source.el),...start,scrolls};
  return JSON.stringify({
    source:{ref:source.ref,...start},target:{ref:target.ref,...end,offset:target.offset},pickup
  });
}

function scrollDragScript(source,target,progress) {
  return `(() => {
    const page=(${pageTargets.toString()})();
    const drag=page.state.click,el=page.resolve(${JSON.stringify(target.ref)});
    if(drag?.ref!==${JSON.stringify(source.ref)} || page.disabled(el)) throw new Error('drag target expired or not interactable');
    for(const step of drag.scrolls) {
      const box=step.node.deref();
      if(!box || !page.contains(box,el)) throw new Error('drag target moved before drop');
      box.scrollTo({left:step.x+step.dx*${progress},top:step.y+step.dy*${progress},behavior:'instant'});
    }
    return true;
  })()`;
}

function validateDropScript(target,source,phase) {
  return `(() => {
    const page=(${pageTargets.toString()})();
    const target=${JSON.stringify(target)},el=page.resolve(target.ref);
    if(!el || !page.visible(el) || page.disabled(el)) throw new Error('drag target expired or not interactable');
    if(${phase==='offscreen'}) return true;
    const rect=page.bounds(el);
    if(${phase==='remeasure'}) {
      const point=target.offset ? {x:rect.x+target.offset.x,y:rect.y+target.offset.y} : page.point(el,{probe:true});
      target.x=point?.x ?? rect.x+rect.width/2;
      target.y=point?.y ?? rect.y+rect.height/2;
    }
    const hit=page.hit(target.x,target.y),source=page.resolve(${JSON.stringify(source.ref)});
    if(!page.contains(el,hit) && !(source && page.contains(source,hit))) throw new Error('drag target moved or became obscured');
    if(target.x<rect.x || target.x>rect.x+rect.width || target.y<rect.y || target.y>rect.y+rect.height) throw new Error('drag target moved before drop');
    return JSON.stringify({x:target.x,y:target.y});
  })()`;
}

// Mouse events serve sliders/canvas/pointer capture. Chromium's intercepted
// drag data serves native HTML5 DnD; never invent a DOM DragEvent or file path.
async function performDrag(page,input,options=validateDrag(input)) {
  const {source,target,pickup}=await evaluateJSON(page,
    `(${prepareDrag.toString()})((${pageTargets.toString()})(),${JSON.stringify(input.source)},${JSON.stringify(input.target)})`);
  await page.sendCDP('Input.dispatchMouseEvent',{type:'mouseMoved',x:source.x,y:source.y,button:'none',buttons:0},{scrollFrame:false});
  await operationDelay(25);
  await evaluateJSON(page,clickValidateScript());
  await evaluateJSON(page,validateDropScript(target,source,pickup?'offscreen':'visible'));
  // A drop point can be visible in the child but clipped by its parent.
  if(page.frameID) await page.validateFramePoint(target);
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
      // Start the native gesture before scrolling. Leave the last three moves
      // to approach the measured destination after layout and scroll handlers.
      if(pickup && step>=3 && step<=9) await evaluateJSON(page,scrollDragScript(source,target,(step-2)/7));
      if(pickup && step===10) Object.assign(target,await evaluateJSON(page,validateDropScript(target,source,'remeasure')));
      point=pickup && step===1 ? pickup : {x:point.x+(target.x-point.x)/(13-step),y:point.y+(target.y-point.y)/(13-step)};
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
