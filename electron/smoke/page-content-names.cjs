const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

// Disposable Core home + actual PageDetail/Crepe/rename menu, without a model.
module.exports = async ({api, js, waitFor, click, clickText, check, screenshot, window}) => {
  const q=JSON.stringify;
  const item=await api('/studio/items','POST',{kind:'page',name:'未命名 Page',nameFallback:'未命名 Page',body:''});
  const path=`/studio/items/${item.id}`, root=`[data-page="${item.id}"]`, editor=root+' .ProseMirror';
  const refresh=()=>js(`(async()=>{const{router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio']})})()`);
  await js(`(async()=>{const{router}=await import('/src/main.tsx');await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
  await waitFor(()=>js(`!!document.querySelector(${q(editor)})`),'empty editor');
  assert.equal(await js(`document.querySelector(${q(editor)}).querySelector('[data-page-title]')`),null);
  await click(editor);
  await window.webContents.insertText('第一段自动作为名称。');
  await waitFor(async()=> (await api(path)).name==='第一段自动作为名称。','paragraph name saved');
  const first=await api(path+'/content');
  assert.equal(first.body,'第一段自动作为名称。');
  check('empty Page edits only body and derives its name from the first paragraph');

  const write=async body=>{
    const current=await api(path+'/content');
    const saved=await api(path+'/content','PUT',{clientRequestID:randomUUID(),expectedHash:current.contentHash,body});
    await refresh(); return saved;
  };
  const heading=await write('# 正文标题\n\n正文内容\n');
  await waitFor(()=>js(`document.querySelector(${q(editor+' h1')})?.textContent==='正文标题'`),'ordinary heading');
  assert.equal((await api(path)).name,'正文标题');
  assert.equal(await js(`document.querySelectorAll(${q(editor+' h1')}).length`),1);
  check('a body heading supplies the display name without another title node');

  await click(root+' [data-editor-file-menu]');
  await clickText('重命名', '[role="menuitem"]');
  await waitFor(()=>js(`!!document.querySelector('[data-editor-name]')`),'rename input');
  await js(`(()=>{const input=document.querySelector('[data-editor-name]');input.focus();input.select()})()`);
  await window.webContents.insertText('固定文件名');
  await click('[role=dialog] button[type=submit]');
  await waitFor(async()=> (await api(path)).nameMode==='manual','manual naming');
  await write('# 新标题\n\n正文内容\n');
  assert.equal((await api(path)).name,'固定文件名');
  check('manual rename pins the name across later body writes');

  await click(root+' [data-editor-file-menu]');
  await clickText('名称跟随内容', '[role="menuitem"]');
  await waitFor(async()=> (await api(path)).name==='新标题','resume following content');
  await waitFor(()=>js(`document.querySelector(${q(editor+' h1')})?.textContent==='新标题'`),'updated heading');
  await js(`(()=>{const e=document.querySelector(${q(editor)}),h=e.querySelector('h1');e.focus();const range=document.createRange();range.selectNodeContents(h);const s=getSelection();s.removeAllRanges();s.addRange(range)})()`);
  await window.webContents.insertText('直接编辑标题');
  await waitFor(async()=> (await api(path)).name==='直接编辑标题','heading edit names page');
  assert.equal((await api(path+'/content')).structure.blocks[0].id,heading.structure.blocks[0].id);
  await click(root+' button[aria-label="撤销"]');
  await waitFor(async()=> (await api(path)).name==='新标题','undo restores derived name');
  check('resume-follow, direct heading editing and undo retain the stable heading identity');

  const current=await api(path+'/content');
  await api(path+'/content','PUT',{clientRequestID:randomUUID(),expectedHash:current.contentHash,restoreRevision:first.revisionID});
  await refresh();
  await waitFor(()=>js(`document.querySelector(${q(editor)}).textContent==='第一段自动作为名称。'`),'history restored');
  assert.equal((await api(path)).name,'第一段自动作为名称。');
  await screenshot('page-content-name-restored');
  check('history restoration updates an automatic name and preserves original body bytes');
};
