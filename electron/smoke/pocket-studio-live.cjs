const { hubWidgetDirectory } = require("./hub-widget-source.cjs");
// Real DeepSeek Flash acceptance. Only the selected profile is copied into the
// disposable desktop home; no user song or installed application is modified.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID, createHash} = require('node:crypto');
const {webContents} = require('electron');
module.exports = async ({api,js,waitFor,check,screenshot,token,reportDir}) => {
  const q = JSON.stringify, hash = value => createHash('sha256').update(value).digest('hex');
  const root = hubWidgetDirectory(process.env.PUDDING_HUB_DIR, "pocket-studio");
  const manifest = JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
  const files = {};
  function walk(dir) { for (const e of fs.readdirSync(dir,{withFileTypes:true})) {
    const file=path.join(dir,e.name);
    if(e.isDirectory()) walk(file); else files[path.relative(path.join(root,'source'),file).split(path.sep).join('/')]=fs.readFileSync(file,'utf8');
  } }
  walk(path.join(root,'source'));
  const {icon,...metadata}=manifest;
  const pkg={kind:'pudding.widget.source-package',schemaVersion:2,...metadata,source:{files},fileHashes:Object.fromEntries(Object.entries(files).map(([file,text])=>[file,hash(text)]))};
  const raw=q(pkg);
  let item=await api('/studio/items/install','POST',{packageJSON:raw,packageHash:hash(raw),registryURL:'https://teatak.github.io/pudding-hub/widgets/registry.json',packageID:pkg.id,version:pkg.version,mode:'install',clientRequestID:randomUUID(),locale:'zh-CN'});
  const built=await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
  assert.equal(built.ok,true,q(built.diagnostics));
  item=await api(`/studio/items/${item.id}/activate`,'POST',{expectedRevision:item.revision,revisionHash:item.headRevision});
  const tracks=[{trackKey:'t_kick',instId:'kick'},{trackKey:'t_lead',instId:'lead'}];
  const song={bpm:120,tracks,bars:Array.from({length:8},()=>({steps:Object.fromEntries(tracks.map(t=>[t.trackKey,Array(16).fill(false)]))}))};
  await api(`/studio/items/${item.id}/data`,'PUT',{revisionHash:item.activeRevision,expectedVersion:0,data:{song,unrelated:{preserve:true}}});
  const session=await api('/sessions','POST',{title:'音乐工坊真实验收',provider:process.env.PUDDING_MUSIC_PROFILE,model:'deepseek-flash'});
  const mount=await api(`/sessions/${session.id}/studio/items/${item.id}/open`,'POST',{});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(session.id)},true);w.setWorkspaceActiveTab(${q(session.id)},${q('studio:'+mount.id)});await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{session:${q(session.id)}}});})()`);
  let page;
  await waitFor(async()=>{const id=await js(`document.querySelector('webview[data-session-id="${session.id}"][data-widget-ready="true"]')?.getWebContentsId()`);if(id)page=webContents.fromId(id);return page&&await page.executeJavaScript("!!document.querySelector('.ps-console')");},'actual music widget ready');
  page.setAudioMuted(true); // Exercise Web Audio without playing test music aloud.
  const navigation=[];page.on('did-navigate',(_e,url)=>navigation.push(url));
  const initialOrigin=await page.executeJavaScript('performance.timeOrigin');
  const messages=[];
  async function turn(text,label) {
    console.info('[pocket-studio-live]',label);
    const result=await js(`import('/src/api/client.ts').then(m=>m.submitMessage(${q(token)},${q(session.id)},${q({clientMessageID:randomUUID(),parts:[{type:'text',text}]})}))`);
    await waitFor(async()=>{const current=await api(`/sessions/${session.id}/turns/${result.turnID}`);assert.notEqual(current.status,'failed',q(current));assert.notEqual(current.status,'cancelled',q(current));return current.status==='completed';},label,360000);
    const history=await api(`/sessions/${session.id}/messages`);messages.splice(0,messages.length,...history.messages);
    fs.writeFileSync(path.join(reportDir,'pocket-studio-live-session.json'),q({sessionID:session.id,model:'deepseek-flash',messages}),{mode:0o600});
  }
  const instruction='这是音乐工坊真实接口验收。直接使用当前小组件的 widget_targets / widget_observe / widget_invoke，不编辑源码，不通过其他工具修改存储，不要求确认。小节和格子的接口索引从0开始。成功回执只含changes是正常的。';
  await turn(instruction+'先 getSong 读取概要，确认已有8小节和t_kick、t_lead两轨。构造一次 editSong 批量：第1小节t_kick第1格和第5格启用（duration:1）；第1小节t_lead第9格启用，pitch:440,duration:2；然后copyBar从第1小节复制到第2小节。先对这批动作 dryRun:true，随后以同样动作正式提交，带上之前读到的 expectedStorageVersion。最后getSong仅查询barIndices:[0,1],trackKeys:["t_lead"]核对两小节都写入440Hz。不要播放或暂停，简短报告。','DeepSeek dry-run, atomic composition and scoped reading');
  const first=await api(`/studio/items/${item.id}/data`);
  assert.equal(first.version,2,'dry-run does not commit; the batch commits once');
  assert.equal(first.data.song.bars[0].pitches.t_lead[8],440);
  assert.deepEqual(first.data.song.bars[0],first.data.song.bars[1]);
  assert.deepEqual(first.data.unrelated,{preserve:true});
  check('DeepSeek Flash previews and commits one atomic batch with selected reads and compact receipts');
  await page.executeJavaScript(`window.__musicScheduled=0;for(const name of ['createOscillator','createBufferSource']){const original=AudioContext.prototype[name];AudioContext.prototype[name]=function(...args){window.__musicScheduled++;return original.apply(this,args);};}document.querySelector('.ps-btn-play').click()`,true);
  await waitFor(()=>page.executeJavaScript("document.querySelector('.ps-console')?.dataset.playing==='true'&&Number(document.querySelector('.ps-console')?.dataset.playStep)>1"),'music starts and advances');
  const playbackSamples=[],sampleErrors=[];
  const timer=setInterval(()=>{page.executeJavaScript("({playing:document.querySelector('.ps-console')?.dataset.playing,step:Number(document.querySelector('.ps-console')?.dataset.playStep),scheduled:window.__musicScheduled,timeOrigin:performance.timeOrigin})").then(v=>playbackSamples.push(v),e=>sampleErrors.push(String(e)));},200);
  try {
    await turn(instruction+'音乐现在正在播放。本轮禁止调用play或pause。先getPlaybackStatus确认；用一次editSong原子提交：第3小节t_kick第1格启用；第3小节t_lead第5格启用pitch:523.25,duration:4；copyBar把第3小节复制到第4小节；setBpm为110；addBar并copyFrom:3追加一个小节。最后getPlaybackStatus确认仍在播放，getSong仅查barIndices:[2,3],trackKeys:["t_lead"]确认523.25Hz和时值4。简短报告。','DeepSeek edits notes, tempo and bar count during playback');
  } finally {clearInterval(timer);}
  const second=await api(`/studio/items/${item.id}/data`);
  assert.equal(second.version,3,'all five actions commit once');
  assert.equal(second.data.song.bars.length,9);assert.equal(second.data.song.bpm,110);
  assert.equal(second.data.song.bars[2].pitches.t_lead[4],523.25);
  assert.equal(second.data.song.bars[3].durations.t_lead[4],4);
  assert.equal(sampleErrors.length,0);
  assert.ok(playbackSamples.length>5);
  assert.ok(playbackSamples.every(s=>s.playing==='true'&&s.timeOrigin===initialOrigin),'editing never stops or reloads the player');
  assert.ok(new Set(playbackSamples.map(s=>s.step)).size>5,'playhead keeps advancing');
  assert.ok(playbackSamples.at(-1).scheduled>playbackSamples[0].scheduled,'Web Audio continues scheduling actual sounds');
  assert.deepEqual(navigation,[]);
  check('Real playback keeps advancing and scheduling audio through model note, BPM and bar edits without reload');
  // Check the human editor too: the second cell in the first track is empty.
  await page.executeJavaScript("document.querySelectorAll('.ps-pad-btn')[1].click()",true);
  await waitFor(async()=>{const saved=await api(`/studio/items/${item.id}/data`);return saved.version===4&&saved.data.song.bars[0].steps.t_kick[1]===true;},'human edit persists while playing');
  assert.equal(await page.executeJavaScript("document.querySelector('.ps-console').dataset.playing"),'true');
  await screenshot('pocket-studio-playing');
  await page.executeJavaScript("document.querySelector('.ps-btn-play').click()",true);
  await turn(instruction+'只做校验验收，以下请求应该报错，请逐个尝试但不要修正后重试，也不要做任何成功写入：1，editSong含两个action，先setBpm:100，再setStep，barIndex:15,trackKey:"t_lead",stepIndex:0,enabled:true（当前只有9小节，应整批拒绝）；2，setStep barIndex:0,trackKey:"missing_track",stepIndex:0,enabled:true；3，setTrackPattern barIndex:0,trackKey:"t_lead",steps为16个true，pitches为16个-440（非法频率）；4，copyBar fromBar:0,toBar:15；5，setBpm bpm:100,expectedStorageVersion:0（版本过期）。最后getSong读概要，确认仍9小节、BPM110，没有任何写入成功。简短报告。','DeepSeek verifies atomic rejection, references, pitch and stale version errors');
  const final=await api(`/studio/items/${item.id}/data`);
  assert.equal(final.version,4);assert.equal(final.data.song.bpm,110);
  assert.deepEqual(final.data.unrelated,{preserve:true});
  const parts=messages.flatMap(m=>m.parts||[]), calls=parts.filter(p=>p.type==='tool_use');
  const receipts=[];
  for(const result of parts.filter(p=>p.type==='tool_result'&&p.name==='widget_invoke')) {
    const call=calls.find(c=>c.id===result.id);if(!call)continue;
    const value=result.ok?JSON.parse(result.content).result:null;
    receipts.push({name:call.args.name,ok:result.ok,bytes:Buffer.byteLength(result.content),dryRun:call.args.input?.dryRun,actions:call.args.input?.actions?.map(action=>action.action)});
    const invalidPitches = call.args.input?.pitches || call.args.input?.actions?.find(action=>action.action==='setTrackPattern')?.pitches;
    if(!result.ok&&invalidPitches?.some(value=>value<20)) {
      const error=JSON.parse(result.content).error;
      assert.match(error.message,/pitches\[0–15\]/);
      assert.match(error.message,/20–10000/);
      assert.ok(error.message.length<150);
      assert.doesNotMatch(error.message,/too_small|"path"|"code"/);
    }
    if(result.ok&&['editSong','setStep','copyBar','setBpm','setTrackPattern'].includes(call.args.name)) {
      assert.equal(value.song,undefined);assert.equal(value.bars,undefined);
      assert.ok(Array.isArray(value.changes));assert.ok(Buffer.byteLength(result.content)<2000);
    }
    if(result.ok&&call.args.name==='getSong'&&!call.args.input?.includePatterns&&!call.args.input?.barIndices&&!call.args.input?.trackKeys)assert.equal(value.bars,undefined);
  }
  assert.ok(receipts.some(r=>r.name==='editSong'&&r.dryRun&&r.ok));
  assert.ok(receipts.filter(r=>r.name==='editSong'&&r.ok&&!r.dryRun).length===2);
  for(const name of ['editSong','setStep','setTrackPattern','copyBar','setBpm'])assert.ok(receipts.some(r=>!r.ok&&(r.name===name||r.actions?.includes(name))),name+' rejects invalid request');
  fs.writeFileSync(path.join(reportDir,'pocket-studio-live-metrics.json'),q({model:'deepseek-flash',version:pkg.version,receipts,playbackSamples,sampleErrors,navigation,final}),{mode:0o600});
  page.reload();
  await waitFor(()=>page.executeJavaScript("document.querySelectorAll('.ps-track-row').length>0||!!document.querySelector('.ps-console')"),'reloaded music widget ready');
  assert.deepEqual((await api(`/studio/items/${item.id}/data`)).data,final.data);
  await screenshot('pocket-studio-complete');
  check('Invalid batches, missing tracks, illegal pitches, copy ranges and stale versions reject without writes; human edits and saved song survive reload');
};
