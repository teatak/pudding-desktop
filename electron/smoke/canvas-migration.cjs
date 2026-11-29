const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
module.exports = async ({api,js,waitFor,check,screenshot,token,sessionID,window,reportDir}) => {
  const items=(await api('/studio/items')).items;
  assert.equal(items.length,6);
  assert.equal((await api('/sessions/s/studio/mounts')).items.length,6);
  await js(`(async()=>{const {router}=await import('/src/main.tsx');const {createWidgetSourceTools}=await import('/src/mcp/widgetSourceTools.ts');window.__widgetTools=createWidgetSourceTools(${JSON.stringify(token)},router.options.context.queryClient);await router.navigate({to:'/',search:{view:'studio'}})})()`);
  await waitFor(()=>js(`Boolean(document.querySelector('[data-studio]'))`),'widgets page');
  assert.equal(await js(`document.body.innerText.includes('旧画布归档')`),false);
  const expected={markdown:'Bold content',table:'12.50',gallery:'Preserved image',timeline:'Preserved event',grid:'42',chart:'Revenue'};
  for (const widget of items) {
    assert.ok(widget.activeRevision);
    assert.equal(widget.activeRevision,widget.headRevision);
    const source=await api(`/studio/items/${widget.id}/revisions/${widget.headRevision}`);
    assert.ok(source.package.files['src/App.tsx']);
    const result=await js(`window.__widgetTools.find(t=>t.name==='widget_inspect').handler(${JSON.stringify({id:widget.id,revisionHash:widget.headRevision,_pudding_session_id:sessionID})})`);
    assert.ok(!result.isError,JSON.stringify(result));
    const inspected=JSON.parse(result.content.find(c=>c.type==='text').text);
    const image=result.content.find(c=>c.type==='image');
    assert.ok(image,JSON.stringify(inspected));
    assert.deepEqual(inspected.runtime.errors,[]);
    assert.equal(inspected.runtime.layout.horizontalOverflow,false);
    const png=Buffer.from(image.data,'base64');
    fs.writeFileSync(path.join(reportDir,widget.id+'.png'),png);
    const pixels=require('electron').nativeImage.createFromBuffer(png).toBitmap();
    const colors=new Set();for(let i=0;i<pixels.length;i+=4)colors.add(pixels.readUInt32LE(i));
    assert.ok(colors.size>20,'captured a blank compositor frame: '+widget.id);
    const text=JSON.stringify(inspected);
    assert.ok(text.includes(expected[widget.id.replace('legacy-','')]),text);
    check(`${widget.id}: migrated, built, mounted and inspected with screenshot`);
  }
  await screenshot('migrated-widget-list');
  window.webContents.reload();
  await waitFor(()=>js(`Boolean(document.querySelector('[data-studio]'))`),'widget list after reload');
  assert.equal((await api('/studio/items')).items.length,6);
  check('all six types survive migration and reload without archive entry');
};
