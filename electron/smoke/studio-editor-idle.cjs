// Full Studio regression: unchanged polling must not parse Markdown or update
// ProseMirror. Exercise real lease replies and completion expiry as well.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({api, js, waitFor, window, check, reportDir}) => {
  const q = JSON.stringify, pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const body = '**选择这段文字。**\n\nAI 目标段落。\n\n' + Array.from({length:160}, (_, i) =>
    `第 ${i} 段：小镇尽头有一家旧旅店，招牌褪了色。这里是用于验证静置性能的正文内容。`).join('\n\n');
  const item = await api('/studio/items', 'POST', {kind:'page', name:'空闲性能验证', body});
  const route = '/studio/items/' + item.id;
  const selector = `[data-page="${item.id}"] .pudding-crepe-content`;
  await js(`(async()=>{
    const {MarkdownSource}=await import('/src/components/markdown/crepe/markdownSource.ts');
    const {StudioEditor}=await import('/src/components/markdown/crepe/studioEditor.ts');
    const parse=MarkdownSource.prototype.parse;
    const create=StudioEditor.prototype.create, restoreViews=[];
    window.idleParses=0;window.idleTransactions=0;window.idleProbeAttached=false;
    MarkdownSource.prototype.parse=function(...args){window.idleParses++;return parse.apply(this,args)};
    StudioEditor.prototype.create=async function(...args){const result=await create.apply(this,args);const view=this.view;if(view?.dom.matches(${q(selector)})){const updateState=view.updateState;view.updateState=function(...args){window.idleTransactions++;return updateState.apply(this,args)};restoreViews.push(()=>{view.updateState=updateState});window.idleProbeAttached=true;}return result;};
    window.restoreIdleProbe=()=>{MarkdownSource.prototype.parse=parse;StudioEditor.prototype.create=create;restoreViews.forEach(restore=>restore())};
  })()`);
  const debug = window.webContents.debugger;
  debug.attach('1.3');
  await debug.sendCommand('Performance.enable');
  const samples = [];
  const quiet = async label => {
    await pause(1500); // Initial content, menus and network replies settle.
    await js(`window.idleParses=0;window.idleTransactions=0;`);
    const before = await debug.sendCommand('Performance.getMetrics');
    await pause(3200); // Span several unchanged edit-state poll replies.
    const after = await debug.sendCommand('Performance.getMetrics');
    const counts = await js(`({parses:window.idleParses,transactions:window.idleTransactions})`);
    const first = Object.fromEntries(before.metrics.map(m => [m.name, m.value]));
    const metrics = Object.fromEntries(after.metrics.filter(m => ['TaskDuration','ScriptDuration','LayoutCount'].includes(m.name)).map(m => [m.name, m.value-first[m.name]]));
    samples.push({label, ...counts, metrics});
    fs.writeFileSync(path.join(reportDir, 'editor-idle.json'), JSON.stringify(samples, null, 2));
    assert.equal(counts.parses, 0, label + ': idle polling must not parse the document for a closed diff');
    assert.equal(counts.transactions, 0, label + ': unchanged polling must not update the editor');
    check(label + ': no idle parsing or editor transactions');
  };
  try {
    await js(`(async()=>{const{router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio']});await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
    await waitFor(() => js(`!!document.querySelector(${q(selector)})`), 'Studio editor mounted');
    await waitFor(() => js('window.idleProbeAttached'), 'probe attached to the actual native view');
    assert.ok(await js('window.idleParses') > 0, 'probe observes initial Crepe parsing');
    await js(`window.idleTransactions=0;(()=>{const root=document.querySelector(${q(selector)});root.focus();const r=document.createRange();r.selectNodeContents(root.querySelector('strong'));getSelection().removeAllRanges();getSelection().addRange(r)})()`);
    await waitFor(() => js('window.idleTransactions>0'), 'native DOM selection proves the state-update probe is active');
    await js(`getSelection().collapseToEnd()`);
    await quiet('long document');
    await js(`(()=>{const root=document.querySelector(${q(selector)});root.focus();const r=document.createRange();r.selectNodeContents(root.querySelector('strong'));getSelection().removeAllRanges();getSelection().addRange(r)})()`);
    await quiet('selected text');
    const base = await api(route+'/content');
    const lease = await api(route+'/edit-operations', 'POST', {action:'begin',clientRequestID:'idle-begin',expectedHash:base.contentHash,target:'AI 目标段落。'});
    await waitFor(() => js(`!!document.querySelector('[data-edit-operation="${lease.operationID}"].pudding-ai-editing')`), 'poll still detects an active lease');
    await api(route+'/content', 'PUT', {clientRequestID:'idle-commit',operationID:lease.operationID,leaseToken:lease.leaseToken,replacement:'AI 已完成。'});
    await waitFor(() => js(`!!document.querySelector('[data-edit-operation="${lease.operationID}"].pudding-ai-completed')`), 'committed content and highlight arrive');
    await waitFor(() => js(`!document.querySelector('[data-edit-operation="${lease.operationID}"]')`), 'completion highlight expires without a changed poll reply');
    assert.ok((await api(route+'/content')).body.includes('AI 已完成。'));
    check('polling still receives AI edits and completion highlights expire');
    await quiet('completed edit');
    // The diff must still render on demand after deferring its serialization.
    await js(`(async()=>{const{usePageDrafts}=await import('/src/studio/page/drafts.ts');const{router}=await import('/src/main.tsx');const{studioKeys}=await import('/src/studio/client.ts');const base=router.options.context.queryClient.getQueryData(studioKeys.content(${q(item.id)}));usePageDrafts.setState(s=>({drafts:{...s.drafts,[${q(item.id)}]:{base,body:base.body+'\\n\\n本地改动',conflict:true}}}))})()`);
    await waitFor(() => js(`!!document.querySelector('[data-page-conflict]')`), 'conflict controls');
    await js(`document.querySelector('[data-page-conflict] button').click()`);
    await waitFor(() => js(`!!document.querySelector('[role=dialog]')?.textContent.includes('本地改动')`), 'diff renders when opened');
    assert.ok(await js('window.idleParses') >= 2, 'opened diff serializes both versions');
    check('deferred conflict diff still renders both versions');
  } finally {
    await js(`(async()=>{window.restoreIdleProbe();const{discardPageDraft}=await import('/src/studio/page/drafts.ts');discardPageDraft(${q(item.id)})})()`);
    debug.detach();
  }
};
