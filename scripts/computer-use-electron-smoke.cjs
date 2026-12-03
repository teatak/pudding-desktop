#!/usr/bin/env node
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn,execFileSync} = require('node:child_process');
const { resolveCore } = require('./core-dependency.cjs');
const assert = require('node:assert/strict');
const {ComputerUseHost} = require('../electron/computer-use-host.cjs');
const {ComputerUseBridgeServer} = require('../electron/computer-use-bridge-server.cjs');
const root=path.resolve(__dirname,'..');
const appPath=path.join(root,'web/node_modules/electron/dist/Electron.app');
const appID=execFileSync('/usr/libexec/PlistBuddy',['-c','Print :CFBundleIdentifier',path.join(appPath,'Contents/Info.plist')],{encoding:'utf8'}).trim();
const helperFlag=process.argv.indexOf('--helper');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-cu-electron-'));
const {prepareSmokeHelper}=require('./computer-use-smoke-helper.cjs');
const host=new ComputerUseHost({binaryPath:prepareSmokeHelper(helperFlag >= 0 ? process.argv[helperFlag+1] : path.join(root,'bin/Pudding Computer Use.app/Contents/MacOS/PuddingComputerUseHelper'),dir)});
const bridge=new ComputerUseBridgeServer(host);
const children=[];
const ime=process.argv.includes('--ime');
const backgroundText=process.argv.includes('--background-text');
const delayedAX=process.argv.includes('--ax-startup-delay');
const nativeDialog=process.argv.includes('--native-dialog');
const nativeAlert=process.argv.includes('--native-alert');
const lowBudget=process.argv.includes('--low-budget');
const chatDraft=process.argv.includes('--chat-draft');
assert(!delayedAX||backgroundText,'--ax-startup-delay requires --background-text');
assert(!lowBudget||backgroundText,'--low-budget requires --background-text');
assert(!nativeDialog||!backgroundText,'--native-dialog is a separate smoke mode');
assert(!nativeAlert||(!backgroundText&&!nativeDialog),'--native-alert is a separate smoke mode');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function fixture(label) {
  const child=spawn(path.join(appPath,'Contents/MacOS/Electron'),[path.join(root,'electron/smoke/computer-use-fixture.cjs'),dir,label,...(backgroundText?['--background-text']:[]),...(delayedAX&&label==='first'?['--ax-startup-delay']:[]),...(nativeDialog&&label==='first'?['--native-dialog']:[]),...(nativeAlert?['--native-alert']:[]),...(chatDraft?['--chat-draft']:[])],{stdio:'ignore',env:{...process.env,ELECTRON_RUN_AS_NODE:''}});
  children.push(child);
  for(let i=0;i<100;i++) {
    if(fs.existsSync(path.join(dir,label+'.json')))return JSON.parse(fs.readFileSync(path.join(dir,label+'.json'),'utf8'));
    assert(child.exitCode==null,'fixture exited');await pause(100);
  }
  throw new Error('fixture startup timed out');
}
async function main(){
  try {
    const p=await host.permissions();assert(p.accessibility&&p.screenRecording,'development helper needs Accessibility and Screen Recording');
    const first=await fixture('first');const second=await fixture('second');
    const inventory=await host.listApps();const electron=inventory.apps.find(a=>a.bundleID===appID);
    for(const instance of [first,second])assert(electron.instances.some(i=>i.pid===instance.pid&&i.appPath===appPath),'missing explicit instance identity');
    await assert.rejects(host.useApp({bundleID:appID,appPath}),e=>e.code==='computer_app_ambiguous');
    await assert.rejects(host.useApp({bundleID:appID,appPath:'/System/Applications/Calculator.app',pid:first.pid}),e=>e.code==='computer_invalid_request');
    const use=await host.useApp({bundleID:appID,appPath,pid:first.pid,foreground:!backgroundText&&!nativeDialog&&!nativeAlert});
    assert.equal(use.pid,first.pid);assert.equal(use.newlyLaunched,false);
    assert.equal(use.windows.length,1,'fixture must expose exactly one target window');
    const target=use.windows[0];
    if (process.argv.includes('--click-focus')) {
      await checkClickFocus(target);
      return;
    }
    if (chatDraft) {
      const observer = new ComputerUseHost({binaryPath: host.binaryPath});
      try { await checkChatDraft(target, second, observer); }
      finally { await observer.stop(); }
      return;
    }
    if(nativeAlert){
      await checkNativeAlert(first,second,target);
      return;
    }
    if(nativeDialog){
      await checkNativeDialog(first,target);
      return;
    }
    if(backgroundText){
      await checkBackgroundText(first,second,target);
      return;
    }
    if(ime){
      const statusTool=path.join(dir,'input-status');
      execFileSync('clang',[path.join(root,'electron/smoke/macos-input.m'),'-framework','AppKit','-framework','ApplicationServices','-framework','Carbon','-o',statusTool]);
      const status=JSON.parse(execFileSync(statusTool,['status'],{encoding:'utf8'}));
      assert.equal(status.inputSource,'com.apple.inputmethod.SCIM.ITABC','--ime requires macOS Simplified Pinyin already selected; the smoke does not change input sources');
    }
    const other=await host.useApp({bundleID:appID,appPath,pid:second.pid});
    await assert.rejects(host.keyboard({bundleID:appID,windowID:other.windows[0].windowID,action:'press_key',key:'a'}),e=>e.code==='computer_app_not_foreground'&&e.outcome==='not_started');
    const image=await host.observeCapture({bundleID:appID,windowID:target.windowID,output:path.join(dir,'image.png'),includeAccessibility:false});
    assert(image.capture);assert(!image.observation&&!image.observationError);
    const identity=await bridge.start();
    await new Promise((resolve,reject)=>{
      const child=spawn('go',['test','./internal/engine','-run','^TestComputerUseElectronSmoke$','-count=1','-timeout=90s','-v'],{cwd:resolveCore(),stdio:'inherit',env:{...process.env,PUDDING_COMPUTER_USE_ELECTRON_SMOKE:'1',PUDDING_CU_IME_SMOKE:ime?'1':'0',PUDDING_CU_FIXTURE_PID:String(first.pid),PUDDING_CU_FIXTURE_APP_ID:appID,PUDDING_CU_FIXTURE_PATH:appPath,PUDDING_ELECTRON_COMPUTER_BRIDGE_URL:identity.url,PUDDING_ELECTRON_COMPUTER_BRIDGE_TOKEN:identity.token}});
      child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('Electron product smoke failed')));
    });
    if(ime){
      const events=fs.readFileSync(path.join(dir,'first.events.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
      assert(events.some(e=>e.type==='compositionstart'&&e.trusted),'missing trusted IME composition');
      assert(events.some(e=>e.type==='compositionend'&&e.data==='你好'),'missing Chinese candidate commit');
    }
    const finalAX=await host.observe({bundleID:appID,windowID:target.windowID,maxElements:200});
    const secure=finalAX.elements.find(e=>e.secure);assert(secure&&!secure.value,'secure value leaked');
    await assert.rejects(host.act({bundleID:appID,windowID:target.windowID,elementID:secure.elementID,action:'focus'}),e=>e.code==='computer_element_not_actionable');
    await host.pointer({bundleID:appID,windowID:target.windowID,action:'click',x:(secure.frame.x-target.frame.x+secure.frame.width/2)/target.frame.width,y:(secure.frame.y-target.frame.y+secure.frame.height/2)/target.frame.height});
    await assert.rejects(host.keyboard({bundleID:appID,windowID:target.windowID,action:'type_text',value:'blocked'}),e=>e.code==='computer_element_not_actionable'&&e.outcome==='not_started');
    const untouched=await host.useApp({bundleID:appID,appPath,pid:second.pid});
    const state=await host.observe({bundleID:appID,windowID:untouched.windows[0].windowID,maxElements:200});
    assert(state.elements.some(e=>e.role==='AXTextField'&&e.value==='initial'),'other instance was modified');
    await checkClickFocus(target);
    console.log(`PASS: PID/path selection, ambiguity, image-only, Electron AX, real model-to-native input, foreground/secure-field guards, untouched second instance${ime ? ', native Pinyin composition' : ''}`);
  } finally {
    for(const child of children){await host.quitApp({bundleID:appID,pid:child.pid}).catch(()=>{});}
    await bridge.stop();await host.stop();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}

async function checkClickFocus(target) {
  const params = {bundleID: appID, windowID: target.windowID};
  const {elements} = await host.observe({...params, maxElements: 200});
  const named = (role, name) => elements.find(e => e.role === role && [e.label, e.description].includes(name));
  const button = named('AXButton', 'Edit draft');
  const detailButton = named('AXButton', 'Open details');
  const group = named('AXGroup', 'Draft controls');
  const next = named('AXTextField', 'CU next');
  assert(button && detailButton && group && next, 'fixture controls missing');
  assert.equal(button.parentIndex, group.index);
  assert.equal(elements[button.parentIndex], group, 'button must point to its enclosing AX group');
  assert.equal(elements[0].parentIndex, undefined, 'the window root has no parent');

  const press = elementID => host.act({...params, elementID, action:'press'});
  const pressed = await press(button.elementID);
  const clicked = await host.pointer({...params, action:'click', delivery:'foreground',
    x:(button.frame.x + button.frame.width / 2 - target.frame.x) / target.frame.width,
    y:(button.frame.y + button.frame.height / 2 - target.frame.y) / target.frame.height});
  for (const result of [pressed, clicked]) {
    assert.equal(result.focusAfter?.windowID, target.windowID);
    assert.equal(result.focusAfter.appActive, true);
    assert.equal(result.focusAfter.role, 'AXTextField');
    assert.equal(result.focusAfter.label, 'CU next');
    assert.equal(result.focusAfter.elementID, next.elementID,
      'the editor should receive focus from ' + result.action + ': ' + JSON.stringify(result.focusAfter));
  }
  const opened = await press(detailButton.elementID);
  assert(opened.focusAfter?.windowID && opened.focusAfter.windowID !== target.windowID,
    'opening details must report the newly focused window: ' + JSON.stringify(opened.focusAfter));
  const detail = await host.observe({bundleID: appID, windowID: opened.focusAfter.windowID, maxElements: 100});
  assert.equal(detail.windows[0].title, 'Draft details');
  console.log('PASS: control ancestry, semantic and pointer click focus, newly opened window ID');
}

async function checkChatDraft(target, second, observer) {
  const params = {bundleID: appID, windowID: target.windowID};
  const read = label => JSON.parse(fs.readFileSync(path.join(dir, label + '.draft.json'), 'utf8'));
  const observeEditor = async label => {
    const snapshot = await host.observe({...params, maxElements: 200});
    assert(snapshot.truncated && snapshot.elements.length === 200);
    const editor = snapshot.elements.find(el => el.label === label && el.actions.includes('paste'));
    assert(editor, 'visible editor missing from bounded observation');
    return editor;
  };
  const original = await observeEditor('Chat A');
  const a = original.elementID;
  const paste = (elementID, value, window = params) => host.act({...window, elementID, action: 'paste', value});
  const other = await host.useApp({bundleID: appID, appPath, pid: second.pid, foreground: false});
  await assert.rejects(paste(a, 'wrong window', {...params, windowID: other.windows[0].windowID}),
    error => error.outcome === 'not_started');
  await host.act({...params, elementID:a, action:'select_text', value:'旧字'});
  await assert.doesNotReject(() => paste(a, '草稿🙂'), 'rich-text selection replacement');
  assert.deepEqual(read('first'), {text:'前缀草稿🙂后缀', bold:'草稿🙂', recipient:'Chat A', pastes:1, returns:0});
  await host.keyboard({...params, action:'press_key', key:'f2'});
  for (let i = 0; read('first').recipient !== 'Chat B'; i++) {
    assert(i < 20, 'fixture did not switch chats');
    await pause(50);
  }
  await assert.rejects(paste(a, 'stale'), error => error.code === 'computer_element_not_actionable' && error.outcome === 'not_started');
  const reused = await host.pointer({...params, action:'click', delivery:'foreground',
    x:(original.frame.x + original.frame.width / 2 - target.frame.x) / target.frame.width,
    y:(original.frame.y + original.frame.height / 2 - target.frame.y) / target.frame.height});
  assert.equal(reused.focusAfter?.role, 'AXTextArea');
  assert.equal(reused.focusAfter.elementID, undefined, 'the same HTML editor now belongs to a different chat');
  const b = (await observeEditor('Chat B')).elementID;
  assert.notEqual(b, a);
  const readNote = () => JSON.parse(fs.readFileSync(path.join(dir, 'first.note.json'), 'utf8'));
  const key = key => host.keyboard({...params, action:'press_key', key});
  const observeNote = async (reader = host) => {
    const snapshot = await reader.observe({...params, maxElements:200});
    assert(snapshot.truncated && snapshot.elements.length === 200);
    const unnamed = snapshot.elements.filter(el => el.role === 'AXTextArea' && !el.label && el.actions.includes('paste'));
    assert.equal(unnamed.length, 2, 'both unnamed editors must be discoverable');
    assert.notEqual(unnamed[0].elementID, unnamed[1].elementID);
    const focused = unnamed.filter(editor => editor.focused);
    assert.equal(focused.length, 1, 'expected exactly one focused editor');
    return focused[0];
  };
  // Key dispatch and AX publication are separate. Observe with an independent
  // helper so waiting for the new view cannot retire the acting helper's ID.
  const waitForNote = async (matches, message) => {
    const deadline = Date.now() + 5000;
    while (!matches(await observeNote(observer))) {
      assert(Date.now() < deadline, message);
      await pause(50);
    }
  };
  await key('f3');
  const note = await observeNote();
  assert.equal(note.value, 'Write a note 🙂\n\u200b', 'fixture must expose generated text in the empty AX value');
  const focused = await host.act({...params, elementID:b, action:'focus'});
  assert.equal(focused.focusAfter?.elementID, b, 'focus must return the public ID of the promoted editor');
  const noteText = '首段🙂';
  await assert.doesNotReject(() => paste(note.elementID, noteText), 'first paste into an unnamed editor with a generated hint');
  await assert.doesNotReject(() => paste(note.elementID, '续'), 'second paste using the same unnamed editor');
  assert.deepEqual(readNote(), {heading:'Notebook A', text:noteText + '续\u200b', other:'untouched', pastes:2, returns:0});

  const beforeSwitch = await observeNote(observer);
  await key('f4');
  await waitForNote(editor => editor.elementID !== beforeSwitch.elementID, 'new notebook heading was not observable');
  await assert.rejects(paste(note.elementID, 'stale notebook'), error => error.code === 'computer_element_not_actionable' && error.outcome === 'not_started');
  const nextNote = await observeNote();
  assert.notEqual(nextNote.elementID, note.elementID, 'a heading change must invalidate a reused unnamed editor');
  for (const [fixtureKey, pasteCount] of [['f5', 3], ['f6', 4]]) {
    await key(fixtureKey);
    await waitForNote(editor => editor.value === note.value, 'fixture did not expose the literal first line');
    await assert.rejects(paste(nextNote.elementID, 'changed draft'), error => error.outcome === 'not_started');
    const literal = await observeNote();
    assert.equal(literal.value, note.value, 'editable text and a read-only token must look identical to the generated hint');
    await assert.rejects(paste(literal.elementID, noteText), error => error.code === 'computer_action_failed' && error.outcome === 'unknown');
    assert.deepEqual(readNote(), {heading:'Notebook B', text:noteText + '\u200b', other:'untouched', pastes:pasteCount, returns:0});
  }
  await assert.rejects(paste(b, '剪贴板🙂'), error => error.code === 'computer_action_failed' && error.outcome === 'unknown');
  assert.deepEqual(read('first'), {text:'前缀草稿🙂后缀', bold:'草稿🙂', recipient:'Chat B', pastes:2, returns:0});
  assert.equal(read('second').pastes, 0);
  console.log('PASS: named and unnamed editors, first paste through a generated hint, preserved rich draft, lost editable text detected, stale view/draft and other window rejected, single dispatch, zero Return keys');
}

async function checkNativeAlert(first,second,target){
  const params={bundleID:appID,windowID:target.windowID};
  const started=performance.now();
  const result=await host.observeCapture({...params,maxElements:200,includeAccessibility:true,output:path.join(dir,'alert.png')});
  const observedMs=performance.now()-started;
  assert(!result.observationError&&!result.captureError,JSON.stringify(result));
  const observed=result.observation;
  assert.equal(observed.pid,first.pid);
  assert.equal(observed.windowID,target.windowID);
  assert.equal(observed.windows[0].windowID,target.windowID,'must not leak the offscreen AX parent ID');
  assert.deepEqual(observed.windows[0].frame,target.frame,'AX-to-coordinate conversion must use the captured frame');
  assert(observed.elements.some(e=>e.subrole==='AXDialog'||e.subrole==='AXSystemDialog'));
  assert(!observed.truncated);
  assert.equal(result.capture.windowID,target.windowID);
  assert(fs.readFileSync(path.join(dir,'alert.png')).subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
  assert(observedMs<4000,'native alert waited for an Electron renderer');
  const buttons=observed.elements.filter(e=>e.role==='AXButton'&&e.actions.includes('press'));
  assert.equal(buttons.length,1,'fixture must expose a single confirmation button');
  const button=buttons[0];
  const x=(button.frame.x-target.frame.x+button.frame.width/2)/target.frame.width;
  const y=(button.frame.y-target.frame.y+button.frame.height/2)/target.frame.height;
  assert(x>0&&x<1&&y>0&&y<1,'button must remain inside the capture coordinate system');
  await host.act({...params,elementID:button.elementID,action:'press'});
  for(let i=0;!fs.existsSync(path.join(dir,'first.native-result.json'));i++){assert(i<40,'dialog callback was not invoked');await pause(50);}
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'first.native-result.json'),'utf8')).response,0);
  await assert.rejects(host.observe({...params,maxElements:200}),e=>e.code==='computer_window_not_found');
  await assert.rejects(host.act({...params,elementID:button.elementID,action:'press'}),e=>e.code==='computer_window_not_found'&&e.outcome==='not_started');
  assert(!fs.existsSync(path.join(dir,'second.native-result.json')),'other instance was operated');
  const other=await host.useApp({bundleID:appID,appPath,pid:second.pid,foreground:false});
  assert.equal(other.windows.length,1,'other dialog must still be open');
  const untouched=await host.observe({bundleID:appID,windowID:other.windows[0].windowID,maxElements:200});
  assert.equal(untouched.pid,second.pid);
  assert(untouched.elements.some(e=>e.role==='AXButton'&&e.actions.includes('press')));
  console.log(JSON.stringify({nativeAlert:true,observedMs,elementCount:observed.elements.length,windowID:target.windowID}));
  console.log('PASS: native NSAlert capture/AX identity and coordinates, live AX press callback, stale-window rejection, untouched second instance');
}

async function checkNativeDialog(first,target){
  const params={bundleID:appID,windowID:target.windowID};
  const started=performance.now();
  const observed=await host.observe({...params,maxElements:200});
  const observedMs=performance.now()-started;
  assert.equal(observed.pid,first.pid);
  assert(!observed.elements.some(e=>e.role==='AXWebArea'),'fixture must exercise a native-only window');
  console.log(JSON.stringify({nativeDialog:true,observedMs,elementCount:observed.elements.length}));
  assert(observed.elements.some(e=>e.role==='AXButton'&&e.actions.includes('press')),'native dialog has no actionable controls');
  assert(observedMs<4000,'native dialog waited for a WebArea it will never have');
  // Native panels do not expose a readable value/selection for every control.
  // Action effects are covered by the AppKit fixture and background-text mode.
  console.log('PASS: native Electron panel observation does not wait for a renderer tree');
}

async function checkBackgroundText(first,second,target){
  const statusTool=path.join(dir,'input-status');
  execFileSync('clang',[path.join(root,'electron/smoke/macos-input.m'),'-framework','AppKit','-framework','ApplicationServices','-framework','Carbon','-o',statusTool]);
  const status=()=>JSON.parse(execFileSync(statusTool,['status'],{encoding:'utf8'}));
  const params={bundleID:appID,windowID:target.windowID};
  if(lowBudget){
    const started=performance.now();
    const limited=await host.observe({...params,maxElements:1});
    assert(limited.truncated&&limited.elements.length===1,'one-node budget must report truncation');
    assert(performance.now()-started<4000,'caller-limited observation waited for inaccessible nodes');
  }
  const observed=await host.observe({...params,maxElements:200});
  assert.equal(observed.pid,first.pid,'first observation changed target process');
  assert(!observed.truncated,'fixture observation must include the complete small tree');
  const editor=observed.elements.find(e=>e.role==='AXTextField'&&e.value==='initial');
  assert(editor?.actions.includes('insert_text'),`fixture must expose plain text insertion: ${JSON.stringify({elementCount:observed.elements.length,roles:observed.elements.map(e=>e.role),textFields:observed.elements.filter(e=>e.role==='AXTextField').map(e=>({value:e.value,actions:e.actions,secure:e.secure}))})}`);
  if(delayedAX){
    const timing=JSON.parse(fs.readFileSync(path.join(dir,'first.ax-startup.json'),'utf8'));
    assert(!timing.error&&timing.endedAt-timing.startedAt>=400,'renderer delay was not exercised');
  }
  await host.act({...params,elementID:editor.elementID,action:'set_value',value:'a🙂中文z'});
  const other=await host.useApp({bundleID:params.bundleID,appPath,pid:second.pid});
  const before=status();assert(before.foregroundPID>0&&before.foregroundPID!==first.pid,'target must be in the background');
  const draft = observed.elements.find(e => e.role === 'AXTextArea' && e.actions.includes('paste'));
  assert(draft?.actions.includes('set_value'), 'rich draft must support a background write');
  const text = '后台测试草稿123';
  await host.act({...params, elementID: draft.elementID, action: 'set_value', value: text});
  const afterWrite = await host.observe({...params, maxElements: 200});
  const written = afterWrite.elements.find(e => e.elementID === draft.elementID);
  assert.equal(written?.value, '\u200b\n\n' + text + '\u200b\n', 'raw decorated draft and its reference must survive readback');
  let node = afterWrite.elements.find(e => e.role === 'AXStaticText' && [e.value, e.label].includes(text));
  assert(node, 'AX text inside the written editor must be present');
  for (let depth = 0; node && node !== written && depth < afterWrite.elements.length; depth++) {
    node = afterWrite.elements[node.parentIndex];
  }
  assert.equal(node, written, 'the written text must resolve to its promoted editor through parentIndex');
  const after = status();
  assert.equal(after.foregroundPID, before.foregroundPID, 'writing the rich draft changed foreground');
  assert.equal(after.clipboardChangeCount, before.clipboardChangeCount, 'writing the rich draft changed the clipboard');
  const insert=async value=>{
    try { await host.act({...params,elementID:editor.elementID,action:'insert_text',value}); }
    catch(error){
      const ax=await host.observe({...params,maxElements:200});
      console.error(JSON.stringify({stage:'insert_text failed',attemptedValue:value,actualValue:ax.elements.find(e=>e.elementID===editor.elementID)?.value,status:status()}));
      throw error;
    }
  };
  const check=async expected=>{
    const ax=await host.observe({...params,maxElements:200});
    assert.equal(ax.elements.find(e=>e.elementID===editor.elementID)?.value,expected);
    const current=status();
    assert.equal(current.foregroundPID,before.foregroundPID,'background editing changed foreground');
    assert.equal(current.clipboardChangeCount,before.clipboardChangeCount,'background editing changed clipboard');
  };
  await host.act({...params,elementID:editor.elementID,action:'select_text',value:'中文'});
  await insert('你好🙂');
  await check('a🙂你好🙂z');
  await insert('!');
  await check('a🙂你好🙂!z');
  await host.act({...params,elementID:editor.elementID,action:'select_text',value:'你好🙂!'});
  await insert('');
  await check('a🙂z');
  const secure=observed.elements.find(e=>e.secure);
  assert(secure);
  await assert.rejects(host.act({...params,elementID:secure.elementID,action:'insert_text',value:'blocked'}),e=>e.code==='computer_element_not_actionable'&&e.outcome==='not_started');
  const readonly=observed.elements.find(e=>e.role==='AXStaticText');assert(readonly);
  await assert.rejects(host.act({...params,elementID:readonly.elementID,action:'insert_text',value:'blocked'}),e=>e.code==='computer_element_not_actionable'&&e.outcome==='not_started');
  await check('a🙂z');
  const otherAX=await host.observe({bundleID:params.bundleID,windowID:other.windows[0].windowID,maxElements:200});
  assert(otherAX.elements.some(e=>e.role==='AXTextField'&&e.value==='initial'),'other process was edited');
  const events=fs.readFileSync(path.join(dir,'first.events.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert(events.some(e=>e.type==='input'&&e.trusted),'no trusted input effects');
  assert(!events.some(e=>e.type==='keydown'),'background edit injected keyboard events');
  const editButton = observed.elements.find(e => e.role === 'AXButton' && [e.label, e.description].includes('Edit draft'));
  const pressed = await host.act({...params, elementID: editButton.elementID, action:'press'});
  assert.equal(pressed.focusAfter?.appActive, status().foregroundPID === first.pid,
    'focus must report whether the target actually became foreground');
  console.log('PASS: background Unicode selection replacement, caret insertion, deletion, stable element IDs, secure/read-only rejection, unchanged foreground/clipboard/other process; no keyboard fallback');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
