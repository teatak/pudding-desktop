const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { app } = require("electron");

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
  dialog,
  updates,
}) => {
  const navigate = async (search) =>
    js(
      `(async()=>{const {router}=await import('/src/main.tsx');const {invalidateStudioItems}=await import('/src/studio/client.ts');await invalidateStudioItems(router.options.context.queryClient);await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});await router.navigate({to:'/',search:${JSON.stringify(search)}})})()`,
    );
  if (process.env.PUDDING_SMOKE_INPUT_ONLY) {
    await require("./document-input.cjs")({api, js, waitFor, click, window, check, navigate});
    return;
  }
  if (process.env.PUDDING_SMOKE_CODE_ONLY) {
    await require("./document-code-paste.cjs")({api, js, waitFor, click, check, window, navigate});
    return;
  }
  await navigate({ view: "studio" });
  const rendererStart = await js("performance.timeOrigin");
  await click("[data-page-create]");
  await waitFor(
    () =>
      js(
        `Boolean(document.querySelector('[data-page] .pudding-crepe-content[contenteditable="true"]'))`,
      ),
    "native document editor ready",
  );
  const id = await js(
    `document.querySelector('[data-page]').dataset.page`,
  );
  const route = `/studio/items/${id}`;
  const editor = `[data-page="${id}"] .pudding-crepe-content[contenteditable="true"]`;
  const text = () =>
    js(`document.querySelector(${JSON.stringify(editor)}).textContent`);
  const type = async (value, selector = editor) => {
    await js(
      `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getBoundingClientRect().height>0);e.focus();const r=document.createRange();r.selectNodeContents(e);const title=e.querySelector(':scope > [data-page-title]');if(title)r.setStartAfter(title);const s=getSelection();s.removeAllRanges();s.addRange(r)})()`,
    );
    await window.webContents.insertText(value);
  };
  await type("# Page\n\nHuman paragraph.\n\nAI paragraph.");
  await waitFor(
    async () => (await api(route + "/content")).body.includes("AI paragraph."),
    "typing autosaves to Core",
  );
  const initial = await api(route + "/content");
  assert.equal((await api(route)).kind, "page");
  assert.equal(await js("performance.timeOrigin"), rendererStart,
    "first Markdown editor load and autosave must not reload the renderer with HMR enabled");
  check("first Markdown editor load and edit keep the renderer alive with an empty Vite cache and HMR enabled");
  check(
    "create opens an editable native document and typing autosaves without a chat",
  );

  let step = 0,
    editText = "AI revised paragraph.";
  const failures = [];
  const provider = http.createServer(async (req, res) => {
    try {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const send = (delta, finish) =>
        res.write(
          `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
        );
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      let name, args;
      if (!body.tools.some((t) => t.function.name === "builtin_page_edit")) {
        name = "builtin_plugin_load";
        args = { plugin_id: "page-authoring" };
      } else if (step === 0) {
        name = "builtin_doc_read"; // Shipped alias; only page_* is advertised.
        args = { item_id: id };
        step++;
      } else if (step === 1) {
        const calls = body.messages.flatMap(message => message.tool_calls || []);
        assert.ok(calls.some(call => call.function?.name === "builtin_page_read"));
        assert.ok(!calls.some(call => /^builtin_(doc|note)_/.test(call.function?.name || "")));
        name = "builtin_page_edit";
        const read = JSON.parse([...body.messages].reverse().find(message => message.role === "tool").content);
        args = {
          item_id: id,
          action: "begin",
          expected_hash: read.contentHash,
          target: "AI paragraph.",
        };
        step++;
      } else if (step === 2) {
        const lease = JSON.parse([...body.messages].reverse().find(message => message.role === "tool").content);
        assert.ok(lease.operationID && lease.leaseToken, JSON.stringify(lease));
        name = "builtin_page_edit";
        args = { item_id: id, action: "commit", operation_id: lease.operationID, lease_token: lease.leaseToken, replacement: editText };
        step++;
      }
      if (name)
        send(
          {
            tool_calls: [
              {
                index: 0,
                id: `doc-${step}-${name}`,
                type: "function",
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
          "tool_calls",
        );
      else send({ content: "文档已更新" }, "stop");
      res.end("data: [DONE]\n\n");
    } catch (error) {
      failures.push(error.message);
      res.destroy(error);
    }
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  try {
    await api("/providers", "POST", {
      id: "document-smoke",
      displayName: "Document smoke",
      protocol: "openai-compatible",
      baseURL: `http://127.0.0.1:${provider.address().port}/v1`,
      apiKey: "fixture",
      models: [
        {
          id: "doc",
          contextWindow: 64000,
          capabilities: { tools: true },
          limits: { maxOutputTokens: 2048 },
        },
      ],
    });
    const session = await api("/sessions", "POST", {
      title: "Document author",
      provider: "document-smoke",
      model: "doc",
    });
    const mount = await api(
      `/sessions/${session.id}/studio/items/${id}/open`,
      "POST",
      {},
    );
    await navigate({ session: session.id });
    await js(
      `(async()=>{const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${JSON.stringify(session.id)},true);w.setWorkspaceActiveTab(${JSON.stringify(session.id)},${JSON.stringify("studio:" + mount.id)})})()`,
    );
    await waitFor(
      () =>
        js(
          `Boolean([...document.querySelectorAll(${JSON.stringify(editor)})].find(e=>e.getBoundingClientRect().height>0))`,
        ),
      "same document in session workspace",
    );
    const turn = await api(`/sessions/${session.id}/submit`, "POST", {
      clientMessageID: "doc-edit",
      text: `请修改 @page/${id}(Page)`,
    });
    await waitFor(async () => {
      assert.deepEqual(failures, []);
      return (
        (await api(`/sessions/${session.id}/turns/${turn.turnID}`)).status ===
        "completed"
      );
    }, "Chat mode document tool completes");
    await waitFor(
      () =>
        js(
          `Array.from(document.querySelectorAll(${JSON.stringify(editor)})).every(e=>e.textContent.includes('AI revised paragraph.'))`,
        ),
      "both editors receive AI edit through SSE",
    );
    const changed = await api(route + "/content");
    assert.ok(changed.body.includes("Human paragraph."));
    const versions = await api(route + "/revisions");
    assert.ok(
      versions.revisions.some(
        (r) =>
          r.author?.sessionID === session.id &&
          r.author?.turnID === turn.turnID,
      ),
    );
    assert.equal((await api(`/sessions/${session.id}`)).activeMode, "chat");
    check(
      "Chat AI edits a referenced document without Code or approval; both views update and version records session + turn",
    );

    // A dirty buffer survives an external change; loading latest archives it.
    await navigate({ view: "studio", item: id });
    await type("# Unsaved human version\n");
    const remoteBody = changed.body + "\nExternal addition.\n";
    await api(route + "/content", "PUT", {
      clientRequestID: "external",
      expectedHash: changed.contentHash,
      body: remoteBody,
    });
    await js(
      `(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio',${JSON.stringify(id)},'content']})})()`,
    );
    await waitFor(
      () => js(`Boolean(document.querySelector('[data-page-conflict]'))`),
      "dirty edit conflict",
    );
    await clickText("查看差异", "[data-page-conflict] button");
    await waitFor(
      () => js(`Boolean(document.querySelector('[role="dialog"]'))`),
      "conflict diff",
    );
    await window.webContents.sendInputEvent({
      type: "keyDown",
      keyCode: "Escape",
    });
    await window.webContents.sendInputEvent({
      type: "keyUp",
      keyCode: "Escape",
    });
    await waitFor(
      () => js(`!document.querySelector('[data-slot="dialog-overlay"]')`),
      "diff dialog closes",
    );
    await clickText("载入最新", "[data-page-conflict] button");
    await waitFor(
      () => js(`!document.querySelector('[data-page-conflict]')`),
      "latest loaded",
    );
    assert.ok((await text()).includes("External addition."));
    const history = await api(route + "/revisions");
    const bodies = await Promise.all(
      history.revisions.map((r) => api(route + "/revisions/" + r.hash)),
    );
    assert.ok(
      bodies.some((r) => r.revision.body.includes("Unsaved human version")),
    );
    assert.equal((await api(route + "/content")).body, remoteBody);
    check(
      "conflict comparison and load-latest preserve the dirty human version without overwriting external changes",
    );

    await type("# Keep my version\n");
    const externalAgain = remoteBody + "\nSecond external edit.\n";
    await api(route + "/content", "PUT", {
      clientRequestID: "external-again",
      expectedHash: (await api(route + "/content")).contentHash,
      body: externalAgain,
    });
    await js(
      `(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio',${JSON.stringify(id)},'content']})})()`,
    );
    await waitFor(
      () => js(`Boolean(document.querySelector('[data-page-conflict]'))`),
      "second dirty conflict",
    );
    await clickText("保存我的内容", "[data-page-conflict] button");
    await waitFor(
      () => js(`!document.querySelector('[data-page-conflict]')`),
      "keep mine resolved",
    );
    assert.ok((await api(route + "/content")).body.includes("Keep my version"));
    const retained = await api(route + "/revisions");
    const retainedBodies = await Promise.all(
      retained.revisions.map((r) => api(route + "/revisions/" + r.hash)),
    );
    assert.ok(retainedBodies.some((r) => r.revision.body === externalAgain));
    check(
      "keep-mine replaces the working body with explicit consent and keeps the external version in history",
    );

    // Restore appends a fresh revision.
    await click(`[data-page="${id}"] [data-native-history-trigger]`);
    await click("[data-native-history-version]");
    await click(`[data-native-version="${initial.revisionID}"]`);
    await waitFor(() => js("!!document.querySelector('[data-native-restore]:not(:disabled)')"), "history version loaded");
    await click("[data-native-restore]");
    await waitFor(
      async () => (await api(route + "/content")).body === initial.body,
      "restore body",
    );
    const restored = await api(route + "/content");
    assert.notEqual(restored.revisionID, initial.revisionID);
    await waitFor(
      async () =>
        !(await js("!!document.querySelector('[data-native-history]')")) &&
        (await text()).includes("Human paragraph.") &&
        !(await text()).includes("Keep my version"),
      "restored document is rendered and history popover closed",
    );
    check("version history shows diffs and restoring creates a new version");

    // Pasted local image is item-owned; remote images never reach the network.
    const network = [];
    window.webContents.session.webRequest.onBeforeRequest(
      { urls: ["https://document-image.invalid/*"] },
      (details, callback) => {
        network.push(details.url);
        callback({ cancel: true });
      },
    );
    for (const rich of [true, false]) {
      const payload = `<img src="https://document-image.invalid/paste-${rich}.png" onerror="window.__docPasteUnsafe=1">`;
      await js(
        `(()=>{const e=document.querySelector(${JSON.stringify(editor)});e.focus();const range=document.createRange();range.selectNodeContents(e);range.collapse(false);getSelection().removeAllRanges();getSelection().addRange(range);const data=new DataTransfer();data.setData('text/plain',${JSON.stringify(payload)});if(${rich})data.setData('text/html','<pre>Copied HTML source</pre>');e.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))})()`,
      );
      await waitFor(
        async () => (await api(route + "/content")).body.includes(payload),
        "pasted HTML remains Markdown source",
      );
      assert.deepEqual(
        network,
        [],
        "clipboard HTML cannot start a remote image request",
      );
      assert.equal(
        await js("window.__docPasteUnsafe"),
        undefined,
        "clipboard event handlers cannot execute",
      );
    }
    check(
      "rich and plain clipboard HTML stays source text without scripts or remote requests",
    );
    // Resolve a visible body target and check hit testing before dispatching.
    // Page names are metadata; the editor contains only ordinary body blocks.
    const drop = async (selector, plain) => {
      const hit = await js(`(() => {
        const e = [...document.querySelectorAll(${JSON.stringify(editor)})].find(e => e.checkVisibility());
        e.focus();
        const target = e.querySelector(${JSON.stringify(selector)});
        if (!target) throw new Error('Missing drop target');
        target.scrollIntoView({ block: 'center' });
        const range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(false);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        const rect = target.getBoundingClientRect();
        const x = rect.right - 2, y = rect.y + rect.height / 2;
        const caret = document.caretRangeFromPoint(x, y);
        if (!caret || !target.contains(caret.startContainer)) throw new Error('Drop target outside editor');
        const node = target.tagName === 'P' ? 'paragraph' : target.tagName;
        const hit = document.elementFromPoint(x, y);
        if (!hit || !(hit === target || target.contains(hit))) throw new Error('Drop target obscured');
        const before = e.innerHTML;
        const data = new DataTransfer();
        if (${JSON.stringify(plain)}) data.setData('text/plain', ${JSON.stringify(plain)});
        data.setData('text/html', '<img src="https://document-image.invalid/drop.png" onerror="window.__docDropUnsafe=1">');
        e.dispatchEvent(new DragEvent('drop', {
          dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y,
        }));
        return { node, before, after: e.innerHTML };
      })()`);
      assert.equal(hit.node, 'paragraph');
      if (!plain) assert.deepEqual(hit.after, hit.before, 'ignored drop cannot modify the editor');
    };
    assert.equal(await js(`!!document.querySelector(${JSON.stringify(editor)}).querySelector('[data-page-title]')`), false, 'Page has no synthetic title node');
    for (const plain of ["Dropped text.", ""]) {
      const before = await api(route + "/content");
      await drop(':scope > p', plain);
      if (plain)
        await waitFor(
          async () => (await api(route + "/content")).body.includes(plain),
          "HTML drop inserts its plain text in the body",
        );
      await js(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      );
      if (!plain) assert.equal((await api(route + "/content")).contentHash, before.contentHash, 'HTML-only drop leaves the body unchanged');
      assert.deepEqual(network, [], "dropped HTML cannot request remote images");
      assert.equal(await js("window.__docDropUnsafe"), undefined);
    }
    check(
      "body accepts plain text drops; HTML-only drops are ignored without scripts or remote images",
    );
    await js(
      `(async()=>{const e=[...document.querySelectorAll(${JSON.stringify(editor)})].find(e=>e.getBoundingClientRect().height>0);e.focus();const r=document.createRange();r.selectNodeContents(e.querySelector('p'));r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),c=>c.charCodeAt(0));const data=new DataTransfer();data.items.add(new File([bytes],'paste.png',{type:'image/png'}));e.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))})()`,
    );
    await waitFor(
      async () =>
        /assets\/[a-f0-9]{64}\.png/.test((await api(route + "/content")).body),
      "paste image stored as relative asset",
    );
    const withImage = await api(route + "/content");
    const remoteMarkdown =
      withImage.body +
      '\n![Remote](https://document-image.invalid/leak.png)\n\n<img src="https://document-image.invalid/raw.png" onerror="window.__docUnsafe=1">\n';
    await api(route + "/content", "PUT", {
      clientRequestID: "images",
      expectedHash: withImage.contentHash,
      body: remoteMarkdown,
    });
    await js(
      `(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio',${JSON.stringify(id)},'content']})})()`,
    );
    await waitFor(
      () =>
        js(
          `Boolean(document.querySelector('[data-page] img[src^="blob:"]'))`,
        ),
      "pasted asset rendered",
    );
    assert.deepEqual(network, []);
    assert.equal(await js("window.__docUnsafe"), undefined);
    check(
      "pasted image persists as an item asset; remote Markdown and HTML images do not load",
    );

    const exportPath = path.join(home, "export.md");
    const originalDialog = dialog.showSaveDialog;
    dialog.showSaveDialog = async () => ({
      canceled: false,
      filePath: exportPath,
    });
    try {
      await click(`[data-page="${id}"] [data-editor-file-menu]`);
      await clickText("导出 Markdown", '[role="menuitem"]');
      await waitFor(() => fs.existsSync(exportPath), "native Markdown export");
    } finally {
      dialog.showSaveDialog = originalDialog;
    }
    assert.equal(
      fs.readFileSync(exportPath, "utf8"),
      (await api(route + "/content")).body,
    );
    await screenshot("native-document");
    window.webContents.reload();
    await waitFor(
      () =>
        js(
          `Boolean(document.querySelector('[data-page] img[src^="blob:"]'))`,
        ),
      "reload preserves document and image",
    );
    assert.deepEqual(network, []);
    check(
      "native export matches Markdown and reload restores document and local image",
    );

    step = 0;
    editText = "Scheduled edit with the window hidden.";
    const task = await api("/scheduled-tasks", "POST", {
      sessionID: session.id,
      requestID: "scheduled-document",
      name: "Update document",
      prompt: `Read and edit @page/${id}(Page)`,
      schedule: {
        kind: "once",
        timezone: "UTC",
        at: new Date(Date.now() + 1500).toISOString(),
      },
    });
    window.hide();
    try {
      await waitFor(
        async () => (await api(route + "/content")).body.includes(editText),
        "scheduled document edit without a visible window",
      );
      await waitFor(
        async () =>
          (await api(`/scheduled-tasks/${task.id}/runs`)).runs.some(
            (run) => run.source === "scheduled" && run.status === "completed",
          ),
        "scheduled turn completed",
      );
    } finally {
      window.showInactive();
      window.webContents.focus();
    }
    await waitFor(
      async () => (await text()).includes(editText),
      "focus refreshes scheduled edit",
    );
    check(
      "scheduled Chat task reads and edits the document with the window hidden; focus loads its changes",
    );

    await require("./document-code-paste.cjs")({api, js, waitFor, click, check, window, navigate, network});

    await require("./document-input.cjs")({
      api,
      js,
      waitFor,
      click,
      window,
      check,
      navigate,
    });

    // No document view remains mounted: the app must still protect this buffer.
    const closed = await api("/studio/items", "POST", {
      kind: "page",
      name: "Closed draft",
      body: "Saved text.\n",
    });
    const closedRoute = `/studio/items/${closed.id}`;
    const closedEditor = `[data-page="${closed.id}"] .pudding-crepe-content[contenteditable="true"]`;
    await navigate({ view: "studio", item: closed.id });
    await waitFor(
      () =>
        js(
          `document.querySelector(${JSON.stringify(closedEditor)})?.textContent.includes('Saved text.')`,
        ),
      "close regression editor ready",
    );
    await js(
      `(()=>{const e=document.querySelector(${JSON.stringify(closedEditor)});e.focus();const range=document.createRange();range.selectNodeContents(e);const title=e.querySelector(':scope > [data-page-title]');if(title)range.setStartAfter(title);getSelection().removeAllRanges();getSelection().addRange(range);const data=new DataTransfer();data.setData('text/plain',${JSON.stringify("Saved **clipboard** text.\n")});e.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))})()`,
    );
    await waitFor(
      async () =>
        (await api(closedRoute + "/content")).body.trim() ===
        "Saved **clipboard** text.",
      "Markdown paste replaces selected text",
    );
    check(
      "pasting Markdown replaces the selection and preserves its formatting",
    );
    const closedBase = await api(closedRoute + "/content");
    await type("Unsaved text after closing.\n", closedEditor);
    await api(closedRoute + "/content", "PUT", {
      clientRequestID: "closed-external",
      expectedHash: closedBase.contentHash,
      body: "External change.\n",
    });
    await navigate({ view: "studio", item: closed.id });
    await waitFor(
      () =>
        js(
          `Boolean(document.querySelector('[data-page="${closed.id}"] [data-page-conflict]'))`,
        ),
      "conflicting draft ready",
    );
    await click(
      `[data-studio-tab="${closed.id}"] .pudding-workspace-tab-close`,
    );
    await waitFor(
      () => js(`!document.querySelector('[data-page="${closed.id}"]')`),
      "all views of dirty document unmounted",
    );
    await js("window.__closedDraftMarker = true");
    let reloadPrevented = false;
    const onPrevented = () => {
      reloadPrevented = true;
    };
    window.webContents.on("will-prevent-unload", onPrevented);
    try {
      window.webContents.reload();
      await waitFor(
        () => reloadPrevented,
        "dirty closed tab prevents renderer reload",
      );
    } finally {
      window.webContents.off("will-prevent-unload", onPrevented);
    }
    assert.equal(await js("window.__closedDraftMarker"), true);
    let quitPrevented = false;
    const onQuitPrevented = () => {
      quitPrevented = true;
    };
    window.webContents.on("will-prevent-unload", onQuitPrevented);
    try {
      app.quit();
      await waitFor(
        () => quitPrevented,
        "dirty document prevents application quit",
      );
    } finally {
      window.webContents.off("will-prevent-unload", onQuitPrevented);
    }
    assert.equal(window.isDestroyed(), false);
    assert.ok(
      (await api("/studio/items")).items.some((item) => item.id === closed.id),
      "daemon survives a blocked quit",
    );
    if (process.platform === "darwin") {
      window.close();
      await waitFor(
        () => !window.isVisible(),
        "blocked quit restores normal close-to-hide behavior",
      );
      assert.equal(window.isDestroyed(), false);
      window.showInactive();
      window.webContents.focus();
    }
    check(
      "blocked application quit leaves the window and daemon usable and restores normal window closing",
    );
    assert.equal(
      await updates.beforeInstall(),
      false,
      "dirty draft cancels update restart before stopping services",
    );
    assert.equal(window.isDestroyed(), false);
    assert.ok(
      (await api("/studio/items")).items.some((item) => item.id === closed.id),
    );
    check(
      "a dirty document cancels update restart and keeps its daemon available",
    );
    if (process.platform === "darwin") {
      window.webContents.send("pudding:shell:fullscreen", true);
      await waitFor(
        () => js("document.documentElement.hasAttribute('data-fullscreen')"),
        "fullscreen subscription survives blocked unload",
      );
      window.webContents.send("pudding:shell:fullscreen", false);
      await waitFor(
        () => js("!document.documentElement.hasAttribute('data-fullscreen')"),
        "fullscreen subscription remains current",
      );
    }
    await navigate({ view: "studio", item: closed.id });
    await waitFor(
      () =>
        js(
          `document.querySelector(${JSON.stringify(closedEditor)})?.textContent.includes('Unsaved text after closing.')`,
        ),
      "reopening retains dirty text",
    );
    await clickText(
      "载入最新",
      `[data-page="${closed.id}"] [data-page-conflict] button`,
    );
    await waitFor(
      () =>
        js(
          `!document.querySelector('[data-page="${closed.id}"] [data-page-conflict]')`,
        ),
      "closed draft archived before loading latest",
    );
    const closedVersions = await api(closedRoute + "/revisions");
    const closedBodies = await Promise.all(
      closedVersions.revisions.map((r) =>
        api(closedRoute + "/revisions/" + r.hash),
      ),
    );
    assert.ok(
      closedBodies.some((r) =>
        r.revision.body.includes("Unsaved text after closing."),
      ),
    );
    window.webContents.reload();
    await waitFor(
      () =>
        js(
          `window.__closedDraftMarker === undefined && document.querySelector(${JSON.stringify(closedEditor)})?.textContent.includes('External change.')`,
        ),
      "reload allowed after preserving the draft",
    );
    check(
      "closed dirty tabs block reload; reopening restores the buffer and resolving the conflict preserves it before reload",
    );

    const archiveBase = await api(closedRoute + "/content");
    await type("Retain this text when archiving.\n", closedEditor);
    await api(closedRoute + "/content", "PUT", {
      clientRequestID: "archive-external",
      expectedHash: archiveBase.contentHash,
      body: "External change before archiving.\n",
    });
    await navigate({ view: "studio", item: closed.id });
    await waitFor(() => js(`Boolean(document.querySelector('[data-page="${closed.id}"] [data-page-conflict]'))`), "dirty document before archive");
    await click(`[data-studio-tab="${closed.id}"] .pudding-workspace-tab-close`);
    const archiveButton = `li:has([data-studio-list-item="${closed.id}"]) button[aria-label="归档"]`;
    await click(archiveButton);
    await waitFor(() => js(`Boolean([...document.querySelectorAll('[data-sonner-toast]')].find(el => el.textContent.includes('未保存'))) && !document.querySelector(${JSON.stringify(archiveButton)})?.disabled`), "archive reports the unsaved conflict");
    assert.ok((await api("/studio/items")).items.some(item => item.id === closed.id), "conflicted draft stays active");
    await navigate({ view: "studio", item: closed.id });
    await waitFor(() => js(`document.querySelector(${JSON.stringify(closedEditor)})?.textContent.includes('Retain this text when archiving.')`), "failed archive retains buffer");
    await clickText("载入最新", `[data-page="${closed.id}"] [data-page-conflict] button`);
    await waitFor(() => js(`!document.querySelector('[data-page="${closed.id}"] [data-page-conflict]')`), "conflicted draft preserved before archiving");
    await click(archiveButton);
    await waitFor(async () => (await api("/studio/items?scope=archived")).items.some(item => item.id === closed.id), "document archived from sidebar");
    await waitFor(() => js(`!document.querySelector('[data-studio-list-item="${closed.id}"]') && !document.querySelector('[role="alertdialog"]')`), "archive acknowledged without confirmation");
    await js("window.__archiveDraftMarker = true");
    window.webContents.reload();
    await waitFor(() => js("window.__archiveDraftMarker === undefined && Boolean(document.querySelector('[data-studio]'))"), "safely archived draft no longer blocks reload");
    check("archive preserves a conflicted draft and only proceeds after resolution, without a confirmation dialog");
    assert.equal(
      await updates.beforeInstall(),
      true,
      "clean document allows update shutdown",
    );
    assert.equal(window.isDestroyed(), true);
    await assert.rejects(api("/studio/items"), /fetch failed/);
    check(
      "approved update restart closes the window before stopping the daemon",
    );
  } finally {
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
  }
};
