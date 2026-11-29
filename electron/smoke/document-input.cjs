const assert = require("node:assert/strict");

module.exports = async ({
  api,
  js,
  waitFor,
  click,
  window,
  check,
  navigate,
}) => {
  const paint = () => js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  const create = async (name, body) => {
    const doc = await api("/studio/items", "POST", { kind: "page", name, body });
    await navigate({ view: "studio", item: doc.id });
    const selector = `[data-page="${doc.id}"] .pudding-crepe-content[contenteditable="true"]`;
    await waitFor(
      () =>
        js(
          `(()=>{const e=document.querySelector(${JSON.stringify(selector)});return !!e&&!e.closest('.pudding-crepe-editor').querySelector(':scope > [role="status"]')})()`,
        ),
      "input regression editor ready",
    );
    await click(selector);
    if (body.includes("```")) {
      await js(`document.querySelector(${JSON.stringify(selector + ' .milkdown-code-block')}).scrollIntoView({block:'center'})`);
      await waitFor(() => js(`!!document.querySelector(${JSON.stringify(selector + ' .cm-content[contenteditable="true"]')})`), "embedded code editor ready");
    }
    return { ...doc, selector, route: `/studio/items/${doc.id}` };
  };
  const select = async (doc, all = true) => {
    await click(doc.selector);
    await js(
      `(()=>{const e=document.querySelector(${JSON.stringify(doc.selector)});const range=document.createRange();range.selectNodeContents(e);const title=e.querySelector(':scope > [data-page-title]');if(title)range.setStartAfter(title);if(!${all})range.collapse(false);getSelection().removeAllRanges();getSelection().addRange(range);document.dispatchEvent(new Event('selectionchange'));})()`,
    );
    await paint();
  };
  const undo = async (doc, expected) => {
    // A click in an already focused editor moves the caret recorded for redo.
    // Send the shortcut at the user's current selection, including CodeMirror.
    if (!await js(`document.querySelector(${JSON.stringify(doc.selector)})?.contains(document.activeElement)`)) await click(doc.selector);
    await window.webContents.sendInputEvent({
      type: "keyDown",
      keyCode: "z",
      modifiers: [process.platform === "darwin" ? "meta" : "control"],
    });
    await window.webContents.sendInputEvent({ type: "keyUp", keyCode: "z" });
    await waitFor(async () => {
        const actual = (await api(doc.route + "/content")).body;
        return actual === expected;
    }, "undo restores the original document").catch(async (error) => {
      throw new Error(
        `${error.message}; ${JSON.stringify({ expected, actual: (await api(doc.route + "/content")).body })}`,
      );
    });
  };
  const image = /!\[image\]\(assets\/[a-f0-9]{64}\.png\)/;
  // Keep the actual asset upload and save, pausing only the request's start.
  const beginUpload = async (doc, selectAll = true, imageCount = 1) => {
    if (selectAll) await select(doc);
    await js(
      `(()=>{const original=window.fetch;window.__inputFetch=original;window.__inputUploadDone=false;window.__inputUploadWaiting=false;window.fetch=async function(url,init){if(String(url).endsWith('/studio/items/${doc.id}/assets')&&init?.method==='POST'&&!window.__inputUploadWaiting){window.__inputUploadWaiting=true;await new Promise(resolve=>window.__inputRelease=resolve);try{return await original.call(this,url,init)}finally{window.__inputUploadDone=true}}return original.call(this,url,init)};const e=document.querySelector(${JSON.stringify(doc.selector)});const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),c=>c.charCodeAt(0));const data=new DataTransfer();for(let i=0;i<${imageCount};i++)data.items.add(new File([bytes],'delayed-'+i+'.png',{type:'image/png'}));e.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))})()`,
    );
    await waitFor(
      () => js("window.__inputUploadWaiting"),
      "asset upload is pending",
    );
  };
  const releaseUpload = async () => {
    await js(
      "window.__inputRelease();window.fetch=window.__inputFetch;void 0;",
    );
    await waitFor(
      () => js("window.__inputUploadDone"),
      "asset upload completed",
    );
  };

  if (process.env.PUDDING_SMOKE_INPUT_ONLY !== "drag") {
  // Exercise history before autosave can hide an input/undo ordering error.
  for (const kind of ["paste", "code", "typing", "image"]) {
    const body = kind === "code" ? "```text\nOriginal.\n```\n" : "Original.\n";
    const doc = await create("Immediate history", body);
    if (kind === "code") {
      await js(`(()=>{const code=document.querySelector(${JSON.stringify(doc.selector + ' .cm-content[contenteditable="true"]')});code.focus();const r=document.createRange();r.selectNodeContents(code);getSelection().removeAllRanges();getSelection().addRange(r);})()`);
      await paint();
    } else await select(doc);
    const started = Date.now();
    if (kind === "image") {
      await beginUpload(doc, false);
      await releaseUpload();
    } else if (kind === "typing") {
      await window.webContents.insertText("First");
      await window.webContents.insertText("Second");
    } else {
      const target = kind === "code" ? doc.selector + ' .cm-content[contenteditable="true"]' : doc.selector;
      await js(`(()=>{const data=new DataTransfer();data.setData('text/plain','Replacement');document.querySelector(${JSON.stringify(target)}).dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));})()`);
    }
    const changed = kind === "image" ? "assets/" : kind === "typing" ? "FirstSecond" : "Replacement";
    const hasText = (text) => js(`(()=>{const e=document.querySelector(${JSON.stringify(doc.selector)});return e.textContent.includes(${JSON.stringify(text)})||[...e.querySelectorAll('img[data-doc-src]')].some(img=>img.dataset.docSrc.includes(${JSON.stringify(text)}))})()`);
    await waitFor(() => hasText(changed), "edit is visible before its history timer");
    const key = async (keyCode) => {
      await window.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers: [process.platform === "darwin" ? "meta" : "control"] });
      await window.webContents.sendInputEvent({ type: "keyUp", keyCode });
    };
    assert.ok(Date.now() - started < 700, "exercise undo before the autosave debounce");
    await key("z");
    // sendInputEvent queues native input; executeJavaScript may run before the
    // queued event. Wait for the visible result without delaying for autosave.
    await waitFor(() => hasText("Original."), `${kind}: immediate undo restores the DOM`, 500);
    assert.equal(await hasText(changed), false, `${kind}: immediate undo removes the edit`);
    await key("y");
    await waitFor(() => hasText(changed), `${kind}: immediate redo restores the edit`, 500);
    await waitFor(async () => (await api(doc.route + "/content")).body.includes(changed), "redo result is saved");
    await undo(doc, body);
    // A new edit after undo must invalidate redo even before the history timer.
    if (kind === "code") {
      // CodeMirror owns native input. A DOM range around its outer node is not
      // a selection in the nested editable, even when Chromium accepts it.
      await js(`(()=>{const code=document.querySelector(${JSON.stringify(doc.selector + ' .cm-content[contenteditable="true"]')});code.focus();const r=document.createRange();r.selectNodeContents(code);getSelection().removeAllRanges();getSelection().addRange(r);})()`);
      await paint();
    } else await select(doc);
    await window.webContents.insertText("New branch.");
    await waitFor(() => hasText("New branch."), `${kind}: new typing reaches the DOM`, 500);
    await waitFor(() => js(`import('/src/studio/page/drafts.ts').then(m=>m.usePageDrafts.getState().drafts[${JSON.stringify(doc.id)}]?.body.includes('New branch.'))`), `${kind}: native input reaches the editing model before redo`, 500);
    await key("y");
    await paint();
    assert.equal(await hasText("New branch."), true, `${kind}: redo preserves newer typing`);
    assert.equal(await hasText(changed), false, `${kind}: stale redo is discarded`);
    await undo(doc, body);
  }
  check("immediate undo/redo works for paste, code, continuous typing and images; new input invalidates stale redo before autosave");

  const aBody = "Alpha original text.\n";
  const bBody = "Bravo text must survive.\n";
  const a = await create("Image selection owner", aBody);
  const b = await create("Other selection", bBody);
  try {
    await click(`[data-studio-tab="${a.id}"]`);
    await beginUpload(a);
    await click(`[data-studio-tab="${b.id}"]`);
    await select(b);
    const selectedB = await js("getSelection().toString()");
    await releaseUpload();
    await waitFor(
      async () => image.test((await api(a.route + "/content")).body),
      "image replaces its original selection",
    ).catch(async (error) => {
      throw new Error(
        `${error.message}; ${JSON.stringify({
          source: (await api(a.route + "/content")).body,
          other: (await api(b.route + "/content")).body,
          notices: await js(
            "Array.from(document.querySelectorAll('[data-sonner-toast]')).map(e=>e.textContent)",
          ),
        })}`,
      );
    });
    assert.match(
      (await api(a.route + "/content")).body.trim(),
      new RegExp(`^${image.source}$`),
    );
    assert.equal((await api(b.route + "/content")).body, bBody);
    assert.equal(await js("getSelection().toString()"), selectedB);
    assert.equal(
      await js(
        `document.activeElement === document.querySelector(${JSON.stringify(b.selector)})`,
      ),
      true,
    );
    await click(`[data-studio-tab="${a.id}"]`);
    await undo(a, aBody);
    check(
      "delayed image insertion replaces only its captured selection; another document keeps its text, focus and selection; insertion can be undone",
    );

    await beginUpload(a);
    await window.webContents.insertText("New text typed during upload.");
    await waitFor(
      async () =>
        (await api(a.route + "/content")).body.includes(
          "New text typed during upload.",
        ),
      "new typing saved during upload",
    );
    await releaseUpload();
    await waitFor(
      () =>
        js(
          "Array.from(document.querySelectorAll('[data-sonner-toast]')).some(e=>e.textContent.includes('内容已更改或关闭'))",
        ),
      "changed document cancels stale insertion",
    );
    assert.equal(
      (await api(a.route + "/content")).body,
      "New text typed during upload.\n",
    );
    check(
      "typing during an image upload cancels stale insertion with a visible message and preserves the newer text",
    );

    await beginUpload(a);
    await click(`[data-studio-tab="${a.id}"] .pudding-workspace-tab-close`);
    await waitFor(
      () => js(`!document.querySelector('[data-page="${a.id}"]')`),
      "upload target unmounted",
    );
    await releaseUpload();
    await waitFor(
      () =>
        js(
          "Array.from(document.querySelectorAll('[data-sonner-toast]')).some(e=>e.textContent.includes('内容已更改或关闭'))",
        ),
      "closed document cancels image insertion",
    );
    assert.equal(
      (await api(a.route + "/content")).body,
      "New text typed during upload.\n",
    );
    assert.equal((await api(b.route + "/content")).body, bBody);
    check(
      "closing the image upload target cancels insertion without modifying another document",
    );
  } finally {
    await js(
      "if(window.__inputFetch)window.fetch=window.__inputFetch;window.__inputRelease?.();void 0;",
    );
  }

  // Uploaded images and subsequent text must survive save, undo and redo without placeholder characters.
  for (const { body, collapsed = false, imageCount = 1 } of [
    ...[
      "Before selected after.\n",
      "Before **selected** after.\n",
      "Before `selected` after.\n",
      "```text\nBefore selected after.\n```\n",
      "* Before selected after.\n",
    ].map((body) => ({ body })),
    { body: "Before selected after.\n", collapsed: true },
    { body: "Before **selected** after.\n", imageCount: 2 },
    { body: "" },
  ]) {
    const doc = await create("Image caret", body);
    await js(`(()=>{
      const e=document.querySelector(${JSON.stringify(doc.selector)});
      e.focus();
      if(${body === ""}){const range=document.createRange();range.selectNodeContents(e.querySelector('p'));getSelection().removeAllRanges();getSelection().addRange(range);return;}
      const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
      let node;while(node=walker.nextNode()) {
        const offset=node.textContent.indexOf('selected');if(offset<0)continue;
        const range=document.createRange();range.setStart(node,offset);range.setEnd(node,offset+8);
        if(${collapsed})range.collapse(true);
        (node.parentElement.closest('.cm-content') || e).focus();
        getSelection().removeAllRanges();getSelection().addRange(range);return;
      }
      throw new Error('image selection not found');
    })()`);
    await paint();
    await beginUpload(doc, false, imageCount);
    await releaseUpload();
    await waitFor(
      async () => image.test((await api(doc.route + "/content")).body),
      "image inserted at the captured text",
    );
    const saved = (await api(doc.route + "/content")).body;
    const insertedImages = saved.match(new RegExp(image.source, "g"));
    assert.equal(insertedImages.length, imageCount);
    const inserted = insertedImages.join("");
    const expected = (text) =>
      body === ""
        ? text
        : body.replace("selected", text + (collapsed ? "selected" : ""));
    assert.equal(saved, expected(inserted));
    await window.webContents.insertText("NEXT");
    await waitFor(
      async () =>
        (await api(doc.route + "/content")).body ===
        expected(inserted + "NEXT"),
      "typing continues immediately after the image",
    ).catch(async(error)=>{throw new Error(`${error.message}; ${JSON.stringify({body,expected:expected(inserted+'NEXT'),actual:(await api(doc.route+'/content')).body})}`)});
    await undo(doc, saved);
    await undo(doc, body);
    await window.webContents.sendInputEvent({
      type: "keyDown",
      keyCode: "y",
      modifiers: [process.platform === "darwin" ? "meta" : "control"],
    });
    await window.webContents.sendInputEvent({ type: "keyUp", keyCode: "y" });
    await waitFor(
      async () => (await api(doc.route + "/content")).body === saved,
      "redo restores the image without caret markers",
    );
    if (imageCount > 1) {
      await window.webContents.insertText("AGAIN");
      await waitFor(async () => (await api(doc.route + "/content")).body === expected(inserted + "AGAIN"), "typing after redo keeps all images")
        .catch(async error => { throw new Error(`${error.message}; ${JSON.stringify({ expected: expected(inserted + "AGAIN"), actual: (await api(doc.route + "/content")).body })}`); });
      await click(`[data-studio-tab="${doc.id}"] .pudding-workspace-tab-close`);
      await waitFor(() => js(`!document.querySelector('[data-page="${doc.id}"]')`), "multi-image editor unmounted");
      await navigate({ view: "studio", item: doc.id });
      await waitFor(() => js(`document.querySelectorAll(${JSON.stringify(doc.selector + ' img[data-doc-src]')}).length===${imageCount}&&document.querySelector(${JSON.stringify(doc.selector)}).textContent.includes('AGAIN')`), "fresh read keeps all images and following text");
    }
  }
  check(
    "single and multiple image insertion keeps the caret in paragraphs, formatting, inline code, fenced code, lists and empty content; typing, undo and redo preserve exact Markdown",
  );
  }

  for (const {
    body,
    copy,
    backwards,
    inside,
    expected,
    targetSelector = "p",
    targetOffset,
    sourceSelector = "p",
    selectionText,
    multi,
  } of [
    { body: "MoveMe\n\nDestination.\n", expected: "Destination.MoveMe\n" },
    {
      body: "**MoveMe**\n\nDestination.\n",
      expected: "Destination.**MoveMe**\n",
    },
    {
      body: "MoveMe\n\nDestination.\n",
      copy: true,
      expected: "MoveMe\n\nDestination.MoveMe\n",
    },
    {
      body: "Destination.\n\nMoveMe\n",
      backwards: true,
      expected: "MoveMeDestination.\n",
    },
    {
      body: "MoveMe\n\nDestination.\n",
      inside: true,
      expected: "MoveMe\n\nDestination.\n",
    },
    {
      body: "**MoveMe**\n\n```text\nDestination.\n```\n",
      targetSelector: ".cm-line",
      expected: "```text\nDestination.**MoveMe**\n```\n",
    },
    {
      body: "**MoveMe**\n\n```text\nDestination.\n```\n",
      targetSelector: ".cm-line",
      copy: true,
      expected: "**MoveMe**\n\n```text\nDestination.**MoveMe**\n```\n",
    },
    {
      body: "[MoveMe](https://example.com)\n\n```text\nDestination.\n```\n",
      targetSelector: ".cm-line",
      expected: "```text\nDestination.[MoveMe](https://example.com)\n```\n",
    },
    {
      body: "**MoveMe**\n\nUse `Destination.` here.\n",
      targetSelector: "code",
      // Inline code has a closed end: dropping after its last character is outside.
      expected: "Use `Destination.`**MoveMe** here.\n",
    },
    {
      body: "**MoveMe**\n\nUse `Destination.` here.\n",
      targetSelector: "code",
      targetOffset: 11,
      expected: "Use `Destination**MoveMe**.` here.\n",
    },
    {
      body: "MoveMe first.\n\nSecond source.\n\nDestination.\n",
      multi: true,
      expected: "Destination.\n\nMoveMe first.\n\nSecond source.\n",
    },
    {
      body: "Use `keep MoveMe **literal** <tag> end` here.\n\n```text\nDestination.\n```\n",
      sourceSelector: "code",
      targetSelector: ".cm-line",
      selectionText: "MoveMe **literal** <tag>",
      expected:
        "Use `keep  end` here.\n\n```text\nDestination.MoveMe **literal** <tag>\n```\n",
    },
    {
      body: "Use `keep   MoveMe **literal** <tag>   end` here.\n\n```text\nDestination.\n```\n",
      sourceSelector: "code",
      targetSelector: ".cm-line",
      selectionText: "  MoveMe **literal** <tag>  ",
      expected:
        "Use `keep  end` here.\n\n```text\nDestination.  MoveMe **literal** <tag>  \n```\n",
    },
  ]) {
    const doc = await create("Drag selection", body);
    const dragResult = await js(
      `(()=>{
        const e=document.querySelector(${JSON.stringify(doc.selector)});
        try {
          e.focus();
          const paragraphs=[...e.querySelectorAll('p')];
          const source=[...e.querySelectorAll(${JSON.stringify(sourceSelector)})].find(p=>p.textContent.includes('MoveMe'));
          const target=${!!inside}?source:[...e.querySelectorAll(${JSON.stringify(targetSelector)})].find(p=>p.textContent.includes('Destination.'));
          const range=document.createRange();
          range.selectNodeContents(source);
          if(${!!multi})range.setEnd(paragraphs[1],paragraphs[1].childNodes.length);
          if(${!!selectionText}){const offset=source.firstChild.textContent.indexOf(${JSON.stringify(selectionText)});range.setStart(source.firstChild,offset);range.setEnd(source.firstChild,offset+${selectionText?.length ?? 0});}
          getSelection().removeAllRanges();getSelection().addRange(range);
          let rect=target.getBoundingClientRect();
          if(${targetOffset !== undefined}){const point=document.createRange();point.setStart(target.firstChild,${targetOffset ?? 0});point.setEnd(target.firstChild,${(targetOffset ?? 0) + 1});rect=point.getBoundingClientRect();}
          const data=new DataTransfer();
          data.setData('text/plain',getSelection().toString());
          data.setData('text/html','<p>MoveMe</p>');
          // Chromium ignores dropEffect writes outside a native drag session.
          // Allow the real dragover handler to choose the effect for this fixture.
          Object.defineProperty(data,'dropEffect',{value:'none',writable:true});
          const event={dataTransfer:data,bubbles:true,cancelable:true,
            altKey:${!!copy},clientX:${targetOffset !== undefined}?rect.x+0.1:(${!!backwards || !!inside}?rect.x+1:rect.right-2),
            clientY:rect.y+rect.height/2};
          source.dispatchEvent(new DragEvent('dragstart',event));
          target.dispatchEvent(new DragEvent('dragover',event));
          // CodeMirror owns dragover inside its node view; the outer editor's
          // synthetic dropEffect is not its contract. Exact saved move/copy
          // content and one-step undo below still verify the actual drop.
          if(!target.closest('.cm-editor')&&data.dropEffect!==${JSON.stringify(copy ? "copy" : "move")})throw new Error('unexpected drag effect');
          target.dispatchEvent(new DragEvent('drop',event));
          source.dispatchEvent(new DragEvent('dragend',event));
          return { ok: true };
        } catch (error) {
          return {
            error: String(error.stack || error),
            selection: getSelection().toString(),
            activeElement: document.activeElement?.outerHTML.slice(0, 300),
            anchorOffset: getSelection().anchorOffset,
            focusOffset: getSelection().focusOffset,
            body: [...e.children].filter(child=>!child.hasAttribute('data-page-title')).map(child=>child.textContent),
          };
        }
      })()`,
    );
    assert.ok(dragResult.ok, JSON.stringify({ body, copy, backwards, inside, ...dragResult }));
    await waitFor(
      async () => (await api(doc.route + "/content")).body === expected,
      "drag has exact move or copy semantics",
    ).catch(async (error) => {
      throw new Error(
        `${error.message}; ${JSON.stringify({ body, copy, backwards, inside, expected, actual: (await api(doc.route + "/content")).body })}`,
      );
    });
    if (!inside) await undo(doc, body);
  }
  check(
    "internal drag moves forwards or backwards, retains formatting, supports copy, ignores drops inside its source and undoes in one step",
  );
};
