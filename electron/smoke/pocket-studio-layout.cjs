const { hubWidgetDirectory } = require("./hub-widget-source.cjs");
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {webContents} = require('electron');
module.exports = async ({api,js,waitFor,check,token,reportDir,window}) => {
  const q=JSON.stringify,hash=text=>createHash('sha256').update(text).digest('hex');
  const root=hubWidgetDirectory(process.env.PUDDING_HUB_DIR, "pocket-studio");
  const {icon,...metadata}=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
  const files={};
  function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    const file=path.join(dir,e.name);if(e.isDirectory())walk(file);else files[path.relative(path.join(root,'source'),file).split(path.sep).join('/')]=fs.readFileSync(file,'utf8');
  }}
  walk(path.join(root,'source'));
  const pkg=q({kind:'pudding.widget.source-package',schemaVersion:2,...metadata,source:{files},fileHashes:Object.fromEntries(Object.entries(files).map(([file,text])=>[file,hash(text)]))});
  let item=await api('/studio/items/install','POST',{packageJSON:pkg,packageHash:hash(pkg),registryURL:'https://test.invalid/widgets/registry.json',packageID:metadata.id,version:metadata.version,mode:'install',clientRequestID:randomUUID(),locale:'zh-CN'});
  const built=await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
  assert.equal(built.ok,true,q(built.diagnostics));
  item=await api(`/studio/items/${item.id}/activate`,'POST',{expectedRevision:item.revision,revisionHash:item.headRevision});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
  const selector=`webview[data-widget-ready="true"][data-session-id="library"][data-widget-guest^="${item.id}:"]`;
  await waitFor(()=>js(`!!document.querySelector(${q(selector)})`),'music widget ready in Studio');
  const guest=webContents.fromId(await js(`document.querySelector(${q(selector)}).getWebContentsId()`));
  guest.setAudioMuted(true);
  const original=window.getBounds(),results=[];
  window.setSize(1800,950);
  const read=()=>api(`/studio/items/${item.id}/data`);
  async function click(selector){
    const point=await guest.executeJavaScript(`(()=>{const r=document.querySelector(${q(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    guest.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
    guest.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
  }
  const measure=()=>guest.executeJavaScript(`(()=>{
    const header=document.querySelector('.ps-top-bar'),title=document.querySelector('.ps-brand-title');
    const controls=[...header.querySelectorAll('.ps-btn-pill,.ps-btn-play,.ps-tempo-pill')].filter(e=>e.checkVisibility()).map(e=>{const r=e.getBoundingClientRect();return {text:e.textContent.trim(),x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth,whiteSpace:getComputedStyle(e).whiteSpace};});
    const tracks=[...document.querySelectorAll('.ps-row-name-text')].map(e=>{const style=getComputedStyle(e);return {name:e.textContent,title:e.title,width:e.clientWidth,scrollWidth:e.scrollWidth,height:e.getBoundingClientRect().height,ellipsis:style.textOverflow,overflow:style.overflow,whiteSpace:style.whiteSpace};});
    const preset=document.querySelector('.ps-preset-menu');
    return {width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth+1,headerHeight:header.getBoundingClientRect().height,titleHeight:title.getBoundingClientRect().height,titleWhiteSpace:getComputedStyle(title).whiteSpace,controls,tracks,preset:{label:preset.querySelector('summary').textContent.trim(),open:preset.open,options:[...preset.querySelectorAll('[data-preset]')].map(button=>({name:button.dataset.preset,label:button.textContent,tag:button.tagName}))}};
  })()`);
  try {
    for(const locale of ['zh-CN','zh-TW','en']){
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      await waitFor(()=>guest.executeJavaScript(`document.documentElement.lang===${q(locale)}`),'locale '+locale);
      for(const width of [320,640,900,1280]){
        await js(`(()=>{const frame=document.querySelector(${q(selector)});frame.style.flex='none';frame.style.width='${width}px';frame.style.height='760px';})()`);
        await waitFor(()=>guest.executeJavaScript(`Math.abs(innerWidth-${width})<2`),'guest width '+width);
        const layout=await measure();
        assert.equal(layout.overflow,false,q(layout));
        assert.ok(layout.titleHeight<=24,q(layout));
        assert.ok(layout.controls.length>=8);
        assert.equal(layout.preset.open,false);
        assert.equal(layout.preset.label,{'zh-CN':'预设曲目','zh-TW':'預設曲目',en:'Presets'}[locale]);
        assert.deepEqual(layout.preset.options.map(option=>option.name),['mario','donkeyKong','oriental','lofi']);
        assert.ok(layout.preset.options.every(option=>option.tag==='BUTTON'&&!/\p{Extended_Pictographic}/u.test(option.label)),'preset menu uses action buttons with text labels without emoji');
        assert.ok(layout.tracks.some(track=>track.scrollWidth>track.width),'long track names actually overflow');
        for(const track of layout.tracks){
          assert.equal(track.title,track.name,'hover title preserves the complete localized name');
          assert.equal(track.ellipsis,'ellipsis');
          assert.equal(track.overflow,'hidden');
          assert.equal(track.whiteSpace,'nowrap');
          assert.ok(track.width>0&&track.height<=20,q(track));
        }
        for(const control of layout.controls){
          assert.ok(control.height<=44,q({locale,width,control}));
          assert.ok(control.x>=0&&control.right<=width+1,q({locale,width,control}));
          assert.ok(control.scrollWidth<=control.clientWidth+1,q({locale,width,control}));
        }
        for(let a=0;a<layout.controls.length;a++)for(let b=a+1;b<layout.controls.length;b++){
          const x=layout.controls[a],y=layout.controls[b];
          const overlap=Math.min(x.right,y.right)-Math.max(x.x,y.x)>1&&Math.min(x.y+x.height,y.y+y.height)-Math.max(x.y,y.y)>1;
          assert.equal(overlap,false,q({locale,width,x,y}));
        }
        results.push({locale,...layout});
        if(width===640||width===320)fs.writeFileSync(path.join(reportDir,`music-toolbar-${locale}-${width}.png`),(await guest.capturePage()).toPNG());
        await click('.ps-preset-menu summary');
        await waitFor(()=>guest.executeJavaScript("document.querySelector('.ps-preset-menu').open"),'preset menu opens');
        const expanded=await measure();
        assert.equal(expanded.headerHeight,layout.headerHeight,'expanded menu floats above the score without resizing the header');
        for(const control of expanded.controls){
          assert.ok(control.x>=0&&control.right<=width+1&&control.height<=44,q({locale,width,control}));
        }
        if(width===320)fs.writeFileSync(path.join(reportDir,`music-presets-${locale}-${width}.png`),(await guest.capturePage()).toPNG());
        await guest.executeJavaScript("document.querySelector('.ps-preset-menu [data-preset]').focus()");
        guest.sendInputEvent({type:'keyDown',keyCode:'Escape'});guest.sendInputEvent({type:'keyUp',keyCode:'Escape'});
        await waitFor(()=>guest.executeJavaScript("!document.querySelector('.ps-preset-menu').open"),'Escape dismisses presets');
      }
    }
    await js(`document.querySelector(${q(selector)}).style.width='320px'`);
    await waitFor(()=>guest.executeJavaScript('innerWidth===320'),'compact preset picker width');
    const headerHeight=(await measure()).headerHeight;
    for(const [presetName,bpm] of [['donkeyKong',136],['mario',128],['oriental',96],['lofi',85],['mario',128]]){
      const before=await read();
      await click('.ps-preset-menu summary');
      await waitFor(()=>guest.executeJavaScript("document.querySelector('.ps-preset-menu').open"),'preset menu opens for action');
      await click(`[data-preset="${presetName}"]`);
      await waitFor(async()=>(await read()).version===before.version+1,'preset saved '+presetName);
      const saved=await read();
      assert.equal(saved.data.song.bpm,bpm);
      await waitFor(()=>guest.executeJavaScript("!document.querySelector('[data-preset]').disabled"),'preset ready');
      const layout=await measure();
      assert.equal(layout.preset.open,false,'preset menu closes after clicking an action');
      assert.equal(layout.headerHeight,headerHeight,'changing a preset does not resize the toolbar');
    }
    await guest.executeJavaScript("document.querySelector('.ps-tempo-step-btn:last-child').click()",true);
    await waitFor(async()=>(await read()).data.song.bpm===133,'edit current preset');
    await waitFor(()=>guest.executeJavaScript("!document.querySelector('[data-preset]').disabled"),'edit completes');
    const beforeReload=await read();
    await click('.ps-preset-menu summary');
    await waitFor(()=>guest.executeJavaScript("document.querySelector('.ps-preset-menu').open"),'reopen same preset');
    await click('[data-preset="mario"]');
    await waitFor(async()=>(await read()).version===beforeReload.version+1,'same preset reloads on every click');
    assert.equal((await read()).data.song.bpm,128);
    await click('.ps-preset-menu summary');
    await waitFor(()=>guest.executeJavaScript("document.querySelector('.ps-preset-menu').open"),'open for outside click');
    await click('.ps-brand-title');
    await waitFor(()=>guest.executeJavaScript("!document.querySelector('.ps-preset-menu').open"),'outside click dismisses presets');
    check('Four preset buttons share one localized menu without emoji; each click loads the song, including reloading the same preset after edits; Escape and outside click dismiss the menu without resizing the toolbar');
    await guest.executeJavaScript("document.querySelector('.ps-btn-play').click()",true);
    await waitFor(()=>guest.executeJavaScript("Number(document.querySelector('.ps-console')?.dataset.playStep)>1"),'music starts');
    for(const width of [640,320,1280]){
      await js(`document.querySelector(${q(selector)}).style.width='${width}px'`);
      await waitFor(()=>guest.executeJavaScript(`innerWidth===${width}`),'playing width '+width);
      assert.equal(await guest.executeJavaScript("document.querySelector('.ps-console').dataset.playing"),'true');
    }
    await guest.executeJavaScript("document.querySelector('.ps-btn-play').click()",true);
    fs.writeFileSync(path.join(reportDir,'music-toolbar-layout.json'),q(results));
    check('Studio music toolbar wraps at 320/640/900/1280px in three locales; track names truncate with ellipses and preserve full hover titles; resizing preserves playback');
  } finally {window.setBounds(original);}
};
