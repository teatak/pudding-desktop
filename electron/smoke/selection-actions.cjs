const assert = require("node:assert/strict");

module.exports = async ({ api, js, waitFor, click, check, screenshot, window }) => {
  const paint = () => js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
  const ending = '雾越来越浓。小舟握紧望远镜，看见船头站着一个人影，正缓缓抬起手。\n\n那件旧雨衣，是他师父的。\n\n他没有挥手，只是转身走回灯室，把光调到最亮，然后在日志本上写下：\n\n**"今夜起雾，灯亮，无人换班。"**\n\n身后的海面上，船鸣了一声长长的笛，像是叹息，然后缓缓退入雾中。\n\n天亮时，老守灵员醒来，看见日志，沉默了很久，最后笑着添了一句：\n\n**"守灯的人还在，灯就还亮着。"**';
  for (const [name, body] of [
    ["formatted", ending],
    ["trailing-whitespace", ending + "\n\n"],
    ["plain", "开头。\n\n看见一个人影。\n\n守灯的人还在，灯就还亮着。"],
  ]) {
    const item = await api("/studio/items", "POST", { kind: "page", name: `Document ending ${name}`, body });
    const root = `[data-page="${item.id}"]`;
    const editor = `${root} .pudding-crepe-content[contenteditable=true]`;
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio']});await router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(item.id)}}})})()`);
    await waitFor(() => js(`!!document.querySelector(${JSON.stringify(editor)})`), `${name} document ending ready`);
    await click(`${editor} p:last-child`);
    const zoom = window.webContents.getZoomFactor();
    const point = (p) => ({ x: Math.round(p.x * zoom), y: Math.round(p.y * zoom) });
    const blank = await js(`(()=>{const e=document.querySelector(${JSON.stringify(editor)}),r=e.lastElementChild.getBoundingClientRect();return {x:r.left+20,y:r.bottom+25};})()`);
    const rendered = await js(`document.querySelector(${JSON.stringify(editor)}).textContent`);
    // Native Crepe uses its document boundary (and empty terminal paragraphs),
    // so clicking beyond the text must not invent a zero-width source marker.
    window.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...point(blank) });
    window.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...point(blank) });
    await paint();
    assert.equal(await js(`document.querySelector(${JSON.stringify(editor)}).textContent`), rendered, "native blank-area click does not insert placeholder text");
    for (const backwards of [false, true]) {
      const points = await js(`(()=>{const e=document.querySelector(${JSON.stringify(editor)}),walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);let n;while(n=walker.nextNode()){const i=n.data.indexOf('人影');if(i<0)continue;const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+1);const rect=r.getBoundingClientRect();const tail=document.createRange();tail.selectNodeContents(e.lastElementChild);const end=[...tail.getClientRects()].at(-1)||e.lastElementChild.getBoundingClientRect();return {start:{x:rect.left+1,y:rect.top+rect.height/2},end:{x:end.right+1,y:end.top+end.height/2}};}})()`);
      const from = backwards ? points.end : points.start;
      const to = backwards ? points.start : points.end;
      window.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...point(from) });
      await paint();
      window.webContents.sendInputEvent({ type: "mouseMove", button: "left", modifiers: ["leftButtonDown"], ...point(to) });
      await paint();
      window.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...point(to) });
      await paint();
      assert.ok((await js("getSelection().toString()")).includes('守灯的人还在，灯就还亮着。'), "native drag reaches the final paragraph");
      await waitFor(() => js(`!!document.querySelector('${root} [data-project-selection-action]:not(:disabled)')`), `${name} selection ending at document boundary exposes content adjustment`);
      assert.equal(await js(`(()=>{const a=document.querySelector('${root} [data-project-selection-action]').getBoundingClientRect(),v=document.querySelector('${root} .pudding-crepe-editor').getBoundingClientRect();return a.top>=v.top&&a.bottom<=v.bottom;})()`), true, "document-ending actions stay visible");
      if (name === "formatted" && !backwards) await screenshot("selection-to-document-end");
      await click(`${root} [data-project-selection-action]`);
      assert.equal(await js("[...document.querySelectorAll('[data-studio-conversation-references] [data-studio-reference]')].at(-1).title.split('\\n').slice(2).join('\\n')"), body.slice(body.indexOf('人影')), "document-ending selection preserves exact source without placeholder text");
      await click("[data-studio-conversation-toggle]");
    }
    assert.equal((await api(`/studio/items/${item.id}/content`)).body, body, "selecting the document end never rewrites the document");
    check(`${name} ending selections expose content adjustment in both drag directions without inventing source text`);
  }

  for (const [name, body] of [
    ["plain", "Only paragraph."],
    ["heading", "# 月亮邮差\n\n夜深了，小狐狸提着一盏灯。\n\n天快亮时，只剩最后一颗星星。"],
    ["long", "\n\n# 月亮邮差\n\n" + Array.from({ length: 50 }, (_, i) => `第 ${i + 1} 段。夜深了，小狐狸提着一盏灯。`).join("\n\n") + "\n\n"],
  ]) {
    const item = await api("/studio/items", "POST", { kind: "page", name: `Selection ${name}`, body });
    const root = `[data-page="${item.id}"]`;
    const editor = `${root} .pudding-crepe-content[contenteditable=true]`;
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio']});await router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(item.id)}}})})()`);
    await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(editor)}))`), `${name} editor ready`);
    await click(`${editor} ${name === "plain" ? "p" : "h1:not([data-page-title])"}`);
    await paint();
    window.webContents.selectAll();
    await paint();
    await waitFor(() => js(`Boolean(document.querySelector('${root} [data-project-selection-action]:not(:disabled)'))`), `${name} select-all actions`);
    await paint();
    assert.equal(await js(`!!document.querySelector('${root} [data-project-selection-action]:not(:disabled)')`), true, "standalone Studio exposes add-to-conversation");
    const position = await js(`(()=>{const button=document.querySelector('${root} [data-project-selection-action]');const action=button.getBoundingClientRect();const viewport=document.querySelector('${root} .pudding-crepe-editor').getBoundingClientRect();return {visible:action.top>=viewport.top&&action.bottom<=viewport.bottom,label:button.getAttribute('aria-label')}})()`);
    assert.equal(position.visible, true, "full selection actions stay in the editor viewport");
    assert.equal(position.label, "添加到对话");
    if (name === "long") await screenshot("selection-all-visible-actions");
    await click(`${root} [data-project-selection-action]`);
    assert.equal(await js("[...document.querySelectorAll('[data-studio-conversation-references] [data-studio-reference]')].at(-1).title.split('\\n').slice(2).join('\\n')"), body, "full selection preserves every original source byte");
    assert.equal(await js("!!document.querySelector('[data-ai-request-reference]')"), false, "standalone edit has no reference-only action");
    if (name === "long") {
      assert.equal(await js("document.querySelectorAll('[data-studio-conversation-references] [data-studio-reference]').length"), 1);
      assert.ok(await js("document.querySelector('[data-studio-conversation]').getBoundingClientRect().height < 300"));
      await screenshot("request-selection-card");
      check("a long selection uses one compact card with the exact quotation available on hover");
    }
    await click("[data-studio-conversation-toggle]");
    assert.equal((await api(`/studio/items/${item.id}/content`)).body, body, "selecting never rewrites Markdown");
    check(`${name} select-all opens an in-view AI edit action with exact source and no standalone draft reference`);

    if (name !== "heading") continue;
    await click(`${editor} h1:not([data-page-title])`);
    await paint();
    const points = await js(`(()=>{const e=document.querySelector(${JSON.stringify(editor)});const walker=document.createTreeWalker(e.querySelector('h1:not([data-page-title])'),NodeFilter.SHOW_TEXT);let n;while(n=walker.nextNode()){const i=n.data.indexOf('月亮邮差');if(i<0)continue;const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+4);const rect=r.getBoundingClientRect();return {x:Math.round(rect.right-1),endX:Math.round(rect.left+1),outsideX:Math.round(e.closest('.pudding-crepe-editor').getBoundingClientRect().left-10),y:Math.round(rect.top+rect.height/2)};}})()`);
    window.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, x: points.x, y: points.y });
    await paint();
    window.webContents.sendInputEvent({ type: "mouseMove", button: "left", modifiers: ["leftButtonDown"], x: points.endX, y: points.y });
    await paint();
    window.webContents.sendInputEvent({ type: "mouseMove", button: "left", modifiers: ["leftButtonDown"], x: points.outsideX, y: points.y });
    await paint();
    window.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, x: points.outsideX, y: points.y });
    assert.ok((await js("getSelection().toString()")).includes("月亮邮差"), "native drag selects the complete heading");
    await waitFor(() => js(`!!document.querySelector('${root} [data-project-selection-action]:not(:disabled)')`), "drag released outside editor still opens actions");
    await click(`${root} [data-project-selection-action]`);
    assert.ok((await js("[...document.querySelectorAll('[data-studio-conversation-references] [data-studio-reference]')].at(-1).title.split('\\n').slice(2).join('\\n')")).includes("月亮邮差"));
    await click("[data-studio-conversation-toggle]");
    check("dragging a whole heading and releasing outside the editor still exposes the AI edit action");
  }
};
