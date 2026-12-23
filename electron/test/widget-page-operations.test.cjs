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

test('browser selectors for identical row actions stay with the observed row after inserts',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {observeScript}=require('../page-operations.cjs');
  const row=id=>'<div data-id="'+id+'"><button aria-label="Edit">Edit</button></div>';
  const {window}=new JSDOM('<body>'+row('one')+row('two')+row('three')+'</body>',{runScripts:'outside-only'});
  window.CSS={escape:value=>value};
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:1,y:1,left:1,top:1,right:101,bottom:21,width:100,height:20});
  const read=offset=>JSON.parse(window.eval(observeScript(0,2,offset,{structure:true,text:false})));
  try {
    const first=read(0),last=read(first.nextOffset);
    const entries=first.elements.concat(last.elements);
    assert.equal(entries.length,3);
    const buttons=Array.from(window.document.querySelectorAll('button'));
    window.document.body.insertAdjacentHTML('afterbegin',row('new'));
    const page=window.eval(`(${pageTargets.toString()})()`);
    entries.forEach((entry,index)=>assert.equal(page.resolve(entry.selector),buttons[index]));
    assert.equal(read(0).elements[1].ref,first.elements[0].ref);
  } finally {window.close();}
});

test('browser clicks can reacquire a replaced button only before pointer input in its original scope',async()=>{
  const {observeScript,clickTargetScript,clickValidateScript}=require('../page-operations.cjs');
  const {window}=new JSDOM('<body><section id="tools" data-id="one"></section><section id="other"></section></body>',{runScripts:'outside-only'});
  const {document}=window;
  const tools=document.getElementById('tools'),other=document.getElementById('other');
  window.CSS={escape:value=>value};
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:100,bottom:20,width:100,height:20});
  window.HTMLElement.prototype.scrollIntoView=()=>{};
  document.elementFromPoint=()=>tools.firstElementChild;
  const observe=()=>JSON.parse(window.eval(observeScript(0,10,0,{structure:true,text:false}))).elements[0];
  const prepare=(ref,method='pointer')=>window.eval(clickTargetScript({selector:ref,requireObservation:true},method));
  const button='<input type="button" value="Clear">';
  try {
    tools.innerHTML=other.innerHTML=button;
    const first=observe();
    tools.innerHTML=button;
    assert.deepEqual([...document.querySelectorAll(first.selector)],[tools.firstElementChild]);
    const current=JSON.parse(await prepare(first.ref));
    assert.notEqual(current.ref,first.ref);
    assert.doesNotThrow(()=>window.eval(clickValidateScript()));
    await assert.rejects(prepare(first.ref),/reference expired/);

    const beforeHover=observe();
    await prepare(beforeHover.ref);
    tools.innerHTML=button;
    assert.throws(()=>window.eval(clickValidateScript()),/reference expired/,'never retarget after moving the pointer');
    for(const replace of [
      ()=>{tools.innerHTML=button+button;},
      ()=>{tools.innerHTML='<input type="button" value="Publish">';},
      ()=>{tools.dataset.id='two';tools.innerHTML=button;},
    ]) {
      const {ref}=observe();
      replace();
      await assert.rejects(prepare(ref),/reference expired/);
      tools.innerHTML=button;
    }
    tools.removeAttribute('id');
    other.replaceChildren();
    const unscoped=observe();
    assert.equal(document.querySelector(unscoped.selector),tools.firstElementChild);
    tools.replaceChildren();
    other.innerHTML=button;
    await assert.rejects(prepare(unscoped.ref),/reference expired/,'a different container now owns the only match');
  } finally {window.close();}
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

test('viewport priority respects nested clips across a scaled frame and retains partially visible controls',()=>{
  const {observeScript}=require('../page-operations.cjs');
  const {window}=new JSDOM('<main style="overflow-x:hidden"><iframe id="frame" tabindex="0"></iframe></main>',{runScripts:'outside-only'});
  const frame=window.document.querySelector('iframe'),doc=frame.contentDocument;
  doc.body.innerHTML='<section style="overflow-y:auto"><button id="above">Above</button><button id="right">Right</button><button id="below">Below</button><button id="partial">Partial</button><button id="inside">Inside</button></section>';
  window.CSS=frame.contentWindow.CSS={escape:value=>value};
  const box=(el,x,y,width,height,scale=1)=>{
    el.getBoundingClientRect=()=>({x,y,left:x,top:y,right:x+width*scale,bottom:y+height*scale,width:width*scale,height:height*scale});
    Object.defineProperties(el,{offsetWidth:{value:width},offsetHeight:{value:height},clientWidth:{value:width},clientHeight:{value:height}});
  };
  box(window.document.querySelector('main'),0,0,200,300);
  box(frame,40,40,150,80,2);
  const scroller=doc.querySelector('section');
  scroller.id='scroller';
  box(scroller,0,20,150,80);
  Object.defineProperty(scroller,'scrollHeight',{value:300});
  box(doc.querySelector('#above'),0,10,30,10);
  box(doc.querySelector('#right'),80,20,30,10);
  box(doc.querySelector('#below'),0,80,30,10);
  box(doc.querySelector('#partial'),79,15,30,10);
  box(doc.querySelector('#inside'),40,25,30,10);
  const read=(offset,count)=>JSON.parse(window.eval(observeScript(0,count,offset,{text:false})));
  try {
    const first=read(0,3);
    assert.deepEqual(first.elements.map(el=>el.selector),['#frame','#partial','#inside']);
    const rest=read(first.nextOffset,3);
    assert.deepEqual(rest.elements.map(el=>el.selector),['#above','#right','#below']);
    assert.equal(rest.nextOffset,null);

    // An explicit frame observation starts at the frame's own viewport.
    const inner=frame.contentWindow;
    inner.innerWidth=150;
    inner.innerHeight=80;
    const local=JSON.parse(inner.eval(observeScript(0,3,0,{structure:true,text:false})));
    assert.deepEqual(local.elements.map(el=>el.selector),['#right','#partial','#inside']);
    assert.deepEqual(local.scrollContainers.map(el=>el.selector),['#scroller']);
  } finally {window.close();}
});

test('control names and action refs follow composed captions, assigned slots and associated labels',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {observeScript}=require('../page-operations.cjs');
  const {window}=new JSDOM(`<button id="save">Save <span>unused</span></button>
    <span id="label"></span><button id="external" aria-labelledby="label"></button>
    <label for="field"><span></span></label><input id="field">
    <div id="host"><span slot="title">Publish</span></div>`,{runScripts:'outside-only'});
  window.CSS={escape:value=>value};
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:100,bottom:20,width:100,height:20});
  window.Range.prototype.getClientRects=()=>[{width:10,height:10}];
  const shadow=(selector,markup)=>{
    const root=window.document.querySelector(selector).attachShadow({mode:'open'});
    root.innerHTML=markup;
    return root;
  };
  const caption=shadow('#save span','<b>draft</b><i style="display:none">hidden</i>');
  shadow('#label','<strong>Archive</strong>');
  shadow('label span','<b>Address</b>');
  shadow('#host','<button id="slotted"><slot name="title">unused</slot></button>');
  const page=window.eval(`(${pageTargets.toString()})()`);
  const observe=()=>JSON.parse(window.eval(observeScript(0,10,0,{text:false}))).elements;
  try {
    const first=observe();
    const byID=id=>first.find(el=>el.selector===id);
    assert.equal(byID('#save').accessibleName,'Save draft');
    assert.equal(byID('#save').text,'Save draft');
    assert.equal(byID('#slotted').accessibleName,'Publish');
    assert.equal(byID('#slotted').text,'Publish');
    assert.equal(byID('#external').accessibleName,'Archive');
    assert.equal(byID('#field').accessibleName,'Address');
    assert.equal(page.resolve('button:contains("Save draft")'),window.document.querySelector('#save'));
    caption.querySelector('b').textContent='changes';
    assert.throws(()=>page.resolve(byID('#save').ref),/reference expired/);
    assert.equal(observe().find(el=>el.selector==='#save').text,'Save changes');
    const slotted=page.resolve(byID('#slotted').ref);
    slotted.setAttribute('aria-label','Action');
    const action=page.ref(slotted);
    window.document.querySelector('[slot="title"]').textContent='Delete';
    assert.throws(()=>page.resolve(action),/reference expired/);
  } finally {window.close();}
});

test('long selects report live selections beyond the option preview in document order',()=>{
  const {observeScript}=require('../page-operations.cjs');
  const {window}=new JSDOM('<select id="cities" multiple></select>',{runScripts:'outside-only'});
  window.CSS={escape:value=>value};
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:100,bottom:20,width:100,height:20});
  const select=window.document.querySelector('select');
  for(let i=0;i<90;i++) select.add(new window.Option('City '+i,i===88?'c67':'c'+i,false,[4,67,88].includes(i)));
  select.options[67].disabled=true;
  const read=()=>JSON.parse(window.eval(observeScript(0,10,0,{text:false}))).elements[0];
  const browserRead=optionOffset=>JSON.parse(window.eval(observeScript(0,10,0,{structure:true,text:false,optionOffset}))).elements[0];
  try {
    const cities=read();
    assert.equal(cities.multiple,true);
    assert.equal(cities.optionCount,90);
    assert.deepEqual(cities.options.filter(o=>o.selected).map(o=>[o.label,o.value,o.disabled]),
      [['City 4','c4',false],['City 67','c67',true],['City 88','c67',false]]);
    assert.equal(cities.options.some(o=>o.label==='City 70'),false);
    const summary=browserRead();
    assert.deepEqual(summary.options,cities.options.filter(o=>o.selected));
    assert.equal(summary.nextOptionOffset,0);
    assert.ok(!summary.text?.includes('City 0'));
    const first=browserRead(0),last=browserRead(first.nextOptionOffset);
    assert.equal(first.nextOptionOffset,50);
    assert.equal(last.optionOffset,50);
    assert.equal(last.nextOptionOffset,undefined);
    assert.equal(first.ref,last.ref);
    assert.deepEqual([...first.options,...last.options].map(o=>[o.label,o.value,o.selected,o.disabled]),
      Array.from(select.options,o=>[o.label,o.value,o.selected,o.disabled]));
    assert.deepEqual(browserRead(90).options,[]);
    select.multiple=false;
    select.selectedIndex=77;
    const single=read();
    assert.equal(single.multiple,false);
    assert.deepEqual(single.options.filter(o=>o.selected).map(o=>o.label),['City 77']);
    select.selectedIndex=-1;
    assert.equal(read().options.length,50);
    assert.deepEqual(browserRead().options,[]);
    select.length=10;
    assert.equal(browserRead().options.length,10);
    assert.equal(browserRead().nextOptionOffset,undefined);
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
    <div id="edit" contenteditable=""><span id="child">Draft</span></div>
    <div id="plaintext" contenteditable="plaintext-only" aria-label="Notes"></div>
    <div id="static" contenteditable="false">Read only</div>
    <div id="switch" role="switch" tabindex="-1" aria-checked="false"></div>
    <div id="mixedmenu" role="menuitemcheckbox" aria-checked="mixed"></div>
    <div id="radiomenu" role="menuitemradio" aria-checked="true"></div>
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
    assert.equal(element('#edit').role,'textbox');
    assert.equal(element('#plaintext').accessibleName,'Notes');
    assert.equal(element('#child'),undefined);
    assert.equal(element('#static'),undefined);
    assert.equal(element('#switch').checked,false);
    assert.equal(element('#mixedmenu').indeterminate,true);
    assert.equal(element('#radiomenu').checked,true);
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

test('the first legend of a disabled fieldset exempts its controls only from that fieldset',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {window}=new JSDOM(`<fieldset disabled>
    <legend><span><input id="enabled"></span><button id="explicit" disabled></button>
      <span aria-disabled="true"><input id="aria"></span><span inert><input id="inert"></span>
    </legend>
    <legend><input id="later"></legend>
    <fieldset disabled><legend><input id="nested"></legend></fieldset>
    <button id="ordinary"></button></fieldset>`,{runScripts:'outside-only'});
  const page=window.eval(`(${pageTargets.toString()})()`);
  try {
    assert.equal(page.disabled(window.document.getElementById('enabled')),false);
    for (const id of ['explicit','aria','inert','later','nested','ordinary'])
      assert.equal(page.disabled(window.document.getElementById(id)),true,id);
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

test('click hit testing skips independent descendants even when they appear on hover',async()=>{
  const {clickTargetScript,clickValidateScript}=require('../page-operations.cjs');
  const {window}=new JSDOM('<div role="row" tabindex="0" id="card"><span id="title"></span><div id="child"><span id="icon"></span></div></div>',{runScripts:'outside-only'});
  const {document}=window;
  const card=document.querySelector('#card'),title=document.querySelector('#title');
  const child=document.querySelector('#child'),icon=document.querySelector('#icon');
  window.HTMLElement.prototype.scrollIntoView=()=>{};
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:100,height:60});
  let hit=title;
  document.elementFromPoint=()=>hit;
  try {
    await window.eval(clickTargetScript({selector:'#card'},'pointer'));
    hit=icon;
    assert.doesNotThrow(()=>window.eval(clickValidateScript()),'decoration belongs to the card');
    child.setAttribute('role','button');
    assert.throws(()=>window.eval(clickValidateScript()),/not hittable/);
    child.removeAttribute('role');
    child.onclick=event=>event.stopPropagation();
    assert.throws(()=>window.eval(clickValidateScript()),/not hittable/);
    child.onclick=null;
    child.setAttribute('role','gridcell');
    assert.doesNotThrow(()=>window.eval(clickValidateScript()),'plain grid text belongs to the row');
    child.style.cursor='pointer';
    assert.throws(()=>window.eval(clickValidateScript()),/not hittable/,'a separate pointer target owns the click');
    child.style.cursor='';
    const host=card.attachShadow({mode:'open'});
    host.innerHTML='<a href="#other"><slot></slot></a>';
    hit=card;
    host.elementFromPoint=()=>icon;
    await assert.rejects(window.eval(clickTargetScript({selector:'#card'},'pointer')),/not hittable/);
  } finally {window.close();}
});

test('coordinate validation tracks the clicked area across new observations without blocking unrelated animation',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {window}=new JSDOM('<button id="fixed">Fixed</button><button id="moving">Moving</button>',{runScripts:'outside-only'});
  const targets=()=>window.eval(`(${pageTargets.toString()})()`);
  const {fixed,moving}=window;
  let x=100;
  fixed.getBoundingClientRect=()=>({x:0,y:0,width:100,height:40});
  moving.getBoundingClientRect=()=>({x,y:0,width:100,height:40});
  window.document.elementFromPoint=left=>left>=x && left<x+100 ? moving : fixed;
  try {
    const original=targets().observationID();
    // Like an absolutely positioned ::after, the extended hit area belongs
    // to a stable button even though its own rectangle ends at x=100.
    assert.throws(()=>targets().validateObservation(original,220,20),/coordinate outside target bounds.*element ref/);
    x=200;
    assert.doesNotThrow(()=>targets().validateObservation(original,50,20));
    const updated=targets().observationID();
    assert.notEqual(updated,original,'fresh observation must not silently rebind old coordinates');
    assert.throws(()=>targets().validateObservation(original,150,20),/observation expired/);
    x=0;
    assert.throws(()=>targets().validateObservation(updated,50,20),/observation expired/,'another target entered the point');
    const covered=targets().observationID();
    x=200;
    assert.throws(()=>targets().validateObservation(covered,50,20),/observation expired/,'previous target moved away');
  } finally {window.close();}
});

test('submit references bind the actual owner, destination and submitter value without locking form edits',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {window}=new JSDOM(`
    <form id="one" action="/save"><input id="note"></form><form id="two"></form>
    <button form="one" name="operation" value="save"><span tabindex="0">Confirm</span></button>
    <input type="submit" form="one" value="Confirm">`,{runScripts:'outside-only',url:'https://example.test/'});
  const page=window.eval(`(${pageTargets.toString()})()`);
  const {document}=window;
  try {
    const button=document.querySelector('button'),submit=document.querySelector('[type=submit]');
    const original=page.ref(button);
    document.querySelector('#note').value='Edited';
    assert.equal(page.resolve(original),button);
    for(const [el,change] of [
      [button.firstElementChild,()=>{button.setAttribute('formmethod','post');}],
      [button,()=>{button.value='publish';}],
      [button,()=>{button.form.action='/publish';}],
      [submit,()=>{submit.form.method='post';}],
      [button,()=>{button.setAttribute('formaction','/submit');}],
      [button,()=>{button.setAttribute('form','two');}],
      [button,()=>{button.form.replaceWith(button.form.cloneNode());}],
      [submit,()=>{submit.setAttribute('formtarget','_blank');}],
      [submit,()=>{submit.setAttribute('formaction','/other');}],
    ]) {
      const ref=page.ref(el);
      change();
      assert.throws(()=>page.resolve(ref),/reference expired/);
      assert.equal(page.resolve(page.ref(el)),el);
    }
  } finally {window.close();}
});

test('a changed toggle invalidates actions on it and its label while waits can see the new state',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {waitConditionScript}=require('../browser-actions.cjs');
  const {window}=new JSDOM(`<label for="check"><span>Accept</span></label><input id="check" type="checkbox">
    <input type="radio"><div role="switch" aria-checked="false"><span>Switch</span></div>`,{runScripts:'outside-only'});
  const page=window.eval(`(${pageTargets.toString()})()`);
  const get=selector=>window.document.querySelector(selector);
  try {
    const check=get('#check'),radio=get('[type=radio]'),toggle=get('[role=switch]');
    for(const [control,nodes,change,condition] of [
      [check,[check,get('label'),get('label span')],()=>{check.checked=true;},'checked'],
      [check,[check,get('label')],()=>{check.indeterminate=true;}],
      [radio,[radio],()=>{radio.checked=true;},'checked'],
      [toggle,[toggle,get('div span')],()=>toggle.setAttribute('aria-checked','true'),'checked'],
    ]) {
      const refs=nodes.map(page.ref);
      change();
      if(condition) assert.equal(JSON.parse(window.eval(waitConditionScript({condition,selector:refs[0]}))).matched,true);
      for (const ref of refs) assert.throws(()=>page.resolve(ref),/reference expired/);
      assert.equal(page.resolve(page.ref(control)),control);
    }
  } finally {window.close();}
});

test('action references track external names and button captions without locking live field values',()=>{
  const {pageTargets}=require('../page-targets.cjs');
  const {window}=new JSDOM(`
    <span id="verb">Save</span><span id="object">draft</span><button aria-labelledby="verb object"></button>
    <label for="address">Shipping address</label><input id="address">
    <input type="button" value="Save draft"><input type="submit" aria-label="Action" value="Save">
    <input type="reset" value="Clear filters">`,{runScripts:'outside-only'});
  const page=window.eval(`(${pageTargets.toString()})()`);
  const get=selector=>window.document.querySelector(selector);
  try {
    const address=get('#address'), addressRef=page.ref(address);
    address.value='edited';
    assert.equal(page.resolve(addressRef),address);
    for(const [el,change] of [
      [get('button'),()=>{get('#verb').textContent='Publish';}],
      [address,()=>{get('label').textContent='Billing address';}],
      ...['button','submit','reset'].map(type=>[get('[type='+type+']'),node=>{node.value='Publish';}]),
    ]) {
      const ref=page.ref(el);
      change(el);
      assert.equal(page.resolveForWait(ref),el);
      assert.throws(()=>page.resolve(ref),/reference expired/);
      const fresh=page.ref(el);
      assert.notEqual(fresh,ref);
      assert.equal(page.resolve(fresh),el);
    }
  } finally {window.close();}
});

test('typing rejects values the control would rewrite before touching the original or firing form events',()=>{
  const {typePrepareScript,typeTargetInputScript}=require('../page-operations.cjs');
  const {window}=new JSDOM('<input id="field">',{runScripts:'outside-only'});
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:100,height:20});
  window.HTMLElement.prototype.scrollIntoView=()=>{};
  const field=window.document.querySelector('#field'),events=[];
  for(const name of ['beforeinput','input','change']) field.addEventListener(name,()=>events.push(name));
  const type=(text,clear=true)=>{
    const input={selector:'#field',text,clear};
    const expectation=JSON.parse(window.eval(typePrepareScript(input)));
    window.eval(typeTargetInputScript(input,expectation));
  };
  try {
    for(const [kind,original,text,clear] of [
      ['number','42','12,5',true],['number','42','e',false],['date','2026-12-12','2026-02-31',true],
      ['text','draft','line1\nline2',true],['email','user@example.test',' name@example.test ',true],
    ]) {
      field.type=kind;
      field.value=original;
      assert.throws(()=>type(text,clear),/invalid input/,kind);
      assert.equal(field.value,original,kind);
      assert.deepEqual(events,[],kind);
    }
    field.type='number';
    type('12.5');
    type('6',false);
    assert.equal(field.value,'12.56');
    type('');
    assert.equal(field.value,'');
    assert.deepEqual(events,['beforeinput','input','beforeinput','input','beforeinput','input']);
    field.type='text';
    events.length=0;
    field.addEventListener('beforeinput',()=>{field.value='restored draft';},{once:true});
    assert.throws(()=>type('replacement'),/reference expired/);
    assert.equal(field.value,'restored draft');
    assert.deepEqual(events,['beforeinput']);
  } finally {window.close();}
});

test('typing stops before editing a draft restored on focus or between preparation and dispatch',async()=>{
  const {typePrepareScript,typeTargetInputScript}=require('../page-operations.cjs');
  for(const clear of [false,true]) for(const control of ['input','textarea']) {
    const {window}=new JSDOM('<input><textarea></textarea>',{runScripts:'outside-only'});
    const field=window.document.querySelector(control),events=[];
    field.getBoundingClientRect=()=>({x:0,y:0,width:100,height:20});
    field.scrollIntoView=()=>{};
    field.value='initial';
    for(const name of ['beforeinput','input','change']) field.addEventListener(name,()=>events.push(name));
    field.onfocus=()=>{
      if(control==='input') field.value='restore';
      else window.queueMicrotask(()=>{field.value='restore';});
    };
    const input={selector:control,text:'new',clear};
    try {
      await assert.rejects(async()=>{
        const expectation=JSON.parse(window.eval(typePrepareScript(input)));
        await Promise.resolve();
        window.eval(typeTargetInputScript(input,expectation));
      },/reference expired/);
      assert.equal(field.value,'restore');
      assert.deepEqual(events,[]);
    } finally {window.close();}
  }
});

test('typing respects textarea UTF-16 limits, ignored maxlength on numbers and changes in beforeinput',()=>{
  const {typePrepareScript,typeTargetInputScript}=require('../page-operations.cjs');
  const {window}=new JSDOM('<textarea id="note" maxlength="3">a</textarea><input id="count" type="number" maxlength="1"><input id="short">',{runScripts:'outside-only'});
  window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:100,bottom:20,width:100,height:20});
  window.HTMLElement.prototype.scrollIntoView=()=>{};
  const type=(selector,text,clear=false)=>{
    const input={selector,text,clear};
    const expectation=JSON.parse(window.eval(typePrepareScript(input)));
    window.eval(typeTargetInputScript(input,expectation));
  };
  try {
    const {note,count,short}=window;
    type('#note','🙂');
    assert.throws(()=>type('#note','b'),/maxlength/);
    assert.equal(note.value,'a🙂');
    type('#note','hey',true);
    assert.equal(note.value,'hey');
    type('#count','12');
    assert.equal(count.value,'12');
    short.addEventListener('beforeinput',()=>{short.maxLength=0;});
    assert.throws(()=>type('#short','x'),/maxlength/);
    assert.equal(short.value,'');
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
        const expectation=JSON.parse(window.eval(typePrepareScript(input)));
        return window.eval(typeTargetInputScript(input,expectation));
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
        window.eval(typeTargetInputScript(input,expectation));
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

test('browser text pages stop at the end of the current document and count whole Unicode characters', () => {
  const {observeScript} = require('../page-operations.cjs');
  const {window} = new JSDOM('<body></body>', {runScripts:'outside-only'});
  const body = window.document.body;
  Object.defineProperty(body, 'innerText', {get() { return this.textContent; }});
  const read = textOffset => JSON.parse(window.eval(observeScript(1, 30, 0, {structure:true, textOffset})));
  try {
    assert.equal(read(0).nextTextOffset, null);
    body.textContent = '🚲中🚴';
    const pages = [read(0), read(1), read(2)];
    assert.deepEqual(pages.map(p => [p.text, p.textChars, p.nextTextOffset, p.truncated]), [
      ['🚲', 3, 1, true], ['中', 3, 2, true], ['🚴', 3, null, false],
    ]);
    body.textContent = '短';
    const pastEnd = read(2);
    assert.equal(pastEnd.text, '');
    assert.equal(pastEnd.textOffset, 1);
    assert.equal(pastEnd.nextTextOffset, null);
    assert.equal(pastEnd.truncated, false);
  } finally { window.close(); }
});

test('browser search filters literal row and control matches before paging', () => {
  const {observeScript} = require('../page-operations.cjs');
  const {window} = new JSDOM(`<body><table>
    <tr><td>Ax4</td><td><button>Edit</button></td></tr>
    <tr><td>A.[42]</td><td><button>Edit</button><button aria-label="Remove"></button></td></tr>
    </table><ul><li>Receipt 77 <button>Download</button></li></ul>
    <input type="password" value="secret"><input aria-label="Billing" placeholder="Your city">
    </body>`, {runScripts:'outside-only'});
  window.CSS = {escape: value => value};
  window.HTMLElement.prototype.getBoundingClientRect = () => ({left:1, top:1, right:101, bottom:21, width:100, height:20});
  window.Range.prototype.getClientRects = () => [{width:10, height:10}];
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {get() { return this.textContent; }});
  const read = (query, offset=0, limit=30) => JSON.parse(window.eval(
    observeScript(6000, limit, offset, {structure:true, text:false, query})));
  try {
    const all = read('').elements;
    const first = read(' a.[42] ', 0, 1);
    assert.equal(first.text, undefined);
    assert.equal(first.totalElements, 2);
    assert.equal(first.nextOffset, 1);
    assert.equal(first.elements[0].ref, all[1].ref);
    const second = read('A.[42]', first.nextOffset, 1);
    assert.equal(second.nextOffset, null);
    assert.equal(second.elements[0].ref, all[2].ref);
    assert.ok(second.controlTree.some(n => n.role === 'row' && n.name.includes('A.[42]')));
    assert.ok(second.controlTree.some(n => n.elementIndex === 1));
    assert.deepEqual(read('edit').elements.map(el => el.ref), all.slice(0, 2).map(el => el.ref));
    assert.equal(read('remove').elements[0].ref, all[2].ref);
    assert.equal(read('receipt 77').elements[0].accessibleName, 'Download');
    assert.equal(read('YOUR CITY').elements[0].accessibleName, 'Billing');
    assert.equal(read('secret').totalElements, 0);
  } finally { window.close(); }
});

test('table reads align spanning headers and rows, filter before paging and keep tables separate', () => {
  const {observeScript} = require('../page-operations.cjs');
  const {window} = new JSDOM(`<body>
    <table hidden><tr><td>Hidden</td></tr></table>
    <table><caption>账单</caption>
      <thead><tr><th rowspan="2">日期</th><th colspan="2">金额</th></tr><tr><th>收入</th><th>支出</th></tr></thead>
      <tbody><tr><th scope="row" rowspan="2">周一</th><td>10</td><td></td></tr>
        <tr><td>12<input type="password" value="secret"></td><td>3</td></tr>
        <tr><th scope="row">周二</th><td>17</td><td>1<table><tr><td>nested</td></tr></table></td></tr>
      </tbody>
    </table><div id="shadow"></div></body>`, {runScripts:'outside-only'});
  window.document.getElementById('shadow').attachShadow({mode:'open'}).innerHTML =
    '<div role="grid" aria-label="Orders"><div role="row"><span role="columnheader">ID</span></div>' +
    '<div role="row"><span role="gridcell">AB-123</span></div></div>';
  window.HTMLElement.prototype.getBoundingClientRect = () => ({left:0, top:0, width:100, height:20});
  window.Range.prototype.getClientRects = () => [{width:10, height:10}];
  const read = (tableIndex, query='', offset=0) => JSON.parse(window.eval(
    observeScript(6000, 1, offset, {structure:true, tableIndex, query})));
  try {
    const first = read(0, '周一');
    assert.deepEqual(first.table, {index:0, count:3, name:'账单', headers:['日期','金额 / 收入','金额 / 支出'],
      offset:0, totalRows:2, rows:[['周一','10','']]});
    assert.equal(first.nextOffset, 1);
    const second = read(0, '周一', first.nextOffset);
    assert.deepEqual(second.table.rows, [['周一','12','3']]);
    assert.equal(second.nextOffset, null);
    assert.deepEqual(read(0, '周二').table.rows, [['周二','17','1']]);
    assert.deepEqual(read(0, 'secret').table.rows, []);
    assert.deepEqual(read(1).table.rows, [['nested']]);
    assert.deepEqual(read(2, 'ab-123').table, {index:2, count:3, name:'Orders', headers:['ID'],
      offset:0, totalRows:1, rows:[['AB-123']]});
    assert.throws(() => read(3), /tableIndex/);
    window.document.body.replaceChildren();
    assert.equal(read(0).table.count, 0);
  } finally { window.close(); }
});

test('optional inline links follow the rendered label, URL filter and Unicode text cursor', () => {
  const {observeScript} = require('../page-operations.cjs');
  const {window} = new JSDOM(`<base href="https://feed.example/u/"><body>
    <a href="/about">About</a><a href="status/1"><time>1h</time></a> 骑车🚲
    <a href="/hidden" hidden>Hidden</a><a href="/avatar"><img alt="avatar"></a>
    <a href="javascript:void(0)">Menu</a><a href="https://user:pass@feed.example/">Private</a>
    <a href="https://feed.example/">https://feed.example/</a>
    <section></section></body>`, {runScripts:'outside-only'});
  window.Range.prototype.getClientRects = () => [{width:10, height:10}];
  window.document.querySelector('section').attachShadow({mode:'open'}).innerHTML =
    '<a href="/v/status/2?lang=zh#post"><span>1h</span></a> 第二条';
  const read = (options = {}, limit = 6000) => JSON.parse(window.eval(
    observeScript(limit, 30, 0, {structure:true, controls:false, ...options})));
  try {
    const options = {linkFilter:'/status/'};
    const plain = read(), posts = read(options), all = read({linkFilter:'*'});
    const first = ' <https://feed.example/u/status/1>';
    const second = ' <https://feed.example/v/status/2?lang=zh#post>';
    assert.deepEqual(posts.text.match(/1h <[^>]+>/g), ['1h' + first, '1h' + second]);
    assert.equal(posts.text.replace(first, '').replace(second, ''), plain.text);
    assert.equal(all.text, posts.text.replace('About', 'About <https://feed.example/about>'));
    assert.equal(posts.elements, undefined);
    assert.equal(posts.textChars, [...posts.text].length);
    const head = read(options, 18);
    assert.equal(head.text + read({...options, textOffset: head.nextTextOffset}).text, posts.text);
    const hits = read({...options, query:'第二条'});
    const [, start, excerpt] = hits.text.match(/^\[(\d+)\] ([\s\S]*)$/);
    assert.ok(excerpt.includes(second));
    assert.equal(read({...options, textOffset:Number(start)}).text, excerpt);

    const url = 'https://feed.example/long_account/status/1892013456789123456?lang=zh';
    window.document.body.innerHTML = `<a href="${url}">1h</a> 过桥后看海 <a href="${url}#photo">图片</a>`;
    const snippet = read({...options, query:'过桥后看海'}).text;
    assert.ok(snippet.includes('<' + url + '>') && snippet.includes('<' + url + '#photo>'), snippet);
  } finally { window.close(); }
});

test('inline links deduplicate per feed item before text search and paging, without removing labels', () => {
  const {observeScript} = require('../page-operations.cjs');
  const {window} = new JSDOM(`<base href="https://feed.example/"><body>
    <article><a href="/comments/1">Title 🚲</a><section></section><a href="/comments/1#reply">Reply</a></article>
    <div role="listitem"><a href="/comments/1">Repost</a><a href="/comments/1">Share</a></div>
    <a href="/comments/1">Outside</a></body>`, {runScripts:'outside-only'});
  window.Range.prototype.getClientRects = () => [{width:10, height:10}];
  window.document.querySelector('section').attachShadow({mode:'open'}).innerHTML =
    '<a href="https://feed.example/comments/1">Discuss</a>';
  const read = (options = {}, limit = 6000) => JSON.parse(window.eval(
    observeScript(limit, 30, 0, {structure:true, controls:false, linkFilter:'/comments/', ...options})));
  try {
    const url = ' <https://feed.example/comments/1>';
    const full = read();
    assert.deepEqual(full.text.match(/\w+(?: 🚲)? <[^>]+>/gu), [
      'Title 🚲' + url, 'Reply <https://feed.example/comments/1#reply>', 'Repost' + url, 'Outside' + url,
    ]);
    assert.equal(full.text.replace(/ <[^>]+>/g, ''), read({linkFilter:''}).text);
    const hit = read({query:'Discuss', wholeBlock:true});
    assert.equal(hit.text.split(url).length, 2);
    assert.match(hit.text, /Discuss/);
    assert.doesNotMatch(hit.text, /Repost/);
    const first = read({}, 68);
    assert.equal(first.text + read({textOffset:first.nextTextOffset}).text, full.text);
    assert.equal(full.textChars, [...full.text].length);
  } finally { window.close(); }
});

test('main text and complete query hits keep a post together, exclude other items and page by Unicode characters', () => {
  const {observeScript} = require('../page-operations.cjs');
  const {window} = new JSDOM('<base href="https://feed.example/"><body><div>Outside</div><section></section></body>', {runScripts:'outside-only'});
  window.Range.prototype.getClientRects = () => [{width:10, height:10}];
  window.Element.prototype.getBoundingClientRect = () => ({left:0, top:0, width:70, height:20});
  const root = window.document.querySelector('section').attachShadow({mode:'open'});
  const intro = '🚲'.repeat(95);
  root.innerHTML = `<div role="main"><nav>Find in menu</nav><article>Other post</article>
    <article><header><a href="/status/22">Lin</a></header><p>${intro}</p><p>Find <b style="display:inline">me</b> and find me</p><footer>End</footer></article>
    <aside>Find me in sidebar</aside><ul><li>Second FIND ME</li><li>Unrelated</li></ul>
    <p>Paragraph find me</p><p>Next paragraph</p><p hidden>Hidden find me</p></div>`;
  const read = (opts, limit=6000) => JSON.parse(window.eval(
    observeScript(limit, 30, 0, {structure:true, controls:false, linkFilter:'/status/', ...opts})));
  try {
    assert.match(read({}).text, /Outside/);
    const main = read({mainOnly:true});
    assert.doesNotMatch(main.text, /Outside|menu|sidebar/);
    assert.match(main.text, /Other post/);
    const opts = {mainOnly:true, query:'find me', wholeBlock:true};
    const all = read(opts);
    assert.equal(all.text, `Lin <https://feed.example/status/22>\n${intro}\nFind me and find me\nEnd\n\nSecond FIND ME\n\nParagraph find me`);
    const first = read(opts, 80);
    assert.equal(first.nextTextOffset, 80);
    assert.equal(first.text + read({...opts,textOffset:first.nextTextOffset}).text, all.text);
    const page = read(opts, 165);
    assert.ok(page.text.endsWith('End\n\n'));
    assert.equal(page.nextTextOffset, [...page.text].length);
    assert.equal(page.text + read({...opts,textOffset:page.nextTextOffset}).text, all.text);
    assert.equal(read({...opts,query:'absent'}).text, '');
    window.document.body.innerHTML='<header>Site</header><nav>Navigation</nav><p>Text</p><footer>Copyright</footer>';
    assert.equal(read({mainOnly:true}).text, 'Text');
  } finally { window.close(); }
});

test('browser search pages merged excerpts and can resume in the unfiltered Unicode text', () => {
  const {observeScript} = require('../page-operations.cjs');
  const {window} = new JSDOM('<body></body>', {runScripts:'outside-only'});
  const text = '🚲'.repeat(101) + 'A.[42]\nOK A.[42] OK' + '中'.repeat(201) + 'a.[42] OK';
  Object.defineProperty(window.document.body, 'innerText', {value:text});
  const read = (query, textOffset=0, limit=6000) => JSON.parse(window.eval(
    observeScript(limit, 30, 0, {structure:true, controls:false, query, textOffset})));
  try {
    const query = 'a.[42] ok';
    const hits = read(query);
    assert.equal(hits.elements, undefined);
    assert.equal(hits.observationID, undefined);
    const excerpts = [...hits.text.matchAll(/^\[(\d+)\] /gm)];
    assert.equal(excerpts.length, 2);
    assert.equal(excerpts[0][1], '69');
    assert.ok(read('', Number(excerpts[1][1])).text.endsWith('a.[42] OK'));
    assert.equal(read('', Number(excerpts[1][1])).text, hits.text.slice(excerpts[1].index + excerpts[1][0].length));
    const page = read(query, 0, 14);
    assert.equal(page.nextTextOffset, 14);
    assert.equal(page.text + read(query, page.nextTextOffset).text, hits.text);
    assert.equal(read('absent').text, '');
    assert.equal(read('absent').nextTextOffset, null);
  } finally { window.close(); }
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
    window.eval(typeTargetInputScript(input,expectation));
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
    window.eval(typePrepareScript({selector:ref,text:'replacement',clear:true}));
    const sel=window.getSelection();
    assert.equal(sel.toString(),'hello');
    assert.equal(editor.textContent,'hello','preparing a replacement must not delete the draft');

    const appendExpectation=JSON.parse(window.eval(typePrepareScript({selector:ref,text:'\nworld',clear:false})));
    assert.equal(appendExpectation.isContentEditable,true);
    assert.equal(appendExpectation.hasExistingText,true);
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
