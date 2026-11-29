const { hubWidgetDirectory } = require("./hub-widget-source.cjs");
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {webContents, dialog, BrowserWindow} = require('electron');
module.exports = async ({api,js,waitFor,check,token,reportDir}) => {
  const q=JSON.stringify,hash=text=>createHash('sha256').update(text).digest('hex');
  const legacy=process.env.PUDDING_SMOKE_MUSIC_LEGACY_SDK==='1';
  const root=hubWidgetDirectory(process.env.PUDDING_HUB_DIR, "pocket-studio");
  const {icon,...metadata}=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
  const files={};
  function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    const file=path.join(dir,e.name);if(e.isDirectory())walk(file);else files[path.relative(path.join(root,'source'),file).split(path.sep).join('/')]=fs.readFileSync(file,'utf8');
  }}
  walk(path.join(root,'source'));
  const pkg=q({kind:'pudding.widget.source-package',schemaVersion:2,...metadata,source:{files},fileHashes:Object.fromEntries(Object.entries(files).map(([file,text])=>[file,hash(text)]))});
  let item=await api('/studio/items/install','POST',{packageJSON:pkg,packageHash:hash(pkg),registryURL:'https://test.invalid/widgets/registry.json',packageID:metadata.id,version:metadata.version,mode:'install',clientRequestID:randomUUID(),locale:'zh-CN'});
  const built=legacy
    ? await require('../test/helpers/legacy-widget-build.cjs').compileWithLegacySDK({revisionHash:item.headRevision,files})
    : await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
  assert.equal(built.ok,true,q(built.diagnostics));
  if(legacy){
    const {revisionHash,sdkVersion,compilerVersion,dependencyHash,ok}=built;
    await api(`/studio/items/${item.id}/build-receipts`,'POST',{revisionHash,sdkVersion,compilerVersion,dependencyHash,ok});
  }
  item=await api(`/studio/items/${item.id}/activate`,'POST',{expectedRevision:item.revision,revisionHash:item.headRevision});
  await api(`/studio/items/${item.id}/data`,'PUT',{revisionHash:item.activeRevision,expectedVersion:0,data:{unrelated:{preserve:true}}});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();${legacy?`router.options.context.queryClient.setQueryData(['widget-build',${q(item.id)},${q(item.headRevision)}],${q(built)});`:''}await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
  const selector=`webview[data-widget-ready="true"][data-session-id="library"][data-widget-guest^="${item.id}:"]`;
  await waitFor(()=>js(`!!document.querySelector(${q(selector)})`),'music file widget ready');
  const guest=webContents.fromId(await js(`document.querySelector(${q(selector)}).getWebContentsId()`));guest.setAudioMuted(true);
  const oldDialog=dialog.showSaveDialog;let savePath,saveCount=0,cancel=false,player,finishDialog,saveFailure;
  dialog.showSaveDialog=async(_owner,options)=>{
    saveCount++;assert.ok(options.defaultPath.startsWith('pocket-studio'));
    const failure=saveFailure,canceled=cancel;
    await new Promise(resolve=>{finishDialog=resolve;});finishDialog=null;
    if(failure)throw new Error(failure);
    return canceled?{canceled:true}:{canceled:false,filePath:savePath};
  };
  const read=()=>api(`/studio/items/${item.id}/data`);
  const fileLayout=()=>guest.executeJavaScript(`(()=>{const selectors=['.ps-console','.ps-top-bar','.ps-timeline-viewport','[data-music-action=import]','[data-music-action=project]','[data-music-action=wav]'];return Object.fromEntries(selectors.map(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return [selector,{x:r.x,y:r.y,width:r.width,height:r.height}]}));})()`);
  async function assertFileLayout(before){assert.deepEqual(await fileLayout(),before,'file progress and notifications must not change any console, toolbar, score or button bounds');}
  async function assertNoticeOverlay(){
    const notice=await guest.executeJavaScript(`(()=>{const e=document.querySelector('.ps-file-notice'),r=e.getBoundingClientRect(),text=e.querySelector('.ps-file-notice-text');return {position:getComputedStyle(e).position,x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight,textHeight:text.clientHeight,scrollHeight:text.scrollHeight}})()`);
    assert.equal(notice.position,'fixed');assert.ok(notice.x>=0&&notice.y>=0&&notice.right<=notice.width&&notice.bottom<=notice.height,q(notice));
    assert.ok(notice.textHeight<=128,q(notice));return notice;
  }
  async function beginExport(format){
    const before=await fileLayout();
    await guest.executeJavaScript(`document.querySelector('[data-music-action="${format}"]').click()`,true);
    await waitFor(()=>!!finishDialog,'native save dialog pending '+format,60000);
    await waitFor(()=>guest.executeJavaScript(`document.querySelector('[data-music-action="${format}"]').getAttribute('aria-busy')==='true'`),'export button shows progress');
    assert.equal(await guest.executeJavaScript("!!document.querySelector('.ps-file-notice')"),false,'progress never creates a notice row');
    await assertFileLayout(before);
    return {before,finish:finishDialog};
  }
  async function save(format,name){
    savePath=path.join(reportDir,name);
    const pending=await beginExport(format);pending.finish();
    await waitFor(()=>fs.existsSync(savePath),'native file saved '+format,60000);
    await waitFor(()=>guest.executeJavaScript(`!document.querySelector('[data-music-action="${format}"]').disabled`),'export completes '+format);
    await assertFileLayout(pending.before);await assertNoticeOverlay();
    return fs.readFileSync(savePath);
  }
  async function selectProject(content){
    await guest.executeJavaScript(`(()=>{const transfer=new DataTransfer();transfer.items.add(new File([${q(content)}],'roundtrip.pudding-music.json',{type:'application/json'}));const input=document.querySelector('[data-music-import-input]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`,true);
  }
  const importLayout=()=>guest.executeJavaScript(`(()=>{const r=document.querySelector('.ps-import-dialog').getBoundingClientRect(),timeline=document.querySelector('.ps-timeline-viewport').getBoundingClientRect();return {width:innerWidth,height:innerHeight,dialog:{x:r.x,y:r.y,width:r.width,height:r.height},timeline:{x:timeline.x,y:timeline.y,width:timeline.width,height:timeline.height},notice:document.querySelector('.ps-file-notice')?.textContent??null}})()`);
  async function importProject(content,version){
    await selectProject(content);
    await waitFor(()=>guest.executeJavaScript("document.querySelector('.ps-import-dialog').open"),'project summary confirmation');
    const before=await importLayout();
    await guest.executeJavaScript("document.querySelector('[data-music-confirm-import]').click()",true);
    await waitFor(async()=>(await read()).version===version,'import commits once');
    await waitFor(()=>guest.executeJavaScript("!document.querySelector('.ps-import-dialog').open"),'import modal closes');
    const after=await importLayout();
    assert.equal(after.notice,null,'successful import does not leave a notice row');
    for(const key of ['x','y','width'])assert.equal(after.timeline[key],before.timeline[key],'successful import keeps the score origin in place');
  }
  try {
    const initial=await read();
    const originalFrameStyle=await js(`document.querySelector(${q(selector)}).getAttribute('style')`);
    const initialViewport=await guest.executeJavaScript('({width:innerWidth,height:innerHeight})');
    cancel=true;
    for(const locale of ['zh-CN','zh-TW','en']){
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      await waitFor(()=>guest.executeJavaScript(`document.documentElement.lang===${q(locale)}`),'file progress locale '+locale);
      for(const [width,height] of [[320,360],[640,600],[1280,760]]){
        await js(`(()=>{const frame=document.querySelector(${q(selector)});frame.style.flex='none';frame.style.width='${width}px';frame.style.height='${height}px';})()`);
        await waitFor(()=>guest.executeJavaScript(`innerWidth===${width}&&innerHeight===${height}`),'file progress viewport');
        const pending=await beginExport('project');
        if(locale==='zh-CN'&&width===320)fs.writeFileSync(path.join(reportDir,'music-saving-progress.png'),(await guest.capturePage()).toPNG());
        pending.finish();
        await waitFor(()=>guest.executeJavaScript("!document.querySelector('[data-music-action=project]').disabled"),'cancel restores buttons');
        await assertFileLayout(pending.before);await assertNoticeOverlay();
        if(locale==='zh-CN'&&width===320)fs.writeFileSync(path.join(reportDir,'music-cancel-overlay.png'),(await guest.capturePage()).toPNG());
      }
    }
    cancel=false;
    await js(`document.querySelector(${q(selector)}).setAttribute('style',${q(originalFrameStyle||'')})`);
    await waitFor(()=>guest.executeJavaScript(`innerWidth===${initialViewport.width}&&innerHeight===${initialViewport.height}`),'restore file progress viewport');
    await js("import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))");
    await waitFor(()=>guest.executeJavaScript("document.documentElement.lang==='zh-CN'"),'restore file progress locale');
    const beforeDismiss=await fileLayout();
    await waitFor(()=>guest.executeJavaScript("!document.querySelector('.ps-file-notice')"),'status overlay dismisses automatically',5000);
    await assertFileLayout(beforeDismiss);assert.deepEqual(await read(),initial);
    check('Project progress stays inside unchanged export buttons; cancellation and auto-dismiss overlays keep every layout bound unchanged in three languages and three viewport sizes');
    const first=JSON.parse((await save('project','initial.pudding-music.json')).toString('utf8'));
    assert.equal(first.format,'pudding.pocket-studio');assert.equal(first.version,1);assert.equal(first.unrelated,undefined);
    assert.deepEqual(await read(),initial);
    const tracks=['marioLead','marioBass','kick','snare','hat','bass','epiano','lead'].map((instId,i)=>({trackKey:'track_'+i,instId,...(i===0?{volume:0.5}:{})}));
    const song={bpm:60,tracks,bars:Array.from({length:16},()=>({steps:Object.fromEntries(tracks.map(t=>[t.trackKey,Array(16).fill(false)])),pitches:Object.fromEntries(tracks.map(t=>[t.trackKey,Array(16).fill(null)])),durations:Object.fromEntries(tracks.map(t=>[t.trackKey,Array(16).fill(null)]))}))};
    tracks.forEach(track=>{song.bars[0].steps[track.trackKey][0]=true;song.bars[0].durations[track.trackKey][0]=2;});
    song.bars[15].steps.track_7[15]=true;song.bars[15].pitches.track_7[15]=440;song.bars[15].durations.track_7[15]=32;
    const project=q({format:'pudding.pocket-studio',version:1,song});
    await selectProject(project);
    await waitFor(()=>guest.executeJavaScript("document.querySelector('.ps-import-dialog').open"),'import preview opens');
    const frameStyle=await js(`document.querySelector(${q(selector)}).getAttribute('style')`),layouts=[];
    for(const locale of ['zh-CN','zh-TW','en']){
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      await waitFor(()=>guest.executeJavaScript(`document.documentElement.lang===${q(locale)}`),'import dialog locale '+locale);
      for(const [width,height] of [[320,360],[640,600],[1280,760]]){
        await js(`(()=>{const frame=document.querySelector(${q(selector)});frame.style.flex='none';frame.style.width='${width}px';frame.style.height='${height}px';})()`);
        await waitFor(()=>guest.executeJavaScript(`innerWidth===${width}&&innerHeight===${height}`),'import dialog viewport');
        const layout=await importLayout(),r=layout.dialog;
        layouts.push({locale,...layout});
        assert.ok(Math.abs(r.x+r.width/2-width/2)<=1,'import dialog centered horizontally: '+q(layout));
        assert.ok(Math.abs(r.y+r.height/2-height/2)<=1,'import dialog centered vertically: '+q(layout));
        assert.ok(r.x>=15&&r.y>=15&&r.width<=width-31&&r.height<=height-31,'dialog stays inside small viewports: '+q(layout));
        if(locale==='zh-CN'||locale==='en')fs.writeFileSync(path.join(reportDir,`music-import-${locale}-${width}.png`),(await guest.capturePage()).toPNG());
      }
    }
    fs.writeFileSync(path.join(reportDir,'music-import-layout.json'),q(layouts));
    await js(`document.querySelector(${q(selector)}).setAttribute('style',${q(frameStyle||'')})`);
    await waitFor(()=>guest.executeJavaScript(`innerWidth===${initialViewport.width}&&innerHeight===${initialViewport.height}`),'restore import dialog viewport');
    await js("import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))");
    await waitFor(()=>guest.executeJavaScript("document.documentElement.lang==='zh-CN'"),'restore import locale');
    check('Import confirmation stays centered and inside narrow, wide and short widget viewports in three languages');
    await guest.executeJavaScript("document.querySelector('.ps-import-dialog button').click()",true);
    assert.deepEqual(await read(),initial,'cancel leaves original song untouched');
    await importProject(project,2);
    assert.deepEqual((await read()).data.song,song);
    await guest.executeJavaScript("document.querySelectorAll('.ps-pad-btn')[1].click()",true);
    await waitFor(async()=>(await read()).version===3,'imported song is editable');
    assert.equal((await read()).data.song.bars[0].steps.track_0[1],true);
    const editedProject=(await save('project','edited.pudding-music.json')).toString('utf8');
    const edited=JSON.parse(editedProject).song;
    await guest.executeJavaScript("document.querySelector('.ps-bar-actions button:last-child').click()",true);
    await waitFor(async()=>(await read()).version===4,'clear current score');
    await importProject(editedProject,5);
    assert.deepEqual((await read()).data.song,edited,'exported project restores exact score');
    await guest.executeJavaScript("document.querySelectorAll('.ps-pad-btn')[2].click()",true);
    await waitFor(async()=>(await read()).version===6,'restored score remains editable');
    const beforeInvalid=await read();
    const beforeInvalidLayout=await fileLayout();
    const invalid=JSON.parse(editedProject);invalid.song.bars[0].pitches.track_0[0]=-440;
    await selectProject(q(invalid));
    await waitFor(()=>guest.executeJavaScript("!!document.querySelector('.ps-file-notice[role=alert]')"),'invalid project shows concise error');
    await assertFileLayout(beforeInvalidLayout);await assertNoticeOverlay();
    assert.deepEqual(await read(),beforeInvalid);assert.equal(await guest.executeJavaScript("document.querySelector('.ps-import-dialog').open"),false);
    check('Native project export round-trips through import confirmation, preserves unrelated data, supports further editing and rejects invalid files without writes');
    await guest.executeJavaScript("document.querySelector('.ps-btn-play').click()",true);
    await waitFor(()=>guest.executeJavaScript("Number(document.querySelector('.ps-console').dataset.playStep)>0"),'play imported song');
    if(legacy){
      const count=saveCount;
      for(const [locale,fragment] of [['zh-CN','升级 Pudding'],['zh-TW','升級 Pudding'],['en','Update Pudding']]){
        await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
        await waitFor(()=>guest.executeJavaScript(`document.documentElement.lang===${q(locale)}`),'legacy locale '+locale);
        const beforeHintLayout=await fileLayout();
        await guest.executeJavaScript("document.querySelector('[data-music-action=wav]').click()",true);
        await waitFor(()=>guest.executeJavaScript(`document.querySelector('.ps-file-notice[role=alert]')?.textContent.includes(${q(fragment)})`),'localized WAV upgrade hint');
        assert.equal(saveCount,count,'legacy WAV never opens a binary save dialog');
        assert.equal(await guest.executeJavaScript("document.querySelector('.ps-console').dataset.playing"),'true','legacy WAV hint does not stop playback');
        assert.deepEqual(await read(),beforeInvalid);
        await assertFileLayout(beforeHintLayout);await assertNoticeOverlay();
      }
      await guest.executeJavaScript("document.querySelectorAll('.ps-pad-btn')[3].click()",true);
      await waitFor(async()=>(await read()).version===7,'editing still works after unsupported WAV');
      const afterHint=JSON.parse((await save('project','after-upgrade-hint.pudding-music.json')).toString('utf8'));
      assert.equal(afterHint.song.bars[0].steps.track_0[3],true);
      assert.equal(await guest.executeJavaScript("document.querySelector('.ps-console').dataset.playing"),'true');
      await guest.executeJavaScript("document.querySelector('.ps-btn-play').click()",true);
      fs.writeFileSync(path.join(reportDir,'music-file-results.json'),q({version:metadata.version,legacySDK:true,saveCount,final:await read()}));
      check('Frozen text-only SDK compiles and opens Pocket Studio; import, export, editing and playback work; unsupported WAV shows an upgrade hint in three locales without a file request, data loss or playback interruption');
      return;
    }
    const wav=await save('wav','roundtrip.wav');
    assert.equal(wav.subarray(0,4).toString(),'RIFF');assert.equal(wav.subarray(8,12).toString(),'WAVE');
    assert.equal(wav.readUInt32LE(4),wav.length-8);assert.equal(wav.readUInt16LE(22),1);assert.equal(wav.readUInt32LE(24),44100);assert.equal(wav.readUInt16LE(34),16);
    assert.ok(wav.length>1024*1024,'binary export exceeds ordinary RPC limit');
    const duration=wav.readUInt32LE(40)/2/44100;assert.ok(Math.abs(duration-71.8)<0.01,'maximum-length final note is preserved');
    assert.equal(await guest.executeJavaScript("document.querySelector('.ps-console').dataset.playing"),'true','offline export does not stop live playback');
    assert.deepEqual(await read(),beforeInvalid,'exports never save song state');
    await guest.executeJavaScript("document.querySelector('.ps-btn-play').click()",true);
    const count=saveCount;cancel=true;
    const canceled=await beginExport('project');canceled.finish();
    await waitFor(()=>saveCount===count+1,'native save cancel');
    await waitFor(()=>guest.executeJavaScript("document.querySelector('.ps-file-notice')?.textContent.includes('取消')"),'cancel is reported without success');
    await assertFileLayout(canceled.before);await assertNoticeOverlay();
    assert.deepEqual(await read(),beforeInvalid);
    cancel=false;saveFailure='Export failure: '+('long message '.repeat(600));
    const failed=await beginExport('project');failed.finish();
    await waitFor(()=>guest.executeJavaScript("!document.querySelector('[data-music-action=project]').disabled&&!!document.querySelector('.ps-file-notice[role=alert]')"),'native export failure is reported');
    const longNotice=await assertNoticeOverlay();assert.ok(longNotice.scrollHeight>longNotice.textHeight,'long errors scroll inside a bounded overlay');
    await assertFileLayout(failed.before);assert.deepEqual(await read(),beforeInvalid);
    fs.writeFileSync(path.join(reportDir,'music-export-error.png'),(await guest.capturePage()).toPNG());
    await guest.executeJavaScript("document.querySelector('.ps-notice-dismiss').click()",true);
    await waitFor(()=>guest.executeJavaScript("!document.querySelector('.ps-file-notice')"),'error overlay dismisses');
    await assertFileLayout(failed.before);saveFailure=null;
    check('WAV progress, successful saves, invalid imports, cancellations, long export errors and dismissing errors never change console, toolbar, score or button geometry');
    player=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});player.webContents.setAudioMuted(true);
    await player.loadURL('data:text/html,<audio id="audio" controls></audio>');
    const decoded=await player.webContents.executeJavaScript(`(async()=>{const bytes=Uint8Array.from(atob(${q(wav.toString('base64'))}),c=>c.charCodeAt(0));const ctx=new AudioContext({sampleRate:44100});const buffer=await ctx.decodeAudioData(bytes.buffer.slice(0));let peak=0;for(const value of buffer.getChannelData(0))peak=Math.max(peak,Math.abs(value));const audio=document.querySelector('audio');audio.src=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));audio.muted=true;await audio.play();await ctx.close();return {duration:buffer.duration,sampleRate:buffer.sampleRate,channels:buffer.numberOfChannels,peak};})()`,true);
    assert.equal(decoded.channels,1);assert.equal(decoded.sampleRate,44100);assert.ok(Math.abs(decoded.duration-duration)<0.01);assert.ok(decoded.peak>0.1&&decoded.peak<1);
    await waitFor(()=>player.webContents.executeJavaScript("!document.querySelector('audio').paused&&document.querySelector('audio').currentTime>0.1"),'saved WAV actually plays in Chromium');
    const media=await player.webContents.executeJavaScript("(()=>{const audio=document.querySelector('audio');const value={duration:audio.duration,currentTime:audio.currentTime,readyState:audio.readyState};audio.pause();URL.revokeObjectURL(audio.src);return value;})()");
    fs.writeFileSync(path.join(reportDir,'music-file-results.json'),q({version:metadata.version,projectBytes:Buffer.byteLength(editedProject),wavBytes:wav.length,duration,decoded,media,saveCount,final:await read()}));
    check('44.1 kHz PCM16 WAV preserves long-note tails, stays within file limits, decodes with nonzero unclipped samples and plays in a real Chromium audio element; save cancellation leaves the score intact');
  } finally {dialog.showSaveDialog=oldDialog;player?.destroy();}
};
