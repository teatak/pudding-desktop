const assert = require("node:assert/strict");
const http = require("node:http");
module.exports = async ({
  api,
  js,
  waitFor,
  click,
  clickText,
  check,
  screenshot,
  window,
  home,
}) => {
  const visible = (selector) =>
    `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getBoundingClientRect().height>0)`;
  const type = async (selector, text) => {
    await js(`(()=>{const e=${visible(selector)};e.focus();e.select();})()`);
    await window.webContents.insertText(text);
    await waitFor(() => js(`(()=>{const e=${visible(selector)};return document.getAnimations().filter(a=>a.effect?.target?.contains(e)).every(a=>a.playState==='finished');})()`), "input animation settled");
    // Search filtering resizes and repositions the target popover after input.
    await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  };
  const navigate = (search) =>
    js(
      `(async()=>{const{router}=await import('/src/main.tsx');const{invalidateStudioItems}=await import('/src/studio/client.ts');await invalidateStudioItems(router.options.context.queryClient);await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});await router.navigate({to:'/',search:${JSON.stringify(search)}})})()`,
    );
  const doc = await api("/studio/items", "POST", {
    kind: "page",
    name: "Collaboration document",
    body: "First paragraph.\n\nLast paragraph.\n",
  });
  const table = await api("/studio/items", "POST", {
    kind: "sheet",
    name: "Collaboration table",
    body: {
      columns: [
        { id: "name", name: "Name", type: "text" },
        { id: "result", name: "Result", type: "text" },
      ],
      rows: [
        { id: "a", cells: { name: "A" } },
        { id: "b", cells: { name: "B" } },
        { id: "c", cells: { name: "C" } },
      ],
    },
  });
  const content = (id) => api(`/studio/items/${id}/content`);
  let queued = [],
    requests = 0;
  const failures = [];
  const providerBodies = [];
  let holdNext = false,
    releaseHold;
  let replyText = "Done";
  let failNext = false;
  const provider = http.createServer(async (req, res) => {
    try {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      requests++;
      providerBodies.push(body);
      if (holdNext) {
        holdNext = false;
        await new Promise((resolve) => {
          releaseHold = resolve;
        });
      }
      if (failNext) {
        failNext = false;
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Intentional request-status failure", type: "invalid_request_error" } }));
        return;
      }
      const next = queued[0];
      const owner = next?.[0].startsWith("builtin_page_") ? "page-authoring" : "sheet-authoring";
      const call = !next || body.tools.some(t => t.function.name === next[0])
        ? queued.shift()
        : ["builtin_plugin_load", { plugin_id: owner }];
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const delta = call
        ? {
            tool_calls: [
              {
                index: 0,
                id: `p4-${requests}`,
                type: "function",
                function: { name: call[0], arguments: JSON.stringify(call[1]) },
              },
            ],
          }
        : { content: replyText };
      res.write(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }] })}\n\n`,
      );
      res.end("data: [DONE]\n\n");
    } catch (error) {
      failures.push(String(error));
      res.end();
    }
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  try {
    await api("/providers", "POST", {
      id: "p4-smoke",
      displayName: "P4 smoke",
      protocol: "openai-compatible",
      baseURL: `http://127.0.0.1:${provider.address().port}/v1`,
      apiKey: "fixture",
      models: [
        { id: "p4-mini", displayName: "Mini Writer", contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } },
        {
          id: "p4",
          displayName: "Smoke / P4 Writer",
          contextWindow: 64000,
          capabilities: { tools: true },
          limits: { maxOutputTokens: 2048 },
        },
      ],
    });
    const session = await api("/sessions", "POST", {
      title: "Studio collaborator",
      provider: "p4-smoke",
      model: "p4",
    });
    const docMount = await api(
      `/sessions/${session.id}/studio/items/${doc.id}/open`,
      "POST",
      {},
    );
    const tableMount = await api(
      `/sessions/${session.id}/studio/items/${table.id}/open`,
      "POST",
      {},
    );
    const turn = async (calls) => {
      queued = calls;
      const result = await api(`/sessions/${session.id}/submit`, "POST", {
        clientMessageID: `p4-${requests}`,
        text: "Edit the referenced Studio content.",
      });
      await waitFor(async () => {
        assert.deepEqual(failures, []);
        return (
          (await api(`/sessions/${session.id}/turns/${result.turnID}`))
            .status === "completed"
        );
      }, "AI turn completed");
      return result;
    };
    await turn([
      ["builtin_page_read", { item_id: doc.id }],
      [
        "builtin_page_edit",
        {
          item_id: doc.id,
          edits: [{ old: "First paragraph.", new: "AI first paragraph." }],
        },
      ],
      ["builtin_sheet_read", { item_id: table.id }],
      [
        "builtin_sheet_edit",
        {
          item_id: table.id,
          operations: [
            {
              kind: "set_cell",
              rowID: "a",
              columnID: "result",
              value: "AI A",
              expected: null,
            },
            {
              kind: "set_cell",
              rowID: "b",
              columnID: "result",
              value: "AI B",
              expected: null,
            },
          ],
        },
      ],
    ]);
    const aiDoc = await content(doc.id),
      aiTable = await content(table.id);
    await api(`/studio/items/${doc.id}/content`, "PUT", {
      clientRequestID: "later-human-doc",
      edits: [{ old: "Last paragraph.", new: "Human last paragraph." }],
    });
    await api(`/studio/items/${table.id}/operations`, "POST", {
      clientRequestID: "later-human-table",
      operations: [
        { kind: "set_cell", rowID: "b", columnID: "name", value: "Human B" },
      ],
    });
    const humanDoc = await content(doc.id), humanTable = await content(table.id);
    const docRoot = `[data-page="${doc.id}"]`;
    const tableRoot = `[data-native-sheet="${table.id}"]`;
    const history = (id) => `[data-native-history="${id}"]`;
    const openVersion = async (root, id, hash) => {
      await click(`${root} [data-native-history-trigger]`);
      await waitFor(() => js(`!!document.querySelector(${JSON.stringify(history(id) + ' [data-native-history-diff]')})`), "history diff loaded");
      if (hash) {
        await click(`${history(id)} [data-native-history-version]`);
        await click(`[data-native-version="${hash}"]`);
      }
      await waitFor(() => js(`!!document.querySelector(${JSON.stringify(history(id) + ' [data-native-restore]:not(:disabled)')})`), "selected version loaded");
    };
    const restoreVersion = async (id, expected, previous = false) => {
      await click(`${history(id)} [${previous ? "data-native-restore-previous" : "data-native-restore"}]`);
      await waitFor(async () => JSON.stringify((await content(id)).body) === JSON.stringify(expected), "whole snapshot restored");
      await waitFor(() => js(`!document.querySelector(${JSON.stringify(history(id))})`), "history popover closed after restore");
    };
    await navigate({ view: "studio", item: doc.id });
    await waitFor(() => js(`!!${visible(docRoot + " .pudding-crepe-content[contenteditable=true]")}`), "document editor rendered");
    assert.equal(await js("!!document.querySelector('[data-native-history], [data-ai-review]')"), false);
    await openVersion(docRoot, doc.id, aiDoc.revisionID);
    assert.ok(await js(`document.querySelector(${JSON.stringify(history(doc.id))}).textContent.includes('AI first')`));
    assert.equal(await js(`document.querySelector(${JSON.stringify(history(doc.id))}).textContent.includes('保留全部')`), false);
    await screenshot("document-version-history");
    await restoreVersion(doc.id, aiDoc.body);
    assert.notEqual((await content(doc.id)).revisionID, aiDoc.revisionID);
    await openVersion(docRoot, doc.id, aiDoc.revisionID);
    await restoreVersion(doc.id, "First paragraph.\n\nLast paragraph.\n", true);
    const docVersions = (await api(`/studio/items/${doc.id}/revisions`)).revisions;
    assert.ok(docVersions.some(r => r.hash === humanDoc.revisionID));
    await openVersion(docRoot, doc.id, docVersions.at(-1).hash);
    assert.equal(await js(`document.querySelector(${JSON.stringify(history(doc.id) + ' [data-native-restore-previous]')}).disabled`), true);
    await click(`${docRoot} [data-native-history-trigger]`);
    check("document history is collapsed by default; restore and undo replace the whole document, append versions and preserve later content in history");

    await navigate({ view: "studio", item: table.id });
    await waitFor(() => js(`!!${visible(tableRoot + " [data-cell-input]")}`), "table rendered");
    assert.equal(await js("!!document.querySelector('[data-native-history], [data-ai-review], [data-ai-changed]')"), false);
    await openVersion(tableRoot, table.id, aiTable.revisionID);
    await screenshot("table-version-history");
    await restoreVersion(table.id, aiTable.body);
    assert.notEqual((await content(table.id)).revisionID, aiTable.revisionID);
    await openVersion(tableRoot, table.id, aiTable.revisionID);
    const beforeTable = structuredClone(aiTable.body);
    for (const row of beforeTable.rows) delete row.cells.result;
    await restoreVersion(table.id, beforeTable, true);
    await openVersion(tableRoot, table.id, humanTable.revisionID);
    await restoreVersion(table.id, humanTable.body);
    check("table history restores entire snapshots or their parent; restoring again recovers a later version without row-level review state");
    await turn([
      [
        "builtin_page_edit",
        {
          item_id: doc.id,
          edits: [{ old: "First paragraph.", new: "New AI paragraph." }],
        },
      ],
    ]);
    await api(`/studio/items/${doc.id}/content`, "PUT", {
      clientRequestID: "overlap-human",
      edits: [
        { old: "New AI paragraph.", new: "Overlapping human paragraph." },
      ],
    });
    await navigate({ view: "studio", item: doc.id });
    const overlap = await content(doc.id);
    await waitFor(() => js(`!!${visible(docRoot + " .pudding-crepe-content[contenteditable=true]")}`), "updated document rendered");
    const showMount = async (mount) => {
      await navigate({ session: session.id });
      await js(
        `(async()=>{const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${JSON.stringify(session.id)},true);w.setWorkspaceActiveTab(${JSON.stringify(session.id)},${JSON.stringify("studio:" + mount.id)})})()`,
      );
    };
    await showMount(docMount);
    await waitFor(
      () => js(`!!${visible(docRoot + " .pudding-crepe-content[contenteditable=true]")}`),
      "mounted document editor",
    );
    await js(
      `(async()=>{const{useSessionDraftStore}=await import('/src/state/sessionDraftStore.ts');useSessionDraftStore.getState().setText(${JSON.stringify(session.id)},'Existing draft');const e=${visible(docRoot + " .pudding-crepe-content[contenteditable=true]")};e.focus();const p=[...e.querySelectorAll('p')].find(p=>p.textContent.includes('Overlapping human paragraph.'));const range=document.createRange();range.selectNodeContents(p);getSelection().removeAllRanges();getSelection().addRange(range);e.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));})()`,
    );
    const comments = async (phrase) =>
      (await api(`/sessions/${session.id}/messages`)).messages.filter(
        (message) => message.role === "user" && message.text.includes(phrase),
      );
    const idle = () =>
      waitFor(
        async () => !(await api(`/sessions/${session.id}`)).running,
        "comment turn completed",
      );
    const sameLocation = async (before) =>
      assert.equal(
        await js("location.href"),
        before,
        "sending stays on the document",
      );
    const selectParagraph = async (root, text, action = "[data-project-selection-action]") => {
      const editor = root + " .pudding-crepe-content[contenteditable=true]";
      await waitFor(
        () => js(`!!${visible(editor)}`),
        "document ready for selection",
      );
      await waitFor(() => js(`(()=>{const e=${visible(editor)};return !!e && document.getAnimations().filter(a=>a.effect?.target?.contains(e)).every(a=>a.playState==='finished');})()`), "document panel transition settled");
      await js(
        `(()=>{const e=${visible(editor)};e.focus();const p=[...e.querySelectorAll('p')].find(p=>p.textContent.includes(${JSON.stringify(text)}));const r=document.createRange();r.selectNodeContents(p);getSelection().removeAllRanges();getSelection().addRange(r);e.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));})()`,
      );
      await waitFor(() => js(`!!${visible(root + " " + action + ":not(:disabled)")}`), "selection action enabled");
      await click(`${root} ${action}`);

    };
    const closeRequest = () => click("[data-studio-conversation-toggle][aria-expanded=true]");
    const clearQuotes = async () => {
      if (await js("!!document.querySelector('[data-studio-conversation-toggle][aria-expanded=false]')"))
        await click("[data-studio-conversation-toggle]");
      await js("document.querySelectorAll('[data-studio-conversation-references] button').forEach(button=>button.click())");
      await waitFor(() => js("!document.querySelector('[data-studio-conversation-references] [data-studio-reference]')"), "previous references removed");
    };
    const beforeWorkspaceReference = requests;
    assert.equal(await js(`!!${visible(docRoot + " [data-selection-comment]")}`), false, "workspace document only offers a conversation reference");
    await click(`${docRoot} [data-project-selection-action]:not(:disabled)`);
    assert.equal(await js("!!document.querySelector('[data-studio-conversation]')"), false);
    assert.equal(requests, beforeWorkspaceReference);
    const workspaceDocumentReference = (await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences)`)).find((r) => r.selectedText?.includes("Overlapping human paragraph."));
    assert.ok(workspaceDocumentReference);
    await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().setText(${JSON.stringify(session.id)},'Existing draft'))`);
    check("workspace document selections add to the current conversation draft without a request popover or submission");
    await navigate({ view: "studio", item: doc.id });
    await selectParagraph(docRoot, "Overlapping human paragraph.");
    await click("[data-ai-request-session]");
    await click('[data-ai-session-title="Studio collaborator"]');
    assert.equal(
      await js("!!document.querySelector('[data-slot=dialog-overlay]')"),
      false,
      "comment uses a popover, not a modal",
    );
    assert.match(
      await js(
        "document.querySelector('[data-studio-conversation-references] [data-studio-reference]').title.split('\\n').slice(2).join('\\n')",
      ),
      /Overlapping human paragraph/,
    );
    assert.equal(await js("document.querySelector('[data-ai-request-submit]').disabled"), true, "empty comment cannot send");
    const instructionKey = async (modifiers = []) => {
      window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter", modifiers });
      window.webContents.sendInputEvent({ type: "char", keyCode: "Enter", modifiers });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter", modifiers });
      await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    };
    await instructionKey();
    assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "", "empty Enter neither sends nor inserts a line");
    for (const modifier of ["meta", "control", "shift"]) {
      await type("[data-ai-instruction]", "AB");
      await js("document.querySelector('[data-ai-instruction]').setSelectionRange(1,1)");
      await instructionKey([modifier]);
      assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "A\nB", `${modifier}+Enter inserts a line at the caret without sending`);
      assert.equal(await js("document.querySelector('[data-ai-instruction]').selectionStart"), 2);
      window.webContents.undo();
      await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
      assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "AB", `${modifier}+Enter preserves native undo`);
    }
    await type("[data-ai-instruction]", "第一行\n第二行");
    await waitFor(() => js("document.querySelector('[data-ai-instruction]').value==='第一行\\n第二行'"), "two-line instruction applied");
    await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    const inputLayout = await js("(()=>{const e=document.querySelector('[data-ai-instruction]'),s=getComputedStyle(e),r=e.getBoundingClientRect(),button=document.querySelector('[data-ai-request-submit]'),b=button.getBoundingClientRect();return {height:r.height,contentHeight:e.clientHeight-parseFloat(s.paddingTop)-parseFloat(s.paddingBottom),lineHeight:parseFloat(s.lineHeight),paddingTop:s.paddingTop,paddingBottom:s.paddingBottom,marginBottom:s.marginBottom,below:button.parentElement.getBoundingClientRect().top-r.bottom,buttonWidth:b.width,buttonHeight:b.height,buttonRadius:parseFloat(getComputedStyle(button).borderTopLeftRadius)};})()");
    assert.ok(inputLayout.contentHeight >= inputLayout.lineHeight * 3, "mini input fits at least three lines");
    assert.equal(inputLayout.paddingTop, inputLayout.paddingBottom, "input vertical padding is symmetric");
    assert.equal(inputLayout.marginBottom, "0px", "no extra margin below the input");
    assert.equal(inputLayout.below, 0);
    assert.equal(inputLayout.buttonWidth, inputLayout.buttonHeight);
    assert.ok(inputLayout.buttonRadius >= inputLayout.buttonWidth / 2, "send button is circular");
    await screenshot("request-input-two-lines");
    await type("[data-ai-instruction]", "First line\nSecond line\nThird line\nFourth line\nFifth line");
    assert.equal(await js("document.querySelector('[data-ai-instruction]').getBoundingClientRect().height"), inputLayout.height, "longer instructions scroll instead of growing the input");
    assert.ok(await js("(()=>{const e=document.querySelector('[data-ai-instruction]');return e.scrollHeight>e.clientHeight;})()"));
    await type("[data-ai-instruction]", "Make this paragraph concise.");
    await js("document.querySelector('[data-ai-instruction]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true}))");
    assert.ok(await js("!!document.querySelector('[data-ai-instruction]')?.value"), "IME composition must not submit");
    await js("(()=>{const e=document.querySelector('[data-ai-instruction]');e.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));e.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));})()");
    assert.ok(await js("!!document.querySelector('[data-ai-instruction]')?.value"), "candidate confirmation and composition-end Enter must not submit");
    check("request input stays compact with symmetric padding, no bottom margin, circular send and IME-safe newline shortcuts");
    await click(`${docRoot} [data-editor-save-state]`);
    assert.equal(await js("!!document.querySelector('[data-studio-conversation]')"), true, "document clicks leave mini conversation open");
    await closeRequest();
    await waitFor(() => js("!document.querySelector('[data-studio-conversation]')"), "handle collapses mini conversation");
    await selectParagraph(docRoot, "Overlapping human paragraph.");
    assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "Make this paragraph concise.", "dismissed comment retains the instruction");
    await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    const compactSize = await js("(()=>{const r=document.querySelector('[data-studio-conversation-shell]').getBoundingClientRect();return {width:r.width,height:r.height};})()");
    assert.ok(compactSize.width <= 392 && compactSize.height <= 250, JSON.stringify(compactSize));
    await screenshot("selection-comment-compact");
    const beforePrompt = requests;
    const location = await js("location.href");
    queued = [
      [
        "builtin_page_edit",
        {
          item_id: doc.id,
          edits: [
            { old: "Overlapping human paragraph.", new: "Concise paragraph." },
          ],
        },
      ],
    ];
    await instructionKey();
    await waitFor(
      () => js("!document.querySelector('[data-ai-instruction]')?.value"),
      "comment sent",
    );
    await idle();
    await sameLocation(location);
    const prompt = (await comments("Make this paragraph concise."))[0].text;
    const readReference = (text) => js(`import('/src/lib/studioReferences.ts').then(m=>m.readStudioReferenceMessage(${JSON.stringify(text)}))`);
    const directDocument = await readReference(prompt);
    assert.equal(directDocument.text, "Make this paragraph concise.");
    const { id: directID, ...directContext } = directDocument.references[0];
    const { id: workspaceID, ...workspaceContext } = workspaceDocumentReference;
    assert.ok(directID && workspaceID);
    assert.deepEqual(directContext, workspaceContext, "both entry points send identical document context");
    assert.match(prompt, /Overlapping human paragraph/);
    assert.match(prompt, /"startLine": 1/);
    assert.ok(prompt.includes(overlap.revisionID));
    assert.equal(
      (await content(doc.id)).body.includes("Concise paragraph."),
      true,
    );
    await waitFor(
      () =>
        js(
          `${visible(docRoot + " .pudding-crepe-content")}?.textContent.includes('Concise paragraph.')`,
        ),
      "AI result shown in document",
    );
    assert.equal(
      await js(
        `import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).text)`,
      ),
      "Existing draft",
    );
    assert.ok(requests > beforePrompt);
    assert.ok(
      JSON.stringify(providerBodies).includes("Make this paragraph concise."),
    );
    check(
      "selection comments reach the model with exact source, revision and range, update the visible document and preserve the chat draft",
    );
    await showMount(docMount);
    const referenceLocation = await js("location.href");
    await waitFor(() => js("[...document.querySelectorAll('[data-transcript-message-role=user]')].some(e=>e.textContent.includes('Make this paragraph concise.') && e.querySelector('[data-studio-reference]'))"), "direct request has the same reference card as composer messages");
    assert.ok(await js(`(()=>{const e=[...document.querySelectorAll('[data-transcript-message-role=user]')].find(e=>e.textContent.includes('Make this paragraph concise.'));return !e.innerText.includes(${JSON.stringify(overlap.revisionID)}) && e.querySelector('.pudding-user-message').textContent==='Make this paragraph concise.' && !e.querySelector('.pudding-user-message [data-studio-reference], details');})()`));
    await screenshot("unified-document-request-card");
    const referenceRequests = requests;
    await waitFor(() => js(`${visible(docRoot + " .pudding-crepe-content[contenteditable=true]")}?.textContent.includes('Concise paragraph.')`), "latest document rendered before selecting a reference");
    await selectParagraph(docRoot, "Concise paragraph.", "[data-project-selection-action]");
    await sameLocation(referenceLocation);
    assert.equal(requests, referenceRequests);
    assert.ok((await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences)`)).some((r) => r.selectedText?.includes("Concise paragraph.")));
    check("compact comments preserve dismissed input, support keyboard sending and show concise canonical history; references stay on the document");

    await showMount(tableMount);
    await waitFor(
      () => js(`!!${visible(tableRoot + " [data-sheet-column-menu=result]")}`),
      "mounted table editor",
    );
    const beforeTableReference = requests;
    const mountedTableLocation = await js("location.href");
    await click(`${tableRoot} [data-sheet-column-menu=result]`);
    assert.equal(await js("[...document.querySelectorAll('[role=menuitem]')].some(e=>e.textContent.trim()==='聊聊这个')"), false);
    await clickText("添加到对话", "[role=menuitem]");
    await waitFor(() => js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences.some(r=>r.kind==='sheet' && r.columnID==='result' && !r.cell))`), "column reference added to conversation");
    await click(`${tableRoot} [data-sheet-header=name] button`);
    await waitFor(() => js(`${visible(tableRoot + ' [data-sheet-row=b]')}?.dataset.sheetRowNumber==='3'`), "row sorting applied");
    await click(`${tableRoot} [data-sheet-row-menu=b]`);
    await click("[data-sheet-row-reference]");
    await waitFor(() => js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences.some(r=>r.row?.rowID==='b' && r.row.rowNumber===3))`), "whole-row card uses stable ID and displayed row number");
    const rowReference = await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences.find(r=>r.row))`);
    assert.equal(await js(`document.querySelector('form [data-studio-reference="${rowReference.id}"]').textContent.includes('第 3 行')`), true);
    await waitFor(() => js("!document.querySelector('[role=menu]')"), "row menu finishes closing before reopening");
    await click(`${tableRoot} [data-sheet-row-menu=b]`);
    await screenshot("table-row-reference");
    await click("[data-sheet-row-reference]");
    assert.equal(await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences.filter(r=>r.row).length)`), 1);
    await waitFor(() => js("!document.querySelector('[role=menu]')"), "row menu closed");
    await clickText("恢复原始顺序", `${tableRoot} button`);
    check("row menu adds a deduplicated whole-row reference card to the current conversation, using stable identity after sorting");
    const mountedCell = `${tableRoot} [data-sheet-row=a] [data-sheet-column=result] [data-cell-input]`;
    await click(mountedCell);
    window.webContents.selectAll();
    await waitFor(() => js(`!!${visible(tableRoot + " [data-project-selection-action]")}`), "workspace table selection reference action");
    assert.equal(await js(`!!${visible(tableRoot + " [data-selection-comment]")}`), false);
    await screenshot("workspace-table-reference-only");
    await click(`${tableRoot} [data-project-selection-action]`);
    const referenceDraft = await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}))`);
    assert.equal(referenceDraft.text, "Existing draft", "references must not overwrite or append technical text to the instruction");
    const cellReference = referenceDraft.studioReferences.find((r) => r.kind === "sheet" && r.cell);
    assert.equal(cellReference.itemID, table.id);
    assert.equal(cellReference.columnID, "result");
    assert.deepEqual(cellReference.cell, { rowID: "a", rowNumber: 1, startOffset: 0, endOffset: 4, coordinates: "0-based UTF-16 offsets within the cell, exclusive end", selectedText: "AI A", cellValue: "AI A" });
    assert.equal(await js("!!document.querySelector('[data-studio-conversation]')"), false);
    assert.equal(requests, beforeTableReference);
    await sameLocation(mountedTableLocation);
    const columnReference = referenceDraft.studioReferences.find((r) => r.kind === "sheet" && r.columnID && !r.cell);
    await click(`[data-studio-reference="${columnReference.id}"] button`);
    assert.equal(await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences.some(r=>r.id===${JSON.stringify(columnReference.id)}))`), false);
    await screenshot("studio-reference-cards");
    check("workspace references appear as removable cards, preserve the instruction and keep exact document and cell identities without submitting");
    await type('textarea[name="text"]', "Use these reference cards.");
    await js(`(()=>{const original=window.fetch;window.__restoreReferenceFetch=()=>window.fetch=original;window.fetch=async(...args)=>{const response=await original(...args);if(String(args[0]).endsWith('/submit'))await new Promise(resolve=>window.__releaseReferenceSubmit=resolve);return response;};})()`);
    await click('button[type="submit"][aria-label="发送"]');
    await waitFor(() => js("typeof window.__releaseReferenceSubmit==='function'"), "submit response held while adding another row");
    await click(`${tableRoot} [data-sheet-row-menu=c]`);
    await click("[data-sheet-row-reference]");
    await waitFor(() => js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences.some(r=>r.row?.rowID==='c'))`), "pending row selection added after menu focus releases");
    const laterReference = await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences.find(r=>r.row?.rowID==='c'))`);
    assert.ok(laterReference);
    await waitFor(() => js("!document.querySelector('[role=menu]')"), "row menu closed before acknowledging submit");
    await js("window.__restoreReferenceFetch();window.__releaseReferenceSubmit()");
    await waitFor(() => js(`import('/src/state/sessionDraftStore.ts').then(m=>{const refs=m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences;return refs.length===1 && refs[0].id===${JSON.stringify(laterReference.id)}})`), "acknowledgement keeps only the later reference for the next message");
    assert.ok(await js(`!!document.querySelector('form [data-studio-reference="${laterReference.id}"]')`));
    await click(`form [data-studio-reference="${laterReference.id}"] button`);
    check("adding a row reference while submit is pending preserves it for the next message after acknowledgement");
    await waitFor(async () => (await comments("Use these reference cards.")).length > 0, "reference cards submitted");
    await idle();
    const referenceMessage = (await comments("Use these reference cards."))[0];
    assert.ok(referenceMessage.text.includes('<studio-references>'));
    assert.ok(referenceMessage.text.includes('"rowID": "a"'));
    assert.ok(referenceMessage.text.includes('"selectedText": "AI A"'));
    assert.ok(referenceMessage.text.includes('"rowID": "b"'));
    await waitFor(() => js(`[...document.querySelectorAll('[data-transcript-message-role=user]')].some(e=>e.textContent.includes('Use these reference cards.') && e.querySelector('[data-studio-reference="${rowReference.id}"]')?.textContent.includes('第 3 行'))`), "whole-row reference renders from canonical message");
    await waitFor(() => js(`[...document.querySelectorAll('[data-transcript-message-role=user]')].some(e=>e.textContent.includes('Use these reference cards.') && e.querySelector('[data-studio-reference]'))`), "canonical reference cards visible");
    assert.equal(await js(`[...document.querySelectorAll('[data-transcript-message-role=user]')].some(e=>e.textContent.includes('Use these reference cards.') && (e.textContent.includes('studio-references>') || e.textContent.includes('UTF-16')))`), false);
    assert.equal(await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences.length)`), 0);
    assert.ok(JSON.stringify(providerBodies.at(-1)).includes('studio-references'));
    check("sending cards preserves full model context, renders compact canonical history and clears only the submitted draft");
    holdNext = true;
    await api(`/sessions/${session.id}/submit`, "POST", { clientMessageID: "reference-card-hold", text: "Hold while editing a queued reference." });
    await waitFor(() => Boolean(releaseHold), "reference queue provider held");
    await click(mountedCell);
    window.webContents.selectAll();
    await click(`${tableRoot} [data-project-selection-action]`);
    await type('textarea[name="text"]', "Queued reference card.");
    await click('button[type="submit"][aria-label]');
    let queuedReference;
    await waitFor(async () => {
      queuedReference = (await api(`/sessions/${session.id}/queued-inputs`)).queuedInputs.find((entry) => entry.text.startsWith("Queued reference card."));
      return !!queuedReference;
    }, "reference card queued");
    await waitFor(() => js(`document.querySelector('[data-queued-input="${queuedReference.clientMessageID}"] [aria-label="编辑待发送消息"]')?.disabled === false`), "queued submission acknowledged before editing");
    await click(`[data-queued-input="${queuedReference.clientMessageID}"] [aria-label="编辑待发送消息"]`);
    await waitFor(() => js(`document.querySelector('textarea[name="text"]')?.value==='Queued reference card.'`), "queued reference restores editable instruction");
    const oldCard = await js("[...document.querySelectorAll('form [data-studio-reference]')][0].dataset.studioReference");
    const secondCell = `${tableRoot} [data-sheet-row=b] [data-sheet-column=name] [data-cell-input]`;
    await click(secondCell);
    window.webContents.selectAll();
    await click(`${tableRoot} [data-project-selection-action]`);
    await waitFor(() => js("document.querySelectorAll('form [data-studio-reference]').length===2"), "selection appends to queue edit cards");
    await click(`form [data-studio-reference="${oldCard}"] button`);
    await type('textarea[name="text"]', "Edited queued reference.");
    await click('[data-queue-editor] button[type="submit"]');
    await waitFor(() => js("!document.querySelector('[data-queue-editor]')"), "queue edit saved");
    const savedQueue = (await api(`/sessions/${session.id}/queued-inputs`)).queuedInputs.find((entry) => entry.clientMessageID === queuedReference.clientMessageID);
    assert.ok(savedQueue.text.includes('"rowID": "b"'));
    assert.ok(savedQueue.text.includes('"selectedText": "Human B"'));
    assert.equal(savedQueue.text.includes('"rowID": "a"'), false);
    assert.equal(await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).studioReferences.length)`), 0);
    releaseHold();
    releaseHold = undefined;
    await waitFor(async () => (await comments("Edited queued reference.")).length > 0, "edited queued reference delivered");
    await idle();
    check("queued references restore as cards, receive new selections in the queue draft and preserve removals when saved and delivered");
    await navigate({ view: "studio", item: table.id });
    await click(`${tableRoot} [data-sheet-row-menu=b]`);
    assert.equal(await js("document.querySelector('[data-sheet-row-reference]')?.textContent"), "添加到对话");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await waitFor(() => js("!document.querySelector('[role=menu]')"), "standalone row menu closes");
    await click(`${tableRoot} [data-sheet-column-menu=result]`);
    await clickText("添加到对话", "[role=menuitem]");
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(await js("document.activeElement?.hasAttribute('data-ai-instruction')"), true, "closing the column menu must not dismiss or steal focus from the request");
    assert.equal(await js("document.querySelector('[data-studio-conversation-references] [data-studio-reference]').title.split('\\n')[1]"), "Result");
    assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "", "column requests start without a prescribed instruction");
    assert.equal(await js("document.querySelector('[data-ai-request-submit]').disabled"), true, "column requests require an instruction");
    await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    await click(`${tableRoot} [data-sheet-row-menu=b]`);
    await click("[data-sheet-row-reference]");
    await click(`${tableRoot} [data-sheet-column-menu=result]`);
    await click("[data-sheet-column-action]");
    await waitFor(() => js("!document.querySelector('[role=menu]')"), "duplicate column action releases menu focus before toggling the mini");
    await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    assert.equal(await js("document.querySelectorAll('[data-studio-conversation-references] [data-studio-reference]').length"), 2, "table mini accumulates rows and columns without duplicates");
    await closeRequest();
    await click("[data-studio-conversation-toggle]");
    assert.equal(await js("document.querySelectorAll('[data-studio-conversation-references] [data-studio-reference]').length"), 2, "collapsing preserves table references");
    await screenshot("table-column-request");
    await click("[data-ai-request-session]");
    await click('[data-ai-session-title="Studio collaborator"]');
    await type("[data-ai-instruction]", "Replace AI A with Revised A in this column.");
    queued = [
      ["builtin_sheet_read", { item_id: table.id }],
      ["builtin_sheet_edit", {
        item_id: table.id,
        operations: [{ kind: "set_cell", rowID: "a", columnID: "result", value: "Revised A", expected: "AI A" }],
      }],
    ];
    const tableLocation = await js("location.href");
    await click("[data-ai-request-submit]");
    await waitFor(
      () => js("!document.querySelector('[data-ai-instruction]')?.value"),
      "column request sent",
    );
    await idle();
    await sameLocation(tableLocation);
    await waitFor(() => js(`document.querySelector('${tableRoot} [data-studio-request-status]')?.dataset.studioRequestStatus==='completed' && document.querySelector('${tableRoot} [data-studio-request-excerpt]')?.textContent==='Done'`), "table request status displays its canonical reply");
    await screenshot("table-request-status");
    assert.equal(await js(`document.querySelectorAll('${tableRoot} [data-studio-request-status] button').length`), 1, "the header has only the open-conversation action");
    assert.equal(await js(`(()=>{const e=document.querySelector('${tableRoot} [data-studio-request-open-session]');return e.textContent==='' && e.getAttribute('aria-label')==='打开对话' && !!e.querySelector('svg') && !!e.parentElement.querySelector('[role=status]');})()`), true, "accessible icon navigation sits in the title row");
    await click(`${tableRoot} [data-studio-request-excerpt]`);
    assert.equal(await js("!!document.querySelector('[data-studio-request-popover]')"), false, "reply preview no longer opens a details popover");
    await sameLocation(tableLocation);
    await js(`document.querySelector('${tableRoot} [data-studio-request-open-session]').focus()`);
    assert.equal(await js("document.activeElement?.hasAttribute('data-studio-request-open-session')"), true);
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    window.webContents.sendInputEvent({ type: "char", keyCode: "Enter" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    await waitFor(() => js(`import('/src/main.tsx').then(({router})=>router.state.location.search.session===${JSON.stringify(session.id)} && !router.state.location.search.view)`), "header icon opens the bound conversation with the keyboard");
    await navigate({ view: "studio", item: table.id });
    await waitFor(() => js(`!!document.querySelector('${tableRoot} [data-studio-request-excerpt]')`), "returning to table retains the compact status card");
    check("table request keeps a two-line reply preview and opens its bound conversation directly from the header icon");
    const columnRequest = (await comments("Replace AI A with Revised A in this column."))[0]
      .text;
    const columnInput = await readReference(columnRequest);
    assert.equal(columnInput.text, "Replace AI A with Revised A in this column.");
    assert.equal(columnInput.references[0].itemID, table.id);
    assert.equal(columnInput.references[0].columnID, "result");
    assert.equal(columnInput.references.length, 2);
    assert.equal(columnInput.references[1].row.rowID, "b");
    assert.doesNotMatch(columnRequest, /空值|空白单元格/);
    const changedTable = (await content(table.id)).body;
    assert.equal(changedTable.rows[0].cells.result, "Revised A");
    assert.equal(changedTable.rows[0].cells.name, "A");
    assert.equal(changedTable.rows[1].cells.name, "Human B");
    check(
      "column requests start empty, send in place and modify existing values with stable column identity and expected-value guards",
    );
    await type("[data-ai-instruction]", "Discuss the whole table without selections.");
    await click("[data-ai-request-submit]");
    await waitFor(() => js("document.querySelector('[data-ai-instruction]')?.value===''"), "whole table follow-up sent");
    await idle();
    const wholeTableMessage = (await comments("Discuss the whole table without selections."))[0];
    assert.equal(wholeTableMessage.text, "Discuss the whole table without selections.");
    assert.equal(wholeTableMessage.parts.find(part => part.type === "ui_context")?.id, table.id);
    assert.equal(await js("document.querySelectorAll('[data-studio-conversation-references] [data-studio-reference]').length"), 0);
    const resultCell = `${tableRoot} [data-sheet-row=a] [data-sheet-column=result] [data-cell-input]`;
    await waitFor(() => js(`${visible(resultCell)}?.value==='Revised A'`), "column change visible");

    await click(resultCell);
    window.webContents.selectAll();
    await waitFor(() => js(`!!${visible(tableRoot + " [data-project-selection-action]")}`), "native cell select-all exposes request");
    await screenshot("table-cell-selection-action");
    await click(`${tableRoot} [data-project-selection-action]`);
    assert.ok((await js("document.querySelector('[data-studio-conversation-references] [data-studio-reference]').title.split('\\n').slice(2).join('\\n')")).includes("Revised A"));
    await clearQuotes();
    await closeRequest();
    await click(resultCell);
    await js(`${visible(resultCell)}.setSelectionRange(0,7)`);
    await waitFor(() => js(`!!${visible(tableRoot + " [data-project-selection-action]")}`), "partial cell selection exposes request");
    await click(`${tableRoot} [data-project-selection-action]`);
    await type("[data-ai-instruction]", "Replace only the selected word with Updated.");
    queued = [["builtin_sheet_edit", {
      item_id: table.id,
      operations: [{ kind: "set_cell", rowID: "a", columnID: "result", value: "Updated A", expected: "Revised A" }],
    }]];
    await click("[data-ai-request-submit]");
    await waitFor(() => js("!document.querySelector('[data-ai-instruction]')?.value"), "cell request sent");
    await idle();
    await sameLocation(tableLocation);
    const selectionRequest = (await comments("Replace only the selected word with Updated."))[0].text;
    for (const part of ['"rowID": "a"', '"columnID": "result"', '"selectedText": "Revised"', '"startOffset": 0', '"endOffset": 7', '"cellValue": "Revised A"'])
      assert.ok(selectionRequest.includes(part), part);
    const selectedResult = (await content(table.id)).body;
    assert.equal(selectedResult.rows[0].cells.result, "Updated A");
    assert.equal(selectedResult.rows[0].cells.name, "A");
    const cellInput = await readReference(selectionRequest);
    assert.equal(cellInput.text, "Replace only the selected word with Updated.");
    assert.equal(cellInput.references[0].cell.selectedText, "Revised");
    assert.equal(cellInput.references[0].cell.cellValue, "Revised A");
    check("native select-all and partial cell selections send exact cell IDs, source text and offsets in the shared reference format");

    await click(`${tableRoot} [data-sheet-header=name] button`);
    await waitFor(() => js(`${visible(tableRoot + ' [data-sheet-row=b]')}?.dataset.sheetRowNumber==='3'`), "standalone row sorting applied");
    for (const [locale, label] of [["en", "Add to conversation"], ["zh-TW", "加入對話"], ["zh-CN", "添加到对话"]]) {
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${JSON.stringify(locale)}))`);
      await click(`${tableRoot} [data-sheet-row-menu=b]`);
      assert.equal(await js("document.querySelector('[data-sheet-row-reference]').textContent"), label);
      await click("[data-sheet-row-reference]");
      await waitFor(() => js("document.activeElement?.hasAttribute('data-ai-instruction')"), "row menu hands focus to request");
      if (locale !== "zh-CN") {
        await closeRequest();
        await waitFor(() => js("!document.querySelector('[data-studio-conversation]')"), "localized row request closes");
      }
    }
    assert.equal(await js("document.querySelector('[data-studio-conversation-references] [data-studio-reference]').title.split('\\n')[1]"), "第 3 行");
    await type("[data-ai-instruction]", "Explain this whole row.");
    queued = [];
    const rowRevision = (await content(table.id)).revisionID;
    await click("[data-ai-request-submit]");
    await waitFor(() => js("!document.querySelector('[data-ai-instruction]')?.value"), "whole-row request sent");
    await idle();
    await sameLocation(tableLocation);
    const rowInput = await readReference((await comments("Explain this whole row."))[0].text);
    assert.equal(rowInput.references[0].itemID, table.id);
    assert.equal(rowInput.references[0].revision, rowRevision);
    assert.deepEqual(rowInput.references[0].row, {rowID: "b", rowNumber: 3});
    assert.equal("columnID" in rowInput.references[0], false);
    await clickText("恢复原始顺序", `${tableRoot} button`);
    check("standalone row reference action is localized in all three languages and submits the entire sorted row with stable identity and revision");


    await waitFor(() => js(`${visible(resultCell)}?.value==='Updated A'`), "cell change visible");
    await click(resultCell);
    window.webContents.selectAll();
    await click(`${tableRoot} [data-project-selection-action]`);
    await type("[data-ai-instruction]", "This stale request must not send.");
    await api(`/studio/items/${table.id}/operations`, "POST", {
      clientRequestID: "changed-selected-cell",
      operations: [{ kind: "set_cell", rowID: "a", columnID: "result", value: "Remote A" }],
    });
    await click("[data-ai-request-submit]");
    await waitFor(() => js("document.querySelector('[data-studio-conversation]')?.textContent.includes('内容已变化')"), "stale cell selection rejected");
    assert.equal((await comments("This stale request must not send.")).length, 0);
    assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "This stale request must not send.");
    await closeRequest();
    check("a changed cell rejects stale selection requests and preserves the unsent instruction");
    await new Promise((resolve) => {
      window.webContents.once("did-finish-load", resolve);
      window.webContents.reload();
    });
    await waitFor(() => js(`!!${visible(tableRoot + " [data-native-history-trigger]")}`), "table returns after reload");
    assert.equal(await js("!!document.querySelector('[data-native-history]')"), false);
    await openVersion(tableRoot, table.id, humanTable.revisionID);
    await click(`${tableRoot} [data-native-history-trigger]`);
    await waitFor(() => js("!document.querySelector('[data-native-history]')"), "history finished closing before navigation");
    assert.equal((await content(table.id)).body.rows[1].cells.name, "Human B");
    check("history remains collapsed after reload and rereads canonical versions when opened");
    await navigate({ view: "studio", item: doc.id });
    await js(
      `import('/src/state/draftStore.ts').then(m=>m.useDraftStore.getState().setText(m.defaultDraftKey,'Unsent Chat draft'))`,
    );
    await selectParagraph(docRoot, "Concise paragraph.");
    assert.equal(
      await js("document.querySelector('[data-ai-request-submit]').disabled"),
      true,
    );
    await click("[data-ai-request-session]");
    await type("[data-ai-session-search]", "Studio collaborator");
    await click('[data-ai-session-title="Studio collaborator"]');
    await waitFor(
      () => js("!document.querySelector('[role=listbox]')"),
      "session selector closed",
    );
    await type("[data-ai-instruction]", "Comment from standalone Studio.");
    const standaloneLocation = await js("location.href");
    // Simulate a lost response after the daemon has accepted the request.
    await js(
      `(()=>{const original=window.fetch;window.__commentRequests=[];window.__restoreCommentFetch=()=>window.fetch=original;window.fetch=async (...args)=>{if(String(args[0]).endsWith('/submit')){window.__commentRequests.push(JSON.parse(args[1].body));const result=await original(...args);if(window.__commentRequests.length===1)throw new Error('Simulated lost comment response');return result;}return original(...args);};})()`,
    );
    await click("[data-ai-request-submit]");
    await waitFor(
      () =>
        js(
          "document.querySelector('[role=alert]')?.textContent.includes('Simulated lost comment response')",
        ),
      "failed response keeps comment",
    );
    assert.equal(
      await js("document.querySelector('[data-ai-instruction]').value"),
      "Comment from standalone Studio.",
    );
    await closeRequest();
    await selectParagraph(docRoot, "Concise paragraph.");
    assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "Comment from standalone Studio.");
    await click("[data-ai-request-submit]");
    await waitFor(
      () => js("!document.querySelector('[data-ai-instruction]')?.value"),
      "comment retry accepted",
    );
    const retries = await js(
      "window.__restoreCommentFetch();window.__commentRequests",
    );
    assert.deepEqual(
      retries[0],
      retries[1],
      "retry must reuse exact request and idempotency key",
    );
    await idle();
    assert.equal((await comments("Comment from standalone Studio.")).length, 1);
    await sameLocation(standaloneLocation);
    assert.equal(
      await js(
        "import('/src/state/draftStore.ts').then(m=>m.useDraftStore.getState().drafts[m.defaultDraftKey].text)",
      ),
      "Unsent Chat draft",
    );
    check(
      "standalone Studio selects a target in place; lost-response retry is idempotent and preserves input and chat drafts",
    );

    await selectParagraph(docRoot, "Concise paragraph.");
    await waitFor(
      () => js("document.querySelector('[data-ai-request-session]')?.textContent.includes('Studio collaborator')"),
      "explicit destination retained after successful send",
    );
    await type("[data-ai-instruction]", "Do not send a stale selection.");
    await api(`/studio/items/${doc.id}/content`, "PUT", {
      clientRequestID: "comment-external-edit",
      edits: [{ old: "Concise paragraph.", new: "Updated paragraph." }],
    });
    await click("[data-ai-request-submit]");
    await waitFor(
      () =>
        js(
          "document.querySelector('[role=alert]')?.textContent.includes('内容已变化')",
        ),
      "stale selection rejected",
    );
    assert.equal((await comments("Do not send a stale selection.")).length, 0);
    await closeRequest();
    check(
      "a concurrent edit rejects a stale selection without sending or discarding the comment",
    );

    // Busy sessions accept comments through the existing queue without navigation.
    await navigate({ view: "studio", item: doc.id });
    await js(
      `import('/src/main.tsx').then(m=>m.router.options.context.queryClient.invalidateQueries({queryKey:['studio',${JSON.stringify(doc.id)},'content']}))`,
    );
    await waitFor(
      () =>
        js(
          `${visible(docRoot + " .pudding-crepe-content")}?.textContent.includes('Updated paragraph.')`,
        ),
      "updated document visible",
    );
    holdNext = true;
    await api(`/sessions/${session.id}/submit`, "POST", {
      clientMessageID: "comment-hold",
      text: "Wait for a queued comment.",
    });
    await waitFor(() => Boolean(releaseHold), "provider holding active turn");
    await clearQuotes();
    await selectParagraph(docRoot, "Updated paragraph.");
    assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "Do not send a stale selection.", "reselection keeps the previous instruction");
    await click("[data-ai-request-session]");
    await type("[data-ai-session-search]", "Studio collaborator");
    await click('[data-ai-session-title="Studio collaborator"]');
    await waitFor(
      () => js("!document.querySelector('[role=listbox]')"),
      "session selector closed",
    );
    await type("[data-ai-instruction]", "Queued selection comment.");
    await click("[data-ai-request-submit]");
    await waitFor(
      () => js("!document.querySelector('[data-ai-instruction]')?.value"),
      "comment queued",
    );
    const pending = (await api(`/sessions/${session.id}/queued-inputs`))
      .queuedInputs;
    assert.ok(
      pending.some((entry) => entry.text.includes("Queued selection comment.")),
    );
    await waitFor(() => js(`document.querySelector('${docRoot} [data-studio-request-status]')?.dataset.studioRequestStatus==='queued'`), "request card shows queued, not the earlier turn's status");
    assert.equal(await js(`document.querySelector('${docRoot} [data-studio-request-excerpt]').textContent.includes('Done')`), false);
    await sameLocation(standaloneLocation);
    holdNext = true;
    releaseHold();
    releaseHold = undefined;
    await waitFor(() => Boolean(releaseHold), "queued request is now held in its own turn");
    await waitFor(() => js(`document.querySelector('${docRoot} [data-studio-request-status]')?.dataset.studioRequestStatus==='running'`), "queued request card transitions to working");
    await screenshot("document-request-running");
    releaseHold();
    releaseHold = undefined;
    await idle();
    await waitFor(() => js(`document.querySelector('${docRoot} [data-studio-request-status]')?.dataset.studioRequestStatus==='completed'`), "document request card completes");
    replyText = "Unrelated reply";
    await api(`/sessions/${session.id}/submit`, "POST", { clientMessageID: "unrelated-to-document", text: "This is a different request." });
    await idle();
    await navigate({ view: "studio", item: table.id });
    assert.equal(await js(`!!document.querySelector('${tableRoot} [data-studio-request-status]')`), false);
    await navigate({ view: "studio", item: doc.id });
    await waitFor(() => js(`document.querySelector('${docRoot} [data-studio-request-excerpt]')?.textContent==='Done'`), "document retains its own reply after navigation and another request");
    replyText = "Done";
    await screenshot("document-request-completed");
    check("document request progresses from queued to running to completed; other replies and resources do not replace its result");
    check(
      "busy sessions queue selection comments while the user stays in the document",
    );

    // A retry is a new canonical turn with no repeated user message.
    failNext = true;
    await selectParagraph(docRoot, "Updated paragraph.");
    await type("[data-ai-instruction]", "Request with a recoverable failure.");
    await click("[data-ai-request-submit]");
    await waitFor(() => js(`document.querySelector('${docRoot} [data-studio-request-status]')?.dataset.studioRequestStatus==='failed'`), "request card shows the failed attempt");
    const failedRequest = await js(`import('/src/state/aiRequestTargetStore.ts').then(m=>m.useAIRequestTargetStore.getState().requests[${JSON.stringify("studio:" + doc.id)}])`);
    await click(`${docRoot} [data-studio-request-open-session]`);
    await waitFor(() => js("!!document.querySelector('button[aria-label=\"重试本轮\"]')"), "failed conversation exposes retry");
    holdNext = true;
    await click('button[aria-label="重试本轮"]');
    await waitFor(() => Boolean(releaseHold), "retried turn waiting for provider");
    await navigate({ view: "studio", item: doc.id });
    await waitFor(() => js(`document.querySelector('${docRoot} [data-studio-request-status]')?.dataset.studioRequestStatus==='running'`), "returning from conversation retry refreshes the failed card");
    replyText = "Retry completed the requested edit.";
    releaseHold();
    releaseHold = undefined;
    await idle();
    await waitFor(() => js(`document.querySelector('${docRoot} [data-studio-request-status]')?.dataset.studioRequestStatus==='completed' && document.querySelector('${docRoot} [data-studio-request-excerpt]')?.textContent==='Retry completed the requested edit.'`), "request card shows the retry outcome");
    const retried = (await api(`/sessions/${session.id}/turns`)).turns.find((turn) => turn.retryOfTurnID === failedRequest.turnID);
    assert.ok(retried);
    assert.equal(retried.messages.some((message) => message.role === "user"), false);
    replyText = "Done";
    check("failed requests follow canonical retry attempts through working to completed without requiring a duplicate user message");

    queued = [["builtin_request_user_input", {
      title: "Clarify the requested edit", type: "form", waitSeconds: 60,
      steps: [{ id: "wording", type: "text_input", title: "How should the wording change?" }],
    }]];
    await selectParagraph(docRoot, "Updated paragraph.");
    await type("[data-ai-instruction]", "Request needing clarification.");
    await click("[data-ai-request-submit]");
    await waitFor(() => js(`document.querySelector('${docRoot} [data-studio-request-status]')?.dataset.studioRequestStatus==='waiting'`), "blocking question displays Waiting for reply");
    assert.ok(await js(`document.querySelector('${docRoot} [data-studio-request-excerpt]').textContent.includes('打开对话回复')`));
    await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    await screenshot("document-request-waiting");
    // The background-question reminder can cover the compact status card.
    // Dismiss that reminder through its UI before exercising the card's link.
    if (await js("[...document.querySelectorAll('[data-sonner-toast] button')].some(e=>e.textContent==='忽略提示')")) {
      await waitFor(() => js("(()=>{const b=[...document.querySelectorAll('[data-sonner-toast] button')].find(e=>e.textContent==='忽略提示');return b && b.getBoundingClientRect().bottom<=innerHeight && b.closest('[data-sonner-toast]').getAnimations({subtree:true}).every(a=>a.playState==='finished');})()"), "question reminder finishes entering the viewport");
      await clickText("忽略提示", "[data-sonner-toast] button");
      await waitFor(() => js("!document.querySelector('[data-sonner-toast][data-visible=true]')"), "question reminder dismissed");
    }
    await click(`${docRoot} [data-studio-request-open-session]`);
    await waitFor(() => js("!!document.querySelector('[data-input-flow-panel] input')"), "bound conversation shows the actual question");
    await type("[data-input-flow-panel] input", "Make it shorter.");
    holdNext = true;
    await click("[data-input-flow-entry] button");
    await waitFor(() => Boolean(releaseHold), "clarification answer resumes provider processing");
    await navigate({ view: "studio", item: doc.id });
    await waitFor(() => js(`document.querySelector('${docRoot} [data-studio-request-status]')?.dataset.studioRequestStatus==='running'`), "answered question resumes Working");
    replyText = `Updated after clarification.\n${"long-identifier-".repeat(60)}\n${"Detailed reply.\n".repeat(50)}`;
    releaseHold();
    releaseHold = undefined;
    await idle();
    await waitFor(() => js(`document.querySelector('${docRoot} [data-studio-request-status]')?.dataset.studioRequestStatus==='completed' && document.querySelector('${docRoot} [data-studio-request-excerpt]')?.textContent.startsWith('Updated after clarification.')`), "clarified request displays its final reply");
    check("blocking questions show Waiting for reply; opening the conversation and answering resumes the same request");
    assert.equal(await js(`(()=>{const e=document.querySelector('${docRoot} [data-studio-request-excerpt] span');return e.scrollWidth<=e.clientWidth && e.clientHeight<=parseFloat(getComputedStyle(e).lineHeight)*2+1;})()`), true, "long reply stays within two lines and the card width");
    await click(`${docRoot} [data-studio-request-excerpt]`);
    assert.equal(await js("!!document.querySelector('[data-studio-request-popover]')"), false, "long reply stays a preview without expanded details");
    await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    await screenshot("document-request-long-reply");
    replyText = "Done";
    check("long replies remain two lines in the status card without a details popover");

    await require("./selection-actions.cjs")({ api, js, waitFor, click, check, screenshot, window });

    const originalMarkdown = "Heading\n=======\n\nTarget paragraph.\n";
    const normalizedDoc = await api("/studio/items", "POST", {
      kind: "page",
      name: "Markdown source positions",
      body: originalMarkdown,
    });
    const normalizedRoot = `[data-page="${normalizedDoc.id}"]`;
    await navigate({ view: "studio", item: normalizedDoc.id });
    await selectParagraph(normalizedRoot, "Target paragraph.");
    assert.equal(
      await js(
        "document.querySelector('[data-studio-conversation-references] [data-studio-reference]').title.split('\\n').slice(2).join('\\n')",
      ),
      "Target paragraph.",
      "selection must use original Markdown positions before any editor rewrite",
    );
    await closeRequest();
    assert.equal(
      (await content(normalizedDoc.id)).body,
      originalMarkdown,
      "selecting must not rewrite source Markdown",
    );
    check(
      "selection positions remain exact when rendered Markdown normalizes source syntax",
    );

    for (const [name, body] of [
      ["entity", "A &amp; B Target paragraph.\n"],
      ["numeric-entity", "A &#128578; B Target paragraph.\n"],
      ["blank-lines", "First.\n\n\n\nTarget paragraph.\n"],
      ["list", "1. First.\n\n   Target paragraph.\n"],
      ["emphasis", "An **emphasized Target paragraph.** suffix.\n"],
    ]) {
      const fixture = await api("/studio/items", "POST", {
        kind: "page",
        name: `Selection ${name}`,
        body,
      });
      const root = `[data-page="${fixture.id}"]`;
      await navigate({ view: "studio", item: fixture.id });
      await waitFor(
        () => js(`!!${visible(root + " .pudding-crepe-content[contenteditable=true]")}`),
        "formatted document ready",
      );
      await js(
        `(()=>{const e=${visible(root + " .pudding-crepe-content[contenteditable=true]")};e.focus();const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);let node;while(node=walker.nextNode()){const start=node.textContent.indexOf('Target paragraph.');if(start<0)continue;const r=document.createRange();r.setStart(node,start);r.setEnd(node,start+'Target paragraph.'.length);getSelection().removeAllRanges();getSelection().addRange(r);e.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));return;}})()`,
      );
      await click(`${root} [data-project-selection-action]:not(:disabled)`);
      assert.equal(
        await js(
          "document.querySelector('[data-studio-conversation-references] [data-studio-reference]').title.split('\\n').slice(2).join('\\n')",
        ),
        "Target paragraph.",
        `exact source selection for ${name}`,
      );
      if (name === "blank-lines") {
        await click("[data-ai-request-session]");
        await type("[data-ai-session-search]", "Studio collaborator");
        await click('[data-ai-session-title="Studio collaborator"]');
        await waitFor(
          () => js("!document.querySelector('[role=listbox]')"),
          "session selector closed",
        );
        await type(
          "[data-ai-instruction]",
          "Comment with original source coordinates.",
        );
        await click("[data-ai-request-submit]");
        await waitFor(
          () => js("!document.querySelector('[data-ai-instruction]')?.value"),
          "original source comment sent",
        );
        await idle();
        const sent = (
          await comments("Comment with original source coordinates.")
        )[0];
        assert.match(sent.text, /"startLine": 5/);
        assert.match(sent.text, /"startColumn": 1/);
        assert.match(sent.text, /"endLine": 5/);
        assert.match(sent.text, /"endColumn": 17/);
        assert.match(sent.text, /"selectedText": "Target paragraph\."/);
      } else {
        await closeRequest();
      }
      assert.equal(
        (await content(fixture.id)).body,
        body,
        "selection leaves original Markdown intact",
      );
    }
    check(
      "Markdown selections preserve original positions across entities, blank lines, lists and emphasis",
    );

    await navigate({ view: "studio", item: normalizedDoc.id });
    await selectParagraph(normalizedRoot, "Target paragraph.");
    await click("[data-ai-request-session]");
    await type("[data-ai-session-search]", "Studio collaborator");
    await click('[data-ai-session-title="Studio collaborator"]');
    await waitFor(
      () => js("!document.querySelector('[role=listbox]')"),
      "session selector closed",
    );
    await type("[data-ai-instruction]", "Wait for local document edits.");
    await js(
      `(()=>{const original=window.fetch;window.__restoreDocumentFetch=()=>{window.fetch=original;};window.fetch=async(...args)=>{if(String(args[0]).endsWith(${JSON.stringify(`/studio/items/${normalizedDoc.id}/content`)}) && (!args[1]?.method || args[1].method==='GET'))await new Promise(resolve=>window.__releaseCommentRead=resolve);return original(...args);};})()`,
    );
    await click("[data-ai-request-submit]");
    await waitFor(
      () => js("typeof window.__releaseCommentRead==='function'"),
      "document read held",
    );
    await js(
      `(()=>{const e=${visible(normalizedRoot + " .pudding-crepe-content[contenteditable=true]")};e.focus();const r=document.createRange();r.selectNodeContents(e.querySelector('p'));getSelection().removeAllRanges();getSelection().addRange(r);})()`,
    );
    await window.webContents.insertText("Newer document edit during read.");
    await js("window.__restoreDocumentFetch();window.__releaseCommentRead()");
    await waitFor(
      () =>
        js(
          "document.querySelector('[data-studio-conversation] [role=alert]')?.textContent.includes('未保存')",
        ),
      "document edit during read rejected",
    );
    assert.equal((await comments("Wait for local document edits.")).length, 0);
    assert.equal(
      await js("document.querySelector('[data-ai-instruction]').value"),
      "Wait for local document edits.",
    );
    await closeRequest();
    check(
      "document comments recheck local edits after reading the saved revision",
    );

    await waitFor(
      async () =>
        (await content(normalizedDoc.id)).body.includes(
          "Newer document edit during read.",
        ),
      "document autosaved",
    );
    await clearQuotes();
    await selectParagraph(normalizedRoot, "Newer document edit during read.");
    await click("[data-ai-request-session]");
    await type("[data-ai-session-search]", "Studio collaborator");
    await click('[data-ai-session-title="Studio collaborator"]');
    await waitFor(
      () => js("!document.querySelector('[role=listbox]')"),
      "session selector closed",
    );
    await type(
      "[data-ai-instruction]",
      "Reject an outdated read after autosave.",
    );
    // The previous autosave also refetches content; do not intercept that read
    // in place of the request preparation read this scenario is testing.
    await waitFor(() => js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.isFetching()===0)`), "autosave refetches settled before holding the selection read");
    await js(
      `(()=>{const original=window.fetch;let held=false;window.__releaseSavedCommentRead=undefined;window.__restoreSavedCommentFetch=()=>{window.fetch=original;};window.fetch=async(...args)=>{const response=await original(...args);if(!held && String(args[0]).endsWith(${JSON.stringify(`/studio/items/${normalizedDoc.id}/content`)}) && (!args[1]?.method || args[1].method==='GET')){held=true;await new Promise(resolve=>window.__releaseSavedCommentRead=resolve);}return response;};})()`,
    );
    await click("[data-ai-request-submit]");
    await waitFor(
      () => js("typeof window.__releaseSavedCommentRead==='function'"),
      "saved revision response held",
    );
    await js(
      `(()=>{const e=${visible(normalizedRoot + " .pudding-crepe-content[contenteditable=true]")};e.focus();const r=document.createRange();r.selectNodeContents(e.querySelector('p'));getSelection().removeAllRanges();getSelection().addRange(r);})()`,
    );
    await window.webContents.insertText("Autosaved newer document text.");
    await waitFor(
      () =>
        js(
          `import('/src/studio/page/drafts.ts').then(m=>!m.usePageDrafts.getState().drafts[${JSON.stringify(normalizedDoc.id)}])`,
        ),
      "newer edit autosaved before read completes",
    );
    assert.ok(
      (await content(normalizedDoc.id)).body.includes(
        "Autosaved newer document text.",
      ),
    );
    await js(
      "window.__restoreSavedCommentFetch();window.__releaseSavedCommentRead()",
    );
    await waitFor(
      () => js("!document.querySelector('[data-ai-request-submit]')?.disabled"),
      "outdated read settled",
    );
    assert.equal(
      (await comments("Reject an outdated read after autosave.")).length,
      0,
      "an old response must not validate a selection after newer edits have autosaved",
    );
    assert.ok(
      await js(
        "document.querySelector('[data-studio-conversation] [role=alert]')?.textContent.includes('内容已变化')",
      ),
    );
    await closeRequest();
    check(
      "comments reject delayed saved revisions after newer document edits have autosaved",
    );

    // Standalone requests use the author; workspace references always use the current conversation.
    await turn([
      [
        "builtin_page_create",
        { name: "AI authored document", body: "Authored paragraph." },
      ],
    ]);
    const authored = (await api("/studio/items")).items.find(
      (item) => item.name === "AI authored document",
    );
    assert.equal(authored.sourceSessionID, session.id);
    const authoredRoot = `[data-page="${authored.id}"]`;
    // /sessions intentionally omits child sessions. Keep the author resolvable by its ID.
    await js(
      `(()=>{const original=window.fetch;window.__restoreSessionList=()=>{window.fetch=original;};window.fetch=async (...args)=>{const response=await original(...args);if(String(args[0]).endsWith('/sessions') && (!args[1]?.method || args[1].method==='GET')){const payload=await response.json();payload.sessions=payload.sessions.filter(session=>session.id!==${JSON.stringify(session.id)});return new Response(JSON.stringify(payload),{status:response.status,headers:response.headers});}return response;};})()`,
    );
    await navigate({ view: "studio", item: authored.id });
    await selectParagraph(authoredRoot, "Authored paragraph.");
    await waitFor(
      () =>
        js(
          "document.querySelector('[data-ai-request-session]')?.textContent.includes('Studio collaborator')",
        ),
      "author conversation selected",
    );
    assert.ok(
      await js(
        "document.querySelector('[data-studio-conversation]').textContent.includes('作者对话')",
      ),
    );
    assert.equal(await js("!!document.querySelector('[data-ai-request-reference]')"), false,
      "standalone Studio does not add references to an unseen conversation");
    await closeRequest();
    await waitFor(
      () => js("!document.querySelector('[data-studio-conversation]')"),
      "standalone mini collapsed",
    );
    await js("window.__restoreSessionList()");
    const reader = await api("/sessions", "POST", {
      title: "Document reader",
      provider: "p4-smoke",
      model: "p4",
    });
    const readerMount = await api(
      `/sessions/${reader.id}/studio/items/${authored.id}/open`,
      "POST",
      {},
    );
    await navigate({ session: reader.id });
    await js(
      `import('/src/state/workspaceStore.ts').then(w=>{w.setWorkspaceOpen(${JSON.stringify(reader.id)},true);w.setWorkspaceActiveTab(${JSON.stringify(reader.id)},${JSON.stringify("studio:" + readerMount.id)});})`,
    );
    const beforeReaderReference = requests;
    await selectParagraph(authoredRoot, "Authored paragraph.", "[data-project-selection-action]");
    assert.equal(await js("!!document.querySelector('[data-studio-conversation]')"), false);
    assert.equal(requests, beforeReaderReference);
    assert.ok((await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(reader.id)}).studioReferences)`)).some((r) => r.selectedText?.includes("Authored paragraph.")));
    check("standalone requests default to the author while workspace references target the current conversation without submitting");

    // Project Markdown and source editors expose only the reference action.
    const fs = require("node:fs"),
      path = require("node:path");
    const projectRoot = path.join(home, "comment-project");
    fs.mkdirSync(projectRoot);
    fs.writeFileSync(
      path.join(projectRoot, "copy.md"),
      "Project selection text.\n",
    );
    fs.writeFileSync(
      path.join(projectRoot, "copy.txt"),
      "Source selection text.",
    );
    const project = await api("/projects", "POST", {
      name: "Comment files",
      rootDirs: [projectRoot],
    });
    await api(`/sessions/${session.id}`, "PATCH", { projectID: project.id });
    await navigate({ session: session.id });
    for (const name of ["copy.md", "copy.txt"]) {
      await js(
        `import('/src/state/projectRevealStore.ts').then(m=>m.requestProjectFileReveal({sessionID:${JSON.stringify(session.id)},rootPath:${JSON.stringify(projectRoot)},relativePath:${JSON.stringify(name)}}))`,
      );
      const root = `[data-project-document$=":${name}"]`;
      await waitFor(() => js(`!!${visible(root)}`), "project file opened");
      if (name.endsWith(".md")) {
        await waitFor(
          () => js(`!!${visible(root + " .pudding-crepe-content[contenteditable=true]")}`),
          "Markdown file ready",
        );
        await js(
          `(()=>{const e=${visible(root + " .pudding-crepe-content[contenteditable=true]")};e.focus();const r=document.createRange();r.selectNodeContents(e.querySelector('p'));getSelection().removeAllRanges();getSelection().addRange(r);})()`,
        );
        await window.webContents.insertText("Edited project selection text.");
        await selectParagraph(root, "Edited project selection text.", "[data-project-selection-action]");
      } else {
        await waitFor(
          () => js(`!!${visible(root + " .monaco-editor textarea")}`),
          "source editor ready",
        );
        const textBox = await js(
          `(()=>{const e=${visible(root + " .view-line")};const range=document.createRange();range.selectNodeContents(e);const r=range.getBoundingClientRect();return {x:r.left+1,y:r.top+r.height/2,end:r.right+2};})()`,
        );
        const zoom = window.webContents.getZoomFactor();
        const point = (x) => ({
          x: Math.round(x * zoom),
          y: Math.round(textBox.y * zoom),
        });
        window.webContents.sendInputEvent({
          type: "mouseMove",
          ...point(textBox.x),
        });
        window.webContents.sendInputEvent({
          type: "mouseDown",
          ...point(textBox.x),
          button: "left",
          clickCount: 1,
        });
        await js("new Promise(resolve=>requestAnimationFrame(resolve))");
        for (let step = 1; step <= 6; step++) {
          window.webContents.sendInputEvent({
            type: "mouseMove",
            ...point(textBox.x + ((textBox.end - textBox.x) * step) / 6),
            button: "left",
            modifiers: ["leftButtonDown"],
          });
          await js("new Promise(resolve=>requestAnimationFrame(resolve))");
        }
        window.webContents.sendInputEvent({
          type: "mouseUp",
          ...point(textBox.end),
          button: "left",
          clickCount: 1,
        });

        await click(`${root} [data-project-selection-action]`);
      }
      assert.equal(await js(`!!${visible(root + " [data-selection-comment]")}`), false);
      assert.equal(await js("!!document.querySelector('[data-studio-conversation]')"), false);
      const reference = await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(session.id)}).projectReferences.find(r=>r.path===${JSON.stringify(name)}))`);
      assert.equal(reference.path, name);
      assert.equal(reference.startLine, 1);
      assert.equal(reference.sourcePath, path.join(projectRoot, name));
      assert.equal((await comments(`Comment on ${name}.`)).length, 0);
    }
    await screenshot("source-reference-only");
    check("Markdown and source selections only add reference cards to the current conversation, without a request popover or submission");
    await require("./studio-mini-conversation.cjs")({
      api, js, waitFor, click, type, check, screenshot, navigate, selectParagraph, window,
      hold: () => { holdNext = true; }, release: () => releaseHold?.(),
    });
    await require("./ai-request-sessions.cjs")({
      api, js, waitFor, click, type, check, screenshot, window, navigate, selectParagraph,
    });
  } finally {
    releaseHold?.();
    await new Promise((resolve) => provider.close(resolve));
  }
};
