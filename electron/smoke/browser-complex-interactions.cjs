const assert=require('node:assert/strict');
const {runBrowserOperation}=require('../browser-operation.cjs');

module.exports=async({host,target,contents,waitUntil,cancellation=false})=>{
  console.log('complex interactions: '+(target.windowID?'popup':target.frameID?'iframe':'tab'));
  const setup=code=>contents.executeJavaScript('(() => {'+code+'})()');
  const seed=body=>contents.executeJavaScript(`document.body.innerHTML=${JSON.stringify(body)};document.body.style.margin='8px';void 0`);
  await seed('<button id="click">Action</button><div id="menu" hidden>Context</div><select id="multi" multiple><option value="a">A</option><option value="b" disabled>B</option><option value="c">C</option></select>');
  await setup(`window.events=[];const b=document.querySelector('#click');
    b.onclick=e=>events.push({type:'click',detail:e.detail,trusted:e.isTrusted,meta:e.metaKey,ctrl:e.ctrlKey,shift:e.shiftKey});
    b.ondblclick=e=>events.push({type:'double',detail:e.detail,trusted:e.isTrusted});
    b.oncontextmenu=e=>{e.preventDefault();events.push({type:'right',button:e.button,trusted:e.isTrusted});document.querySelector('#menu').hidden=false;};
    window.changes=[];for(const name of ['input','change']) document.querySelector('#multi').addEventListener(name,()=>changes.push(name));void 0`);
  await host.click({...target,selector:'#click',clickCount:2});
  assert.deepEqual(await contents.executeJavaScript('events.map(e=>[e.type,e.detail,e.trusted])'),[['click',1,true],['click',2,true],['double',2,true]]);
  await host.click({...target,selector:'#click',button:'right'});
  assert.deepEqual(await contents.executeJavaScript('events.at(-1)'),{type:'right',button:2,trusted:true});
  await host.wait({...target,condition:'visible',selector:'#menu'});
  await host.click({...target,selector:'#click',modifiers:['ControlOrMeta','Shift']});
  const modified=await contents.executeJavaScript('events.at(-1)');
  assert.equal(modified.shift,true);assert.equal(modified[process.platform==='darwin'?'meta':'ctrl'],true);
  const selected=await host.select({...target,selector:'#multi',values:['c','a']});
  assert.deepEqual(selected.result.values,['a','c']);
  assert.deepEqual(await contents.executeJavaScript('changes'),['input','change']);
  for(const values of [['a','b'],['c','missing']]) {
    await assert.rejects(host.select({...target,selector:'#multi',values}),/not interactable|not found/);
    assert.deepEqual(await contents.executeJavaScript('Array.from(document.querySelector("#multi").selectedOptions,o=>o.value)'),['a','c']);
  }
  assert.deepEqual((await host.select({...target,selector:'#multi',values:[]})).result.values,[]);
  assert.deepEqual((await host.select({...target,selector:'#multi',labels:['C']})).result.values,['c']);
  await setup(`window.once=0;document.querySelector('#click').onclick=e=>{once++;e.target.outerHTML='<button id="click" onclick="once++">Replacement</button>';};void 0`);
  await assert.rejects(host.click({...target,selector:'#click',clickCount:2}),{code:'browser_action_outcome_unknown'});
  assert.equal(await contents.executeJavaScript('once'),1,'double click must not hit a replacement');

  await seed('<div data-id="record-a"><input id="recycled" value="original"></div>');
  await setup(`window.edits=0;const input=document.querySelector('#recycled');
    input.onfocus=()=>input.parentElement.dataset.id='record-b';input.oninput=()=>edits++;`);
  const beforeFocus=(await host.observe(target)).elements.find(el=>el.selector==='#recycled').ref;
  await assert.rejects(host.type({...target,selector:beforeFocus,text:'changed',clear:true}),/reference expired/);
  assert.deepEqual(await contents.executeJavaScript('[document.querySelector("#recycled").value,edits]'),['original',0]);
  const afterFocus=(await host.observe(target)).elements.find(el=>el.selector==='#recycled').ref;
  await host.type({...target,selector:afterFocus,text:'changed',clear:true});
  assert.deepEqual(await contents.executeJavaScript('[document.querySelector("#recycled").value,edits]'),['changed',1]);

  const layout='<div id="board" style="position:absolute;left:0;top:100vh;width:100%;height:200vh">'+
    '<div id="source" role="button" style="position:absolute;left:16px;top:30px;width:65px;height:65px;background:orange;touch-action:none">Source</div>'+
    '<div id="target" role="button" style="position:absolute;left:230px;top:30px;width:100px;height:90px;background:skyblue">Target</div></div>';
  const seedDrag=async html=>{
    await seed(html);
    return contents.executeJavaScript('scrollTo(0,innerHeight);scrollY');
  };
  const pointerFixture=async()=>{
    const initialY=await seedDrag(layout);
    await setup(`window.pointer={moves:0,down:false,up:0,positions:[]};const source=document.querySelector('#source');
      source.onpointerdown=e=>{pointer.down=true;pointer.startY=scrollY;source.setPointerCapture(e.pointerId);e.preventDefault();};
      source.onpointermove=e=>{if(pointer.down) {pointer.moves++;pointer.positions.push(scrollY);}};
      source.onpointerup=e=>{pointer.down=false;pointer.up++;pointer.x=e.clientX;pointer.y=e.clientY;pointer.trusted=e.isTrusted;
        pointer.hit=document.elementFromPoint(e.clientX,e.clientY)?.id;};void 0`);
    return initialY;
  };
  const input={...target,source:{selector:'#source'},target:{selector:'#target'},durationMs:200};
  const initialY=await pointerFixture();
  assert.ok(initialY>0);
  const dragged=await host.drag(input);
  assert.equal(dragged.result.mode,'pointer');
  assert.equal(await contents.executeJavaScript('scrollY'),initialY);
  const pointer=await contents.executeJavaScript('pointer');
  assert.equal(pointer.down,false);assert.equal(pointer.up,1);assert.equal(pointer.trusted,true);assert.ok(pointer.moves>=2);
  assert.ok(Math.abs(pointer.x-280)<2 && Math.abs(pointer.y-75)<2,'mouseup reaches the destination including frame transforms');
  if(!target.frameID && !target.windowID) {
    const observedDrag=async()=>{
      const {elements}=await host.observe(target);
      const endpoint=id=>({selector:elements.find(el=>el.selector===id).ref});
      return {...input,source:endpoint('#source'),target:endpoint('#target')};
    };
    // A covered endpoint still rejects before the press, in either direction.
    await setup(`document.querySelector('#target').insertAdjacentHTML('afterend',
      '<div style="position:absolute;left:230px;top:30px;width:100px;height:90px"></div>');`);
    const {source,target:destination}=await observedDrag();
    for(const drag of [{source,target:destination},{source:destination,target:source}]) {
      await assert.rejects(host.drag({...input,...drag}),/not visible|not hittable/);
      assert.deepEqual(await contents.executeJavaScript('[scrollY,pointer.down,pointer.up]'),[initialY,false,1]);
    }
    for(const far of [false,true]) {
      await pointerFixture();
      await setup(`document.querySelector('#source').style.top='55vh';
        document.querySelector('#target').style.top='${far?'245vh':'115vh'}';`);
      await host.drag(await observedDrag());
      const {startY,positions,up,hit,trusted}=await contents.executeJavaScript('pointer');
      assert.deepEqual([up,hit,trusted],[1,'target',true]);
      if(far) {
        assert.equal(startY,initialY);
        assert.ok(new Set(positions).size>=3,'scroll progressively with the mouse down');
      } else {
        assert.ok(startY>initialY,'bring both endpoints into view before the press');
        assert.ok(positions.every(y=>y===startY));
      }
    }
    await pointerFixture();
    await setup(`document.body.insertAdjacentHTML('beforeend','<div style="height:300vh"></div>');
      Object.assign(document.querySelector('#board').style,{position:'fixed',top:'20px',width:'340px',height:'170px',overflow:'auto'});
      document.querySelector('#target').style.left='1300px';`);
    // Let the fixture's scroll event fire before capturing viewport coordinates.
    await contents.executeJavaScript('new Promise(requestAnimationFrame)');
    const {observationID}=await host.observe(target);
    await host.drag({...input,source:{x:50,y:80,observationID}});
    assert.deepEqual(await contents.executeJavaScript('[scrollY,document.querySelector("#board").scrollLeft>0,pointer.hit,pointer.up]'),
      [initialY,true,'target',1],'a horizontal drag must only scroll the board');
    await assert.rejects(host.drag({...input,source:{x:50,y:80,observationID}}),/observation expired/);
  }
  if(cancellation) {
    await pointerFixture();
    const debug=host.getSlot(target).webContents.debugger,before=debug.listenerCount('message'),abort=new AbortController();
    const stopped=assert.rejects(runBrowserOperation(abort.signal,()=>host.drag({...input,durationMs:1000})),{code:'browser_action_outcome_unknown'});
    await waitUntil(async()=>await contents.executeJavaScript('pointer.moves>=2'));
    abort.abort();await stopped;
    await waitUntil(async()=>await contents.executeJavaScript('!pointer.down && pointer.up===1'));
    assert.equal(debug.listenerCount('message'),before);
  }
  const nativeY=await seedDrag(layout.replace('id="source"','id="source" draggable="true"'));
  await setup(`window.dropped=null;document.querySelector('#source').ondragstart=e=>e.dataTransfer.setData('text/plain','native payload');
    document.querySelector('#target').ondragover=e=>e.preventDefault();
    document.querySelector('#target').ondrop=e=>{e.preventDefault();window.dropped={value:e.dataTransfer.getData('text/plain'),trusted:e.isTrusted};};void 0`);
  const native=await host.drag(input);
  assert.equal(native.result.mode,'html5');
  assert.equal(await contents.executeJavaScript('scrollY'),nativeY);
  assert.deepEqual(await contents.executeJavaScript('dropped'),{value:'native payload',trusted:true});
  // The two rows start below the fold in the same column. Their projected
  // screen coordinates coincide, but a real HTML5 drag must still start.
  await setup(`window.dropped=null;const source=document.querySelector('#source');
    source.addEventListener('dragstart',()=>{window.dragStartY=scrollY});
    source.style.top='130vh';
    Object.assign(document.querySelector('#target').style,{top:'310vh',left:'16px',width:'65px',height:'65px'});`);
  assert.equal((await host.drag(input)).result.mode,'html5');
  assert.deepEqual(await contents.executeJavaScript('dropped'),{value:'native payload',trusted:true});
  if(cancellation) {
    const debug=host.getSlot(target).webContents.debugger,before=debug.listenerCount('message'),abort=new AbortController();
    let intercepted=false;
    const receive=(_event,method)=>{if(method==='Input.dragIntercepted') intercepted=true;};
    debug.on('message',receive);
    await setup('window.dropped=null;');
    try {
      const stopped=assert.rejects(runBrowserOperation(abort.signal,()=>host.drag({...input,durationMs:1000})),{code:'browser_action_outcome_unknown'});
      await waitUntil(()=>intercepted && contents.executeJavaScript('scrollY>dragStartY'));
      abort.abort();await stopped;
    } finally {debug.off('message',receive);}
    // Wait for the input lease's asynchronous cleanup before checking its hooks.
    await host.inputQueue;
    assert.equal(debug.listenerCount('message'),before);
    assert.equal(await contents.executeJavaScript('dropped'),null,'cancelled native drag must not drop');
    await host.drag(input);
    assert.deepEqual(await contents.executeJavaScript('dropped'),{value:'native payload',trusted:true},'native dragging remains usable after cancellation');
  }
  console.log('complex interactions passed');
};
