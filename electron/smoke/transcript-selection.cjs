const assert = require('node:assert/strict');

module.exports = async ({api, js, waitFor, click, input, check, screenshot, window, sessionID, secondaryID}) => {
  const q = JSON.stringify;
  const main = '[data-chat-pane-role=primary]';
  const paint = () => js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  await api('/providers','POST',{
    id:'mock',displayName:'Conversation mock',protocol:'openai-compatible',
    baseURL:'http://127.0.0.1:1/v1',apiKey:'fixture',models:[{id:'mock',contextWindow:32000,limits:{maxOutputTokens:2048}}],
  });

  // Quote part of a real mock reply while both panes have unsent text.
  const phrase = '保持两个会话的草稿独立';
  await api(`/sessions/${secondaryID}/submit`,'POST',{clientMessageID:'quote',parts:[{type:'text',text:`分屏时，${phrase}。`}]});
  await waitFor(async () => (await api(`/sessions/${secondaryID}/turns`)).turns[0]?.status === 'completed','mock reply');
  window.setContentSize(1600,1000);
  window.showInactive();
  window.webContents.focus();
  await js(`import('/src/main.tsx').then(async ({router})=>{
    await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});
    await router.navigate({to:'/',search:{session:${q(sessionID)},split:${q(secondaryID)}}});
  })`);
  const split = '[data-chat-pane-role=split]';
  const reply = split+' [data-transcript-message-role=assistant]';
  const action = split+' [data-transcript-selection-action]';
  const card = '[data-composer-attachments] [data-studio-reference]';
  await waitFor(()=>js(`document.querySelector('${reply}')?.textContent.includes(${q(phrase)})`),'split reply rendered');
  // Start from equal panes even when the split was initially collapsed.
  await js(`document.querySelector('[role="separator"][aria-orientation="horizontal"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  await waitFor(()=>js(`(() => {
    const el=document.querySelector('${split} textarea'), r=el.getBoundingClientRect();
    return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
  })()`),'split composer reachable');
  await input(main+' textarea','保留原来的草稿');
  await input(split+' textarea','这段话是什么意思？');
  const textRects = async (container, text) => {
    await paint();
    return js(`(() => {
      const walker = document.createTreeWalker(document.querySelector('${container}'), NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode, start = node.data.indexOf(${q(text)});
        if (start < 0) continue;
        const range = document.createRange();
        range.setStart(node,start);
        range.setEnd(node,start+${text.length});
        const rects = Array.from(range.getClientRects());
        return [rects[0].toJSON(), rects.at(-1).toJSON()];
      }
    })()`);
  };
  const zoom = window.webContents.getZoomFactor();
  const point = (rect,x) => ({x:Math.round(x*zoom),y:Math.round((rect.top+rect.height/2)*zoom)});
  const dragText = async (container, text) => {
    const [first, last] = await textRects(container,text);
    const end = point(last,last.right-1);
    window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point(first,first.left+1)});
    await paint();
    window.webContents.sendInputEvent({type:'mouseMove',button:'left',modifiers:['leftButtonDown'],...end});
    await paint();
    window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...end});
    await paint();
    assert.equal(await js('getSelection().toString()'),text);
  };
  const shortcut = () => {
    for (const type of ['keyDown','keyUp']) window.webContents.sendInputEvent({type,keyCode:'L',modifiers:[process.platform==='darwin'?'meta':'control']});
  };
  const select = async () => {
    await dragText(reply,phrase);
    await waitFor(()=>js(`!!document.querySelector('${action}')`),'selection action in split');
  };
  const userMessage = split+' [data-transcript-message-role=user]';
  await dragText(userMessage,'独立');
  await waitFor(()=>js(`!!document.querySelector('${action}')`),'quote action at the right edge');
  const label = await js(`import('/src/i18n/index.ts').then(m=>m.translate('project.browserReferenceSelectionShort'))`);
  const [start, end] = await textRects(action,label);
  assert.equal(start.top,end.top,'quote action label stays on one line at the right edge');
  await screenshot('transcript-selection-right-edge');
  await dragText(userMessage,phrase);
  await waitFor(()=>js(`!!document.querySelector('${action}')`),'user message is quotable');
  await select();
  await screenshot('transcript-selection');
  await click(action);
  await waitFor(()=>js(`document.activeElement.matches('${split} [data-composer-text-input]')`),'quote focuses the split composer');
  assert.equal(await js(`document.querySelector('${split} ${card}').title`),phrase);
  await screenshot('transcript-quote');
  await select();
  shortcut();
  await waitFor(()=>js(`!document.querySelector('${action}') && document.activeElement.matches('${split} [data-composer-text-input]')`),'quote shortcut');
  assert.equal(await js(`document.querySelectorAll('${card}').length`),1);
  assert.equal(await js(`document.querySelector('${main} textarea').value`),'保留原来的草稿');
  assert.equal(await js(`document.querySelector('${split} textarea').value`),'这段话是什么意思？');
  await click(split+' '+card+' button');
  assert.equal(await js(`document.querySelectorAll('${card}').length`),0);
  check('click and shortcut quote only the selected text in its own split draft without duplicates');

  await select();
  await click(action);
  assert.equal((await api(`/sessions/${secondaryID}/turns`)).turns.length,1,'adding a quote never sends');
  await click(split+' button[type=submit]');
  const sent = split+' [data-transcript-message-role=user] [data-studio-reference]';
  await waitFor(()=>js(`document.querySelector('${sent}')?.title===${q(phrase)}`),'quote in the sent message');
  // The pending message can appear in the transcript before the daemon saves it.
  let followup;
  await waitFor(async () => {
    const {messages} = await api(`/sessions/${secondaryID}/messages`);
    followup = messages.find(message=>message.role==='user' && message.text.includes('这段话是什么意思？'));
    return followup;
  },'follow-up saved in the split session');
  assert.ok(followup.text.includes(phrase),'submitted text contains the quotation');
  assert.equal(await js(`document.querySelector('${main} textarea').value`),'保留原来的草稿');
  check('manual send includes the quotation in the model input and shows the card on the user message');

  // Two text blocks around a file tool, in the same assistant message.
  const path = 'web/src/components/transcript/TranscriptList.tsx';
  const paragraph = '我会先查看源文件，确认三击选中整段文字之后也能直接添加到对话。即使这段说明在窗口中自动换行，下面紧挨着工具记录，也应该只引用这段话。';
  const beforeLink = '我已检查', fileName = 'TranscriptList.tsx', afterLink = '，确认修改已生效。';
  const linkedParagraph = beforeLink + fileName + afterLink;
  const parts = [
    {type:'thought',text:'检查相关文件。'},
    {type:'text',text:paragraph},
    {type:'tool_use',id:'read',name:'builtin_file_slice',args:{path}},
    {type:'tool_result',id:'read',name:'builtin_file_slice',ok:true,content:JSON.stringify({path,content:'example'})},
    {type:'text',text:`${beforeLink}[${fileName}](${path})${afterLink}`},
    {type:'tool_use',id:'cmd',name:'builtin_command_run',args:{command:'pwd'}},
    {type:'tool_result',id:'cmd',name:'builtin_command_run',ok:true,content:JSON.stringify({exitCode:0,stdout:'/project'})},
  ];
  await js(`(async () => {
    const {router} = await import('/src/main.tsx');
    const {queryKeys} = await import('/src/api/queryKeys.ts');
    const sessionID = ${q(sessionID)}, createdAt = new Date().toISOString();
    const turn = {id:'tool-turn',sessionID,status:'completed',createdAt,updatedAt:createdAt,messages:[
      {id:'answer',sessionID,turnID:'tool-turn',role:'assistant',turnIndex:0,kind:'text',createdAt,parts:${q(parts)}}
    ]};
    router.options.context.queryClient.setQueryData(queryKeys.turns(sessionID),{pageParams:[undefined],pages:[{turns:[turn],hasMore:false}]});
  })()`);
  const toolReply = main+' [data-transcript-message-role=assistant]';
  await waitFor(()=>js(`document.querySelector('${toolReply}')?.textContent.includes(${q(path)})`),'file tool in primary');

  const [line] = await textRects(toolReply,paragraph);
  const target = point(line,line.left+24);
  const mainAction = main+' [data-transcript-selection-action]';
  const clickText = async (clickCount, position = target) => {
    for (const type of ['mouseDown','mouseUp']) window.webContents.sendInputEvent({type,button:'left',clickCount,...position});
    await paint();
  };
  await js(`(()=>{
    window.probes=[];
    const probe=(e)=>window.probes.push([Math.round(performance.now()),e.type,e.target?.tagName,e.target?.closest?.('[data-chat-pane-role]')?.dataset.chatPaneRole,e.target?.hasAttribute?.('data-transcript-viewport'),document.activeElement?.tagName,getSelection().toString().slice(0,6),!!getSelection().anchorNode?.parentElement?.closest('[data-transcript-message-text]'),!!document.querySelector('${main} [data-composer-text-input]:enabled'),!!document.querySelector('${mainAction}')]);
    for (const name of ['scroll','selectionchange','focus','blur','pointerdown','pointerup','dblclick','resize']) window.addEventListener(name,probe,true);
  })()`);
  await clickText(1);
  await clickText(2);
  console.log("probe",target,await js('new Promise(resolve=>setTimeout(()=>resolve(JSON.stringify(window.probes)),450))'));
  await waitFor(()=>js(`!!document.querySelector('${mainAction}')`),'quote action after double-click');
  // A final DOM check misses a button that reappears for a single frame.
  await js(`(() => {
    const button = () => document.querySelector('${mainAction}');
    let previous = button();
    const shows = [];
    const observer = new MutationObserver(() => {
      const current = button();
      if (current && current !== previous) shows.push(getSelection().toString().trim());
      previous = current;
    });
    observer.observe(document.querySelector('${main}'),{childList:true,subtree:true});
    window.finishQuoteTrace = () => {
      observer.disconnect();
      delete window.finishQuoteTrace;
      return shows;
    };
  })()`);
  await clickText(1);
  assert.ok(await js(`getSelection().isCollapsed && !document.querySelector('${mainAction}')`),'click clears the word and its action');

  // A native triple-click also selects the break before the file tool.
  for (const count of [1,2,3]) await clickText(count);
  assert.equal(await js('getSelection().toString().trim()'),paragraph);
  await waitFor(()=>js(`!!document.querySelector('${mainAction}')`),'quote action after triple-click');
  assert.deepEqual(await js('window.finishQuoteTrace()'),[paragraph],'no stale action on deselect or intermediate word action on triple-click');
  check('clearing a word hides its action and triple-click shows only the paragraph action');
  await screenshot('transcript-paragraph');
  await click(mainAction);
  assert.equal(await js(`document.querySelector('${main} ${card}').title`),paragraph);
  await click(main+' '+card+' button');
  check('triple-click quotes the whole paragraph without the next tool row or trailing line breaks');

  assert.equal(await js(`document.querySelector('${toolReply} [data-file-link]')?.textContent`),fileName);
  for (const text of [beforeLink,afterLink]) {
    const [rect] = await textRects(toolReply,text);
    const position = point(rect,rect.left+24);
    for (const count of [1,2,3]) await clickText(count,position);
    assert.equal(await js('getSelection().toString().trim()'),linkedParagraph);
    await waitFor(()=>js(`!!document.querySelector('${mainAction}')`),'quote action for a paragraph containing a file link');
    await click(mainAction);
    assert.equal(await js(`document.querySelector('${main} ${card}').title`),linkedParagraph);
    await click(main+' '+card+' button');
  }
  check('triple-click on either side of a file icon selects and quotes the entire paragraph');

  const commandLabel = await js(`import('/src/i18n/index.ts').then(m=>m.translate('transcript.toolCommandRun'))`);
  for (const text of [path,commandLabel]) {
    // Releasing the pointer on a summary can expand it and move the next row.
    await js(`Promise.all(document.querySelector('${toolReply}').getAnimations({subtree:true})
      .filter(animation=>animation instanceof CSSTransition).map(animation=>animation.finished))`);
    await dragText(toolReply,text);
    assert.equal(await js(`document.querySelectorAll('[data-transcript-selection-action]').length`),0);
    shortcut();
    await paint();
    assert.equal(await js('getSelection().toString()'),text);
    assert.equal(await js(`document.querySelectorAll('${card}').length`),0);
  }
  // Ending at offset zero still includes the tool if the endpoint is the next paragraph.
  await js(`(() => {
    const [first,second] = document.querySelectorAll('${toolReply} [data-transcript-message-text]');
    getSelection().setBaseAndExtent(first,0,second,0);
  })()`);
  await paint();
  assert.ok((await js('getSelection().toString()')).includes(path));
  assert.equal(await js(`document.querySelectorAll('[data-transcript-selection-action]').length`),0);
  await js(`getSelection().selectAllChildren(document.querySelector('${toolReply}'))`);
  await paint();
  assert.ok((await js('getSelection().toString()')).includes(path));
  assert.equal(await js(`document.querySelectorAll('[data-transcript-selection-action]').length`),0);
  check('file and command rows stay selectable without quoting them alone or together with message text');
};
