const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {operateWidgetGuest} = require('../widget-page-operations.cjs');
const {JSDOM} = require('../../web/node_modules/jsdom');
const sender={}, session={};
function guest() {
  const page=new EventEmitter();
  Object.assign(page,{isDestroyed:()=>false,hostWebContents:sender,session});
  page.commands=[];
  page.debugger={isAttached:()=>true,sendCommand:async(method,params)=>{page.commands.push(method);return {result:{value:JSON.stringify({x:1,y:1})}};}};
  return page;
}
test('native operations reject foreign hosts, sessions and raw CDP requests', async()=>{
  const page=guest();
  await assert.rejects(operateWidgetGuest({},page,session,{action:'click'}),/Invalid/);
  await assert.rejects(operateWidgetGuest(sender,page,{}, {action:'click'}),/Invalid/);
  await assert.rejects(operateWidgetGuest(sender,page,session,{action:'Runtime.evaluate',expression:'anything'}),/Unknown/);
  assert.equal(page.commands.length,0);
});
test('reload during targeting prevents input from being sent to the new page', async()=>{
  const page=guest();
  page.debugger.sendCommand=async(method)=>{
    page.commands.push(method);
    page.emit('did-start-loading');
    return {result:{value:'{"x":10,"y":20}'}};
  };
  await assert.rejects(operateWidgetGuest(sender,page,session,{action:'click',selector:'button'}),/expired/);
  assert.deepEqual(page.commands,['Runtime.evaluate']);
});

test('concurrent widget operations cannot overwrite each other during target preparation', async()=>{
  const page=guest();
  let calls=0, release;
  const gate=new Promise(resolve=>{release=resolve;});
  page.debugger.sendCommand=async()=>{
    if (++calls===1) await gate;
    return {result:{value:JSON.stringify({matchesExpected:true})}};
  };
  const first=operateWidgetGuest(sender,page,session,{action:'type',selector:'#first',text:'A'});
  const second=operateWidgetGuest(sender,page,session,{action:'type',selector:'#second',text:'B'});
  try {
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls,1);
  } finally {
    release();
    await Promise.all([first,second]);
  }
  assert.equal(calls,6);
});

test('selective DOM observation preserves usable unique controls without duplicate or empty metadata', async()=>{
  const dom=new JSDOM('<body><main id="main"><p>Page content</p><button aria-label="Save">Save</button><button disabled aria-label="Pending"></button><input name="title" value="Draft" aria-label="Title"><input name="password" type="password" value="secret"><section><button>Same</button></section><section><button>Same</button></section></main></body>',{runScripts:'outside-only'});
  const {window}=dom;
  // jsdom supplies no geometry, innerText or CSS.escape; the real Chromium
  // smoke covers escaped labels, viewport clicks and zoom.
  window.CSS={escape:value=>{assert.match(value,/^[a-zA-Z]+$/);return value;}};
  Object.defineProperty(window.HTMLElement.prototype,'innerText',{get(){return this.textContent;}});
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:1.123456,y:2.456789,width:35.390625,height:24.123456});
  const page=guest();
  page.debugger.sendCommand=async(_method,params)=>({result:{value:window.eval(params.expression)}});
  try {
    const observed=await operateWidgetGuest(sender,page,session,{action:'observe',include:['controls']});
    assert.equal(observed.text,undefined);
    assert.equal(observed.elements.length,6);
    const elements=[...window.document.querySelectorAll('button,input')];
    observed.elements.forEach((entry,i)=>{
      assert.equal(window.document.querySelectorAll(entry.selector).length,1);
      assert.equal(window.document.querySelector(entry.selector),elements[i]);
      assert.equal(Object.values(entry).includes(''),false);
      assert.deepEqual(entry.bounds,{x:1.12,y:2.46,width:35.39,height:24.12});
    });
    assert.equal(observed.elements[0].text,'Save');
    assert.equal(observed.elements[0].ariaLabel,undefined);
    assert.equal(observed.elements[0].disabled,undefined);
    assert.equal(observed.elements[1].text,'Pending');
    assert.equal(observed.elements[1].disabled,true);
    assert.equal(observed.elements[2].text,'Draft');
    assert.equal(observed.elements[2].ariaLabel,'Title');
    assert.equal(JSON.stringify(observed).includes('secret'),false);
    // Text-only observation must not enumerate controls at all.
    window.document.querySelectorAll=()=>{throw new Error('Unexpected control enumeration');};
    const text=await operateWidgetGuest(sender,page,session,{action:'observe',include:['text']});
    assert.match(text.text,/Page content/);
    assert.equal(text.elements,undefined);
    assert.equal(text.nextOffset,undefined);
  } finally {window.close();}
});

test('observed selectors resolve to the exact control across shadow roots and same-origin frames', async()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const fixtures=[
    {
      html:'<div id="root"></div>',
      mount:doc=>{doc.querySelector('#root').attachShadow({mode:'open'}).innerHTML='<button>First</button><button>Second</button>';},
      count:2,
    },
    {
      html:'<button id="shared">Main</button><div id="root"></div><iframe></iframe>',
      mount:doc=>{
        doc.querySelector('#root').attachShadow({mode:'open'}).innerHTML='<button id="shared">Shadow</button>';
        doc.querySelector('iframe').contentDocument.body.innerHTML='<button id="shared">Frame</button>';
      },
      count:3,
    },
    {
      html:'<div id="first"></div><div id="second"></div>',
      mount:doc=>{
        for(const host of doc.querySelectorAll('div')) host.attachShadow({mode:'open'}).innerHTML='<section id="shared"><button>Action</button></section>';
      },
      count:2,
      requiresRefs:true,
    },
  ];
  for(const fixture of fixtures) {
    const {window}=new JSDOM(`<body>${fixture.html}</body>`,{runScripts:'outside-only'});
    window.CSS={escape:value=>value};
    fixture.mount(window.document);
    for(const view of [window,...Array.from(window.document.querySelectorAll('iframe'),frame=>frame.contentWindow)]) {
      view.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:100,bottom:20,width:100,height:20});
      Object.defineProperties(view.HTMLElement.prototype,{offsetWidth:{get:()=>100},offsetHeight:{get:()=>20}});
    }
    const page=guest();
    page.debugger.sendCommand=async(_method,params)=>({result:{value:window.eval(params.expression)}});
    try {
      const observed=await operateWidgetGuest(sender,page,session,{action:'observe',include:['controls']});
      const targets=window.eval(`(${pageTargets.toString()})()`),buttons=targets.query('button');
      const entries=observed.elements.filter(entry=>entry.tag==='button');
      assert.equal(entries.length,fixture.count);
      entries.forEach((entry,index)=>{
        assert.equal(targets.resolve(entry.ref),buttons[index]);
        assert.equal(targets.resolve(entry.selector),buttons[index]);
        if(entry.selector.startsWith('pudding-ref:')) assert.equal(entry.selector,entry.ref);
        else assert.equal(targets.query(entry.selector).length,1);
        if(fixture.requiresRefs) assert.equal(entry.selector,entry.ref);
      });
      assert.equal(new Set(entries.map(entry=>entry.selector)).size,fixture.count);
    } finally {window.close();}
  }
});

test('observations prioritize viewport controls and paginate all offscreen targets without gaps', async()=>{
  const menus=Array.from({length:125},(_,i)=>`<button id="menu${i}">Menu ${i}</button>`).join('');
  const dom=new JSDOM(`<body>${menus}<button id="create">Create certificate</button><button id="partial">Partly visible</button><button id="hidden" style="display:none">Hidden</button></body>`,{runScripts:'outside-only'});
  const {window}=dom;
  window.CSS={escape:value=>value};
  let createOffscreen=false;
  window.HTMLElement.prototype.getBoundingClientRect=function(){
    const x=this.id==='create' && !createOffscreen ? 100 : this.id==='partial' ? -10 : -1500;
    return {x,y:20,left:x,top:20,right:x+100,bottom:50,width:100,height:30};
  };
  const page=guest();
  page.debugger.sendCommand=async(_method,params)=>({result:{value:window.eval(params.expression)}});
  const observe=offset=>operateWidgetGuest(sender,page,session,{action:'observe',include:['controls'],offset});
  try {
    const first=await observe(0);
    assert.equal(first.totalElements,127);
    assert.deepEqual(first.elements.slice(0,2).map(e=>e.selector),['#create','#partial']);
    assert.equal(first.elements.length,100);
    assert.equal(first.nextOffset,100);
    const last=await observe(first.nextOffset);
    assert.equal(last.nextOffset,null);
    assert.equal(last.totalElements,127);
    assert.equal(last.elements.length,27);
    const all=[...first.elements,...last.elements];
    assert.deepEqual(all.map(e=>e.index),Array.from({length:127},(_,i)=>i));
    assert.equal(new Set(all.map(e=>e.selector)).size,127);
    assert.equal(all.at(-1).selector,'#menu124');
    const pastEnd=await observe(200);
    assert.deepEqual(pastEnd.elements,[]);
    assert.equal(pastEnd.nextOffset,null);
    createOffscreen=true;
    const refreshed=await observe(0);
    assert.equal(refreshed.elements[0].selector,'#partial');
    assert.equal(refreshed.elements[1].selector,'#menu0');
  } finally {window.close();}
});

test('form observations expose live names and states without exposing password values', async()=>{
  const dom=new JSDOM(`<body>
    <label for="email">Work email</label><input id="email" placeholder="name@example.test">
    <label><input id="check" type="checkbox" checked>Accept terms</label>
    <input id="mixed" type="checkbox"><input id="radio" type="radio">
    <button id="expanded" aria-expanded="false">Options</button>
    <input id="readonly" readonly value="fixed"><textarea id="draft">draft</textarea>
    <span id="first">Account</span><span id="second">name</span>
    <input id="named" aria-labelledby="first second" aria-label="ignored">
    <input id="secret" type="password" value="never-expose-this">
    <div id="custom" role="checkbox" aria-checked="mixed" aria-readonly="true">Custom</div>
    <div id="shadow"></div>
  </body>`,{runScripts:'outside-only'});
  const {window}=dom, doc=window.document;
  window.CSS={escape:value=>value};
  Object.defineProperty(window.HTMLElement.prototype,'innerText',{get(){return this.textContent;}});
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:100,bottom:20,width:100,height:20});
  doc.querySelector('#mixed').indeterminate=true;
  doc.querySelector('#check').checked=false; // Attribute intentionally still says checked.
  doc.querySelector('#draft').value='x'.repeat(200);
  doc.querySelector('#shadow').attachShadow({mode:'open'}).innerHTML='<span id="first">Shadow name</span><input id="shadowinput" aria-labelledby="first">';
  const page=guest();
  page.debugger.sendCommand=async(_method,params)=>({result:{value:window.eval(params.expression)}});
  try {
    const observed=await operateWidgetGuest(sender,page,session,{action:'observe',include:['controls']});
    const element=id=>observed.elements.find(el=>el.selector===id);
    assert.equal(element('#email').accessibleName,doc.querySelector('label').textContent);
    assert.equal(element('#email').placeholder,doc.querySelector('#email').placeholder);
    assert.equal(element('#email').value,'');
    assert.equal(element('#email').readOnly,false);
    assert.equal(element('#check').checked,false);
    assert.equal(element('#check').accessibleName,doc.querySelector('#check').labels[0].textContent);
    assert.equal(element('#radio').checked,false);
    assert.equal(element('#mixed').indeterminate,true);
    assert.equal(element('#custom').indeterminate,true);
    assert.equal(element('#custom').checked,undefined);
    assert.equal(element('#custom').readOnly,true);
    assert.equal(element('#expanded').expanded,false);
    assert.equal(element('#readonly').readOnly,true);
    assert.equal(element('#named').accessibleName,[doc.querySelector('#first').textContent,doc.querySelector('#second').textContent].join(' '));
    assert.equal(element('#draft').value.length,160);
    assert.equal(element('#draft').valueTruncated,true);
    const shadow=observed.elements.find(el=>el.accessibleName===doc.querySelector('#shadow').shadowRoot.querySelector('span').textContent);
    assert.ok(shadow?.ref);
    assert.equal(element('#secret').value,undefined);
    assert.equal(JSON.stringify(observed).includes(doc.querySelector('#secret').value),false);
  } finally {window.close();}
});

test('form waits distinguish false, mixed and missing states and reject unreadable values',()=>{
  const {waitConditionScript,validateWait}=require('../browser-actions.cjs');
  const dom=new JSDOM('<body><input id="check" type="checkbox"><div id="mixed" role="checkbox" aria-checked="mixed"></div><div id="plain"></div><button id="expand" aria-expanded="false"></button><fieldset disabled><input id="disabled"></fieldset><input id="value"><input id="secret" type="password" value="secret"><input id="file" type="file"></body>',{runScripts:'outside-only'});
  const {window}=dom;
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:100,height:20});
  const wait=(condition,selector,extra={})=>JSON.parse(window.eval(waitConditionScript(validateWait({condition,selector,...extra})))).matched;
  try {
    assert.equal(wait('unchecked','#check'),true);
    assert.equal(wait('checked','#check'),false);
    window.document.querySelector('#check').checked=true;
    assert.equal(wait('checked','#check'),true);
    for(const selector of ['#mixed','#plain','#missing']) {
      assert.equal(wait('checked',selector),false);
      assert.equal(wait('unchecked',selector),false);
    }
    assert.equal(wait('collapsed','#expand'),true);
    assert.equal(wait('expanded','#expand'),false);
    assert.equal(wait('collapsed','#missing'),false);
    assert.equal(wait('disabled','#disabled'),true);
    assert.equal(wait('enabled','#disabled'),false);
    assert.equal(wait('disabled','#missing'),false);
    assert.equal(wait('enabled','#value'),true);
    assert.equal(wait('value','#value',{value:''}),true);
    assert.equal(wait('valueChanged','#value',{value:''}),false);
    window.document.querySelector('#value').value='updated';
    assert.equal(wait('valueChanged','#value',{value:''}),true);
    assert.equal(wait('value','#missing',{value:''}),false);
    for(const selector of ['#secret','#file','#plain']) assert.throws(()=>wait('valueChanged',selector,{value:''}),/readable form value/);
  } finally {window.close();}
});

test('target tracking stays bounded across SPA shadow replacements and preserves live refs',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {window}=new JSDOM('<body><button id="stable">Keep</button><main></main></body>',{runScripts:'outside-only'});
  const activeObservers=new Set(),NativeObserver=window.MutationObserver;
  window.MutationObserver=class extends NativeObserver {
    observe(...args) {super.observe(...args);activeObservers.add(this);}
    disconnect() {super.disconnect();activeObservers.delete(this);}
  };
  const targets=()=>window.eval(`(${pageTargets.toString()})()`);
  const stable=window.document.querySelector('#stable'),mount=window.document.querySelector('main');
  const stableRef=targets().ref(stable);
  try {
    for(let i=0;i<40;i++) {
      const host=window.document.createElement('div');
      host.attachShadow({mode:'open'}).innerHTML='<button>Temporary '+i+'</button>';
      mount.replaceChildren(host);
      const page=targets();
      page.query('button').forEach(page.ref);
      page.observationID();
      assert.equal(page.state.refs.size,2,'only live controls retain reference metadata');
      assert.equal(activeObservers.size,2,'only the main document and current shadow root remain observed');
      assert.equal(page.ref(stable),stableRef);
      assert.equal(page.resolve(stableRef),stable);
    }
    mount.replaceChildren();
    const page=targets();page.observationID();
    assert.equal(page.state.refs.size,1);
    assert.equal(activeObservers.size,1);
    assert.equal(page.resolve(stableRef),stable);
  } finally {window.close();}
});

for(const kind of ['shadow','frame']) test(`retired observation roots release ${kind} listeners and can be observed again`,()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {window}=new JSDOM('<body><main></main></body>',{runScripts:'outside-only'});
  const targets=()=>window.eval(`(${pageTargets.toString()})()`),mount=window.document.querySelector('main');
  const element=window.document.createElement(kind==='shadow'?'div':'iframe');
  mount.append(element);
  const root=kind==='shadow'?element.attachShadow({mode:'open'}):element.contentDocument;
  (root.body || root).innerHTML='<button>Action</button>';
  const view=root.defaultView;
  try {
    let page=targets();
    const oldRef=page.ref(root.querySelector('button'));
    page.observationID();
    element.remove();
    page=targets();
    const currentID=page.observationID();
    root.dispatchEvent(new window.Event('scroll'));
    view?.dispatchEvent(new window.Event('resize'));
    assert.equal(page.observationID(),currentID,'detached roots cannot expire current coordinates');
    assert.equal(page.state.refs.size,0,'a detached frame document is not an active target root');
    assert.throws(()=>page.resolve(oldRef),/reference expired/);
    mount.append(element);
    const currentRoot=kind==='shadow'?root:element.contentDocument;
    if(kind==='frame') currentRoot.body.innerHTML='<button>Replacement</button>';
    page=targets();
    const beforeScroll=page.observationID();
    currentRoot.dispatchEvent(new window.Event('scroll'));
    assert.notEqual(page.observationID(),beforeScroll,'a returning root receives fresh coordinate tracking');
    const target=currentRoot.querySelector('button'),nextRef=page.ref(target);
    assert.notEqual(nextRef,oldRef);
    assert.equal(page.resolve(nextRef),target);
  } finally {window.close();}
});

for(const kind of ['frame document','shadow root']) test(`coordinate observations expire when a ${kind} is replaced without a parent mutation`,()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {window}=new JSDOM('<body><button id="stable">Keep</button><main></main></body>',{runScripts:'outside-only'});
  const targets=()=>window.eval(`(${pageTargets.toString()})()`),mount=window.document.querySelector('main');
  const stable=window.document.querySelector('#stable');
  let replacement;
  try {
    let frame,oldRoot,oldRef;
    if(kind==='frame document') {
      frame=window.document.createElement('iframe');mount.append(frame);
      oldRoot=frame.contentDocument;oldRoot.body.innerHTML='<button>Old</button>';
      oldRef=targets().ref(oldRoot.querySelector('button'));
    }
    let page=targets();
    const stableRef=page.ref(stable),before=page.observationID();
    let currentRoot;
    if(frame) {
      // Frame navigation replaces its document without mutating the parent.
      // Leave a queued record in the retired root to exercise disconnect cleanup.
      oldRoot.body.append(oldRoot.createElement('div'));
      replacement=new JSDOM('<body><button>New</button></body>');
      currentRoot=replacement.window.document;
      Object.defineProperty(frame,'contentDocument',{value:currentRoot});
    } else {
      currentRoot=mount.attachShadow({mode:'open'});
      currentRoot.innerHTML='<button>New</button>';
    }
    page=targets();
    assert.throws(()=>page.validateObservation(before),/coordinate observation expired/);
    assert.equal(page.resolve(stableRef),stable);
    if(oldRef) assert.throws(()=>page.resolve(oldRef),/reference expired/);
    const current=page.observationID();
    currentRoot.dispatchEvent(new window.Event('scroll'));
    assert.notEqual(page.observationID(),current,'the new root invalidates coordinates on scroll');
  } finally {replacement?.window.close();window.close();}
});

test('reference waits allow their expected mutations but actions and recycled records remain strict',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {waitConditionScript}=require('../browser-actions.cjs');
  const {window}=new JSDOM('<body><div data-id="record-a"><div data-key="actions"><button id="status" data-key="status">Loading</button></div></div></body>',{runScripts:'outside-only'});
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:100,height:20});
  window.Range.prototype.getClientRects=()=>[{width:100,height:20}];
  const page=window.eval(`(${pageTargets.toString()})()`), el=window.document.querySelector('button');
  const wait=(condition,selector,extra={})=>JSON.parse(window.eval(waitConditionScript({condition,selector,...extra}))).matched;
  try {
    const ref=page.ref(el);
    assert.equal(wait('text',ref,{text:'Done'}),false);
    el.textContent='Done';
    assert.equal(wait('text',ref,{text:'Done'}),true);
    assert.equal(wait('textAbsent',ref,{text:'Loading'}),true);
    assert.throws(()=>page.resolve(ref),/reference expired/,'clicking a changed identity still requires observation');
    const recordRef=page.ref(el);
    window.document.querySelector('[data-id]').dataset.id='record-b';
    assert.throws(()=>wait('text',recordRef,{text:'Done'}),/reference expired/);
    assert.throws(()=>page.resolve(recordRef),/reference expired/);
    const host=window.document.querySelector('[data-id]');
    host.attachShadow({mode:'open'}).append(el);
    const shadowRef=page.ref(el);
    assert.equal(wait('text',shadowRef,{text:'Done'}),true);
    host.dataset.id='record-c';
    assert.throws(()=>wait('text',shadowRef,{text:'Done'}),/reference expired/);
    assert.throws(()=>page.resolve(shadowRef),/reference expired/);
    const removed=page.ref(el); el.remove();
    assert.equal(wait('hidden',removed),true);
    assert.equal(wait('textAbsent',removed,{text:'Done'}),true);
    for(const condition of ['visible','enabled','disabled','checked','unchecked']) assert.equal(wait(condition,removed),false);
    assert.throws(()=>wait('hidden','pudding-ref:unknown:1'),/reference expired/);
    assert.throws(()=>page.resolve(removed),/reference expired/);
  } finally {window.close();}
});

test('shadow host hit testing terminates and slotted controls inherit their rendered business scope',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {window}=new JSDOM('<body><div id="host"><button slot="action" data-key="delete">Delete</button></div></body>',{runScripts:'outside-only'});
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:100,height:20});
  const host=window.document.querySelector('#host'),el=host.querySelector('button'),shadow=host.attachShadow({mode:'open'});
  shadow.innerHTML='<div data-id="record-a" aria-disabled="true"><slot name="action"></slot></div>';
  const scope=shadow.firstElementChild,page=window.eval(`(${pageTargets.toString()})()`);
  try {
    assert.equal(page.disabled(el),true);
    assert.equal(page.contains(scope,el),true);
    scope.removeAttribute('aria-disabled');
    assert.equal(page.disabled(el),false);
    const ref=page.ref(el);
    scope.dataset.id='record-b';
    assert.throws(()=>page.resolveForWait(ref),/reference expired/);
    assert.throws(()=>page.resolve(ref),/reference expired/);
    scope.style.display='none';
    assert.equal(page.visible(el),false);
    window.document.elementFromPoint=()=>host;
    shadow.elementFromPoint=()=>host; // Chromium returns the host over its empty padding.
    assert.equal(page.hit(50,10),host);
    shadow.elementFromPoint=()=>el;
    assert.equal(page.hit(50,10),el);
  } finally {window.close();}
});

test('form input never continues into a record or editable state changed by page event handlers',async()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {typePrepareScript,typeTargetInputScript,selectScript}=require('../page-operations.cjs');
  const {pressKey}=require('../browser-actions.cjs');
  for(const [kind,event,mutation] of [
    ['type','focus','record'],['select','focus','record'],['key','focus','record'],
    ['type','beforeinput','record'],['type','beforeinput','readonly'],['select','focus','disabled'],
    ['select','focus','option-disabled'],['select','focus','option-value'],
  ]) {
    const {window}=new JSDOM('<body><div data-id="record-a"><input id="input" value="original"><select id="select"><option value="a">A</option><option value="b">B</option></select></div></body>',{runScripts:'outside-only'});
    window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:100,bottom:20,width:100,height:20});
    window.HTMLElement.prototype.scrollIntoView=()=>{};
    const el=window.document.querySelector(kind==='select'?'select':'input'),original=el.value,events=[];
    const page=window.eval(`(${pageTargets.toString()})()`),selector=page.ref(el);
    el.addEventListener(event,()=>{
      if(mutation==='record') el.parentElement.dataset.id='record-b';
      else if(mutation==='readonly') el.readOnly=true;
      else if(mutation==='option-disabled') el.options[1].disabled=true;
      else if(mutation==='option-value') el.options[1].value='c';
      else el.disabled=true;
    });
    for(const name of ['input','change']) el.addEventListener(name,()=>events.push(name));
    try {
      await assert.rejects(async()=>{
        if(kind==='select') return window.eval(selectScript({selector,value:'b'}));
        if(kind==='key') return pressKey({sendCDP:async(method,params)=>{
          if(method==='Runtime.evaluate') return {result:{value:window.eval(params.expression)}};
          events.push(params.type);return {};
        }},{selector,key:'Enter'});
        const input={selector,text:'changed',clear:true};
        window.eval(typePrepareScript(input));return window.eval(typeTargetInputScript(input));
      },/expired|not editable|not interactable|select options changed/,`${kind}/${event}/${mutation}`);
      assert.equal(el.value,original,`${kind}/${event}/${mutation} must not change the value`);
      assert.deepEqual(events,[],`${kind}/${event}/${mutation} must not dispatch input`);
    } finally {window.close();}
  }
});

test('form commits stop if input or change handlers recycle or remove their target',async()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {typePrepareScript,typeTargetInputScript,typeCommitScript,selectScript}=require('../page-operations.cjs');
  for(const kind of ['type','select']) for(const event of ['input','change']) for(const mutation of ['record','remove']) {
    const {window}=new JSDOM('<body><div data-id="record-a"><input value="original"><select><option value="a">A</option><option value="b">B</option></select></div></body>',{runScripts:'outside-only'});
    window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:100,bottom:20,width:100,height:20});
    window.HTMLElement.prototype.scrollIntoView=()=>{};
    const el=window.document.querySelector(kind==='select'?'select':'input'),events=[];
    const page=window.eval(`(${pageTargets.toString()})()`),selector=page.ref(el);
    for(const name of ['input','change','blur']) el.addEventListener(name,()=>{
      events.push([name,el.parentElement?.dataset.id]);
      if(name===event) {
        if(mutation==='record') el.parentElement.dataset.id='record-b';
        else el.remove();
      }
    });
    try {
      await assert.rejects(async()=>{
        if(kind==='select') return window.eval(selectScript({selector,value:'b'}));
        const input={selector,text:'changed',clear:true};
        const expectation=JSON.parse(window.eval(typePrepareScript(input)));
        window.eval(typeTargetInputScript(input));
        window.eval(typeCommitScript(input,expectation));
      },/reference expired|removed during/,`${kind}/${event}/${mutation}`);
      assert.equal(el.value,kind==='type'?'changed':'b','the first input was delivered and must not be replayed');
      assert.deepEqual(events,event==='input'?[['input','record-a']]:[['input','record-a'],['change','record-a']],`${kind}/${event} must not deliver further events to the new record`);
    } finally {window.close();}
  }
});

test('observation serializes SVGAnimatedString href as a string rather than an object', async()=>{
  const dom=new JSDOM('<body><a id="html-link" href="https://example.com/html">HTML</a><svg><a id="svg-link" aria-label="SVG Link"></a><a id="svg-empty" aria-label="SVG Empty"></a></svg></body>',{runScripts:'outside-only'});
  const {window}=dom, doc=window.document;
  window.CSS={escape:value=>value};
  window.Element.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:100,bottom:20,width:100,height:20});
  Object.defineProperty(doc.querySelector('#svg-link'),'href',{value:{baseVal:'https://example.com/svg',animVal:'https://example.com/svg'}});
  Object.defineProperty(doc.querySelector('#svg-empty'),'href',{value:{baseVal:'',animVal:''}});
  const page=guest();
  page.debugger.sendCommand=async(_method,params)=>({result:{value:window.eval(params.expression)}});
  try {
    const observed=await operateWidgetGuest(sender,page,session,{action:'observe',include:['controls']});
    const bySelector=sel=>observed.elements.find(el=>el.selector===sel);
    assert.equal(bySelector('#html-link')?.href,'https://example.com/html');
    assert.equal(bySelector('#svg-link')?.href,'https://example.com/svg');
    assert.equal(typeof bySelector('#svg-link')?.href,'string');
    assert.equal(bySelector('#svg-empty')?.href,undefined);
  } finally {window.close();}
});

test('observeScript filters inherited cursor:pointer layout noise while preserving interactive controls',()=>{
  const {observeScript}=require('../page-operations.cjs');
  const dom=new JSDOM(`<body><main>
    <a id="nav-link" href="/home" style="cursor:pointer">
      <div id="link-div">
        <svg id="link-svg"><g id="link-g"><path id="link-path"></path></g></svg>
      </div>
    </a>
    <button id="skip-btn" type="button" style="cursor:default">
      <div id="btn-div" style="cursor:pointer">Skip</div>
    </button>
    <div id="pointer-card" style="cursor:pointer">
      <div id="card-layout"><span id="card-text">Tweet body</span></div>
      <a id="card-link" href="/tweet/1">Open tweet</a>
      <div id="card-action" role="button" tabindex="0">Like</div>
    </div>
    <svg id="standalone-svg" style="cursor:pointer"><g id="standalone-g"><path id="standalone-path"></path></g></svg>
    <div id="contents-wrap" data-zero="1" style="display:contents;cursor:pointer">
      <div id="contents-child">Inside display contents</div>
    </div>
    <div id="reset-outer" style="cursor:pointer">
      <div id="reset-middle" style="cursor:default">
        <div id="reset-inner" style="cursor:pointer">Clickable after reset</div>
      </div>
    </div>
  </main></body>`,{runScripts:'outside-only'});
  const {window}=dom;
  window.CSS={escape:value=>value};
  Object.defineProperty(window.HTMLElement.prototype,'innerText',{get(){return this.textContent;}});
  window.Element.prototype.getBoundingClientRect=function(){
    return this.dataset?.zero==='1'
      ? {x:0,y:0,left:0,top:0,right:0,bottom:0,width:0,height:0}
      : {x:0,y:0,left:0,top:0,right:100,bottom:20,width:100,height:20};
  };
  const nativeComputedStyle=window.getComputedStyle.bind(window);
  window.getComputedStyle=el=>{
    const style=nativeComputedStyle(el);
    let cursor=style.cursor;
    for(let cur=el.parentNode;!cursor && cur?.nodeType===1;cur=cur.parentNode) cursor=nativeComputedStyle(cur).cursor;
    return new Proxy(style,{get(target,prop){
      if(prop==='cursor') return cursor||'auto';
      const value=Reflect.get(target,prop,target);
      return typeof value==='function'?value.bind(target):value;
    }});
  };
  try {
    assert.equal(window.getComputedStyle(window.document.querySelector('#link-path')).cursor,'pointer');
    assert.equal(window.getComputedStyle(window.document.querySelector('#contents-child')).cursor,'pointer');
    assert.equal(window.getComputedStyle(window.document.querySelector('#reset-middle')).cursor,'default');
    const observed=JSON.parse(window.eval(observeScript(6000,100,0,{structure:true})));
    const selectors=new Set(observed.elements.map(el=>el.selector));
    for (const kept of ['#nav-link','#skip-btn','#pointer-card','#card-link','#card-action','#standalone-svg','#contents-child','#reset-outer','#reset-inner']) {
      assert.equal(selectors.has(kept),true,`expected ${kept} to be observed`);
    }
    for (const skipped of ['#link-div','#link-svg','#link-g','#link-path','#btn-div','#card-layout','#card-text','#standalone-g','#standalone-path','#contents-wrap','#reset-middle']) {
      assert.equal(selectors.has(skipped),false,`expected inherited/non-interactive ${skipped} to be filtered`);
    }
  } finally {window.close();}
});

test('typing validation and commit tolerate dynamic surrounding reflow on the same control',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {typePrepareScript,typeTargetInputScript,typeCommitScript,typeResultScript}=require('../page-operations.cjs');
  const {window}=new JSDOM('<body><div data-id="composer"><div id="row" role="listitem"><div id="editor" contenteditable="true" tabindex="0" aria-label="Post text"></div></div></div></body>',{runScripts:'outside-only'});
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:200,bottom:40,width:200,height:40});
  window.HTMLElement.prototype.scrollIntoView=()=>{};
  const editor=window.document.querySelector('#editor'), row=window.document.querySelector('#row');
  Object.defineProperty(editor,'isContentEditable',{value:true});
  const page=window.eval(`(${pageTargets.toString()})()`);
  const ref=page.ref(editor), input={selector:ref,text:'https://example.com',clear:false};
  try {
    const expectation=JSON.parse(window.eval(typePrepareScript(input)));
    window.eval(typeTargetInputScript(input));
    // Simulate async framework reflow (link preview card rendered inside the row + updated aria-label) after typing.
    editor.setAttribute('aria-label','Post text with preview');
    const preview=window.document.createElement('div');
    preview.textContent='Example Domain preview card';
    row.append(preview);
    assert.equal(JSON.parse(window.eval(typeCommitScript(input,expectation))).committed,true);
    assert.equal(JSON.parse(window.eval(typeResultScript(input,'target',expectation))).matchesExpected,true);
    assert.equal(editor.textContent,'https://example.com');
  } finally {window.close();}
});

test('browser waits accept multi-match CSS selectors for existence and text while keeping state waits unique',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {waitConditionScript,validateWait}=require('../browser-actions.cjs');
  const {window}=new JSDOM(`<body>
    <div data-id="feed">
      <article class="tweet">First post</article>
      <article class="tweet">Target tweet</article>
      <input type="checkbox" class="flag">
      <input type="checkbox" class="flag">
    </div>
  </body>`,{runScripts:'outside-only'});
  window.HTMLElement.prototype.getBoundingClientRect=function(){
    return this.style.display==='none'
      ? {x:0,y:0,left:0,top:0,right:0,bottom:0,width:0,height:0}
      : {x:0,y:0,left:0,top:0,right:100,bottom:20,width:100,height:20};
  };
  window.Range.prototype.getClientRects=()=>[{width:100,height:20}];
  const articles=window.document.querySelectorAll('article.tweet');
  const wait=(condition,selector,extra={})=>JSON.parse(window.eval(waitConditionScript(validateWait({condition,selector,...extra})))).matched;
  try {
    assert.equal(wait('visible','article.tweet'),true);
    assert.equal(wait('hidden','article.tweet'),false);
    assert.equal(wait('text','article.tweet',{text:'Target tweet'}),true);
    assert.equal(wait('textAbsent','article.tweet',{text:'Target tweet'}),false);
    assert.equal(wait('textAbsent','article.tweet',{text:'Missing text'}),true);

    articles[0].style.display='none';
    assert.equal(wait('visible','article.tweet'),true);
    assert.equal(wait('hidden','article.tweet'),false);
    assert.equal(wait('text','article.tweet',{text:'First post'}),false);
    assert.equal(wait('text','article.tweet',{text:'Target tweet'}),true);

    articles[1].style.display='none';
    assert.equal(wait('visible','article.tweet'),false);
    assert.equal(wait('hidden','article.tweet'),true);
    assert.equal(wait('visible','article.missing'),false);
    assert.equal(wait('hidden','article.missing'),true);

    for (const [condition,extra] of [['checked',{}],['unchecked',{}],['enabled',{}],['disabled',{}],['expanded',{}],['collapsed',{}],['value',{value:''}],['valueChanged',{value:''}]]) {
      assert.throws(()=>wait(condition,'input.flag',extra),/ambiguous/,`${condition} must reject ambiguous selectors`);
    }

    const page=window.eval(`(${pageTargets.toString()})()`);
    const articleRef=page.ref(articles[1]);
    articles[1].style.display='block';
    assert.equal(wait('visible',articleRef),true);
    window.document.querySelector('[data-id]').dataset.id='other-feed';
    assert.throws(()=>wait('visible',articleRef),/reference expired/);
    assert.throws(()=>wait('text',articleRef,{text:'Target'}),/reference expired/);
  } finally {window.close();}
});

test('contenteditable prepare preserves nested editor blocks and validates multiline innerText',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {typePrepareScript,typeResultScript}=require('../page-operations.cjs');
  const {window}=new JSDOM('<body><div id="composer" contenteditable="true" tabindex="0"><div data-contents="true"><div data-block="true"><span data-offset-key="a"><span data-text="true">hello</span></span></div></div></div></body>',{runScripts:'outside-only'});
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:200,bottom:40,width:200,height:40});
  window.HTMLElement.prototype.scrollIntoView=()=>{};
  const editor=window.document.querySelector('#composer');
  const textLeaf=editor.querySelector('[data-text="true"]').firstChild;
  Object.defineProperty(editor,'isContentEditable',{value:true});
  const page=window.eval(`(${pageTargets.toString()})()`);
  const ref=page.ref(editor);
  try {
    const appendExpectation=JSON.parse(window.eval(typePrepareScript({selector:ref,text:'\nworld',clear:false})));
    assert.equal(appendExpectation.isContentEditable,true);
    assert.equal(appendExpectation.hasExistingText,true);
    const sel=window.getSelection();
    assert.equal(sel.isCollapsed,true);
    assert.equal(sel.anchorNode,textLeaf);
    assert.equal(sel.anchorOffset,5);

    // Simulate ProseMirror/Lexical paragraph innerText with double newline between blocks.
    Object.defineProperty(editor,'innerText',{value:'hello\n\nworld\n',configurable:true});
    const result=JSON.parse(window.eval(typeResultScript({selector:ref,text:'\nworld',clear:false},'target',appendExpectation)));
    assert.equal(result.matchesExpected,true);
  } finally {window.close();}
});

test('contenteditable prepare places caret inside empty Draft.js leaf span rather than outer root',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {typePrepareScript}=require('../page-operations.cjs');
  const {window}=new JSDOM('<body><div id="composer" contenteditable="true" tabindex="0"><div data-contents="true"><div data-block="true"><span data-offset-key="empty-0-0"><br data-text="true"></span></div></div></div></body>',{runScripts:'outside-only'});
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:200,bottom:40,width:200,height:40});
  window.HTMLElement.prototype.scrollIntoView=()=>{};
  const editor=window.document.querySelector('#composer');
  const leafSpan=editor.querySelector('[data-offset-key="empty-0-0"]');
  Object.defineProperty(editor,'isContentEditable',{value:true});
  const page=window.eval(`(${pageTargets.toString()})()`);
  const ref=page.ref(editor);
  try {
    const expectation=JSON.parse(window.eval(typePrepareScript({selector:ref,text:'hello',clear:false})));
    assert.equal(expectation.isContentEditable,true);
    assert.equal(expectation.hasExistingText,false);
    const sel=window.getSelection();
    assert.equal(sel.isCollapsed,true);
    assert.equal(sel.anchorNode,leafSpan);
    assert.equal(sel.anchorOffset,0);
  } finally {window.close();}
});
