// Run from gomoku-live so both interface-based and ordinary page interaction
// use the same explicitly selected real provider and isolated development home.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {webContents} = require('electron');

module.exports = async ({api, js, waitFor, check, screenshot, token, reportDir}) => {
  const q = JSON.stringify;
  const source = `import {useState} from 'react';
import {pudding,useWidgetState} from '@pudding/widget';
export default function App(){
  const [title,setTitle]=useState(''),[note,setNote]=useState(''),[confirmed,setConfirmed]=useState(false);
  const saved=useWidgetState();
  return <main style={{padding:32,color:'#222',background:'#fff',fontFamily:'sans-serif'}}>
    <h1>普通小组件验收表单</h1><p>请填写标题和备注，勾选确认，再保存。</p>
    <label>标题 <input name="title" aria-label="标题" value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <p><label>备注 <textarea name="note" aria-label="备注" value={note} onChange={e=>setNote(e.target.value)}/></label></p>
    <label><input type="checkbox" name="confirmed" aria-label="确认信息" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>确认信息</label>
    <p><button disabled={!title.trim()||!note.trim()||!confirmed} onClick={()=>void pudding.state.write({expectedVersion:pudding.state.read().version,data:{title,note,confirmed}})}>保存</button></p>
    <p role="status">{saved.data.title?'已保存：'+saved.data.title+'；'+saved.data.note:'尚未保存'}</p>
  </main>;
}`;
  let item = await api('/studio/items', 'POST', {kind:'widget',name:'普通小组件真实验收'});
  let draft = await api(`/studio/items/${item.id}/draft`, 'POST', {});
  for (const [file,content] of Object.entries({
    'widget.json':q({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),
    'src/App.tsx':source,
  })) draft = await api(`/studio/items/${item.id}/draft/file`, 'PUT', {path:file,content,expectedDraftHash:draft.draftHash});
  item = await api(`/studio/items/${item.id}/draft/commit`, 'POST', {expectedDraftHash:draft.draftHash,clientRequestID:randomUUID()});
  const built = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
  assert.equal(built.ok,true,q(built.diagnostics));
  item = await api(`/studio/items/${item.id}/activate`, 'POST', {expectedRevision:item.revision,revisionHash:item.headRevision});
  const session = await api('/sessions','POST',{
    title:'普通小组件真实会话',provider:process.env.PUDDING_GOMOKU_PROFILE,
    model:'deepseek-flash',
  });
  const mount = await api(`/sessions/${session.id}/studio/items/${item.id}/open`,'POST',{});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(session.id)},true);w.setWorkspaceActiveTab(${q(session.id)},${q('studio:'+mount.id)});await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{session:${q(session.id)}}});})()`);
  let page;
  await waitFor(async()=>{
    const id=await js(`document.querySelector('webview[data-session-id="${session.id}"][data-widget-ready="true"]')?.getWebContentsId()`);
    if(id)page=webContents.fromId(id);
    return page && await page.executeJavaScript("document.body.innerText.includes('尚未保存')");
  },'ordinary widget ready');
  const submission = {
    clientMessageID:randomUUID(),parts:[{type:'text',text:'这是普通小组件真实交互验收，请直接操作当前已打开的“普通小组件真实验收”。先调用 widget_targets，然后默认调用一次 widget_observe（不传 include），确认页面情况。这个小组件没有业务接口，请按工具说明按需获取控件，用页面工具填写标题“按需观察通过”、备注“真实会话填写”，勾选确认信息并保存。操作后仅读取页面文本确认保存成功，最后显式请求一次截图检查视觉结果，然后简短回复结果。不要读取源码或用其他途径修改页面，不需要向我确认。'}],
  };
  // Use the real desktop client so the turn carries X-Pudding-Runtime-ID.
  const turn = await js(`import('/src/api/client.ts').then(m=>m.submitMessage(${q(token)},${q(session.id)},${q(submission)}))`);
  await waitFor(async()=>{
    const current=await api(`/sessions/${session.id}/turns/${turn.turnID}`);
    assert.notEqual(current.status,'failed',q(current));
    return current.status==='completed';
  },'actual model operates ordinary widget',360000);
  const history=await api(`/sessions/${session.id}/messages`);
  fs.writeFileSync(path.join(reportDir,'widget-observe-live-session.json'),q({sessionID:session.id,model:session.model,messages:history.messages}),{mode:0o600});
  const parts=history.messages.flatMap(m=>m.parts||[]);
  const calls=parts.filter(p=>p.type==='tool_use');
  const results=parts.filter(p=>p.type==='tool_result'&&p.name==='widget_observe');
  assert.ok(calls.some(p=>p.name==='widget_type'));
  assert.ok(calls.some(p=>p.name==='widget_click'));
  assert.equal(calls.some(p=>p.name==='widget_invoke'),false);
  const observations=[];
  for(const result of results){
    assert.equal(result.ok,true,result.content);
    const call=calls.find(c=>c.id===result.id),value=JSON.parse(result.content);
    const include=call.args.include||['text','interfaces'];
    assert.equal(!!value.page?.elements,include.includes('controls'));
    assert.equal(value.interfaces!==undefined,include.includes('interfaces'));
    assert.equal(value.page?.text!==undefined,include.includes('text'));
    if(value.interfaces)assert.deepEqual(value.interfaces,[]);
    observations.push({include,bytes:Buffer.byteLength(result.content)});
  }
  assert.ok(calls.some(p=>p.name==='widget_observe'&&p.args.include===undefined));
  assert.ok(observations.some(o=>o.include.includes('controls')));
  assert.ok(observations.some(o=>q(o.include)===q(['text'])));
  assert.ok(observations.some(o=>o.include.includes('screenshot')));
  assert.match(await page.executeJavaScript('document.body.innerText'),/已保存：按需观察通过；真实会话填写/);
  await screenshot('widget-observe-live-complete');
  fs.writeFileSync(path.join(reportDir,'widget-observe-live-metrics.json'),q(observations));
  check('Actual model discovers a widget without interfaces, requests controls, fills and saves a form, verifies text and explicitly requests a screenshot');
};
