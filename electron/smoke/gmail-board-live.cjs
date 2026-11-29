const { hubWidgetDirectory } = require("./hub-widget-source.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { createHash, randomUUID } = require("node:crypto");
const {
  webContents,
  nativeTheme,
  clipboard,
  ClipboardItem,
} = require("electron");

module.exports = async ({
  api,
  js,
  waitFor,
  click,
  check,
  screenshot,
  token,
  reportDir,
  window,
}) => {
  const q = JSON.stringify,
    hash = (s) => createHash("sha256").update(s).digest("hex");
  const calls = [];
  let fail = false,
    slow = false,
    slowStarted = false,
    dense = false;
  let copiedError;
  const clipboardBefore = await Promise.all(
    (await clipboard.read()).map(
      async (item) =>
        new ClipboardItem(
          Object.fromEntries(
            await Promise.all(
              item.types.map(async (type) => [type, await item.getType(type)]),
            ),
          ),
        ),
    ),
  );
  const upstream = http.createServer((req, res) => {
    const account = req.headers["x-fixture-account"];
    const url = new URL(req.url, "http://localhost");
    calls.push({ account, path: url.pathname, method: req.method });
    res.setHeader("Content-Type", "application/json");
    if (fail) {
      res.statusCode = 503;
      res.end(q({ error: "Mailbox temporarily unavailable. ".repeat(200) }));
      return;
    }
    if (!["a", "b"].includes(account)) {
      res.statusCode = 401;
      res.end(q({ error: "Unknown fixture account" }));
      return;
    }
    let result;
    if (url.pathname.endsWith("/profile"))
      result = { emailAddress: account + "@example.com" };
    else if (url.pathname.endsWith("/threads"))
      result = {
        threads: (url.searchParams.get("pageToken")
          ? ["t4"]
          : dense
            ? Array.from({ length: 20 }, (_, i) => "t" + (i + 1))
            : ["t1", "t2", "t3"]
        ).map((id) => ({ id })),
        ...(url.searchParams.get("pageToken")
          ? {}
          : { nextPageToken: "page2" }),
      };
    else {
      const id = url.pathname.split("/").pop(),
        full = url.searchParams.get("format") === "full";
      const subject =
        id === "t1"
          ? "周五方案评审，请确认参会"
          : id === "t2"
            ? "项目合同与后续跟进事项：这是一个用于测试省略号的长邮件主题，不能撑破卡片布局"
            : id === "t3"
              ? "本周工作摘要"
              : "下一页的邮件";
      result = {
        id,
        messages: [
          {
            id: "m" + id,
            snippet: `${account.toUpperCase()} 账号的邮件摘要。请确认评审时间，并在周五前回复。`,
            internalDate: "1792800000000",
            labelIds: ["INBOX", "UNREAD"],
            payload: {
              mimeType: "text/html",
              headers: [
                { name: "Subject", value: subject },
                { name: "From", value: `Alice <alice-${account}@example.com>` },
                { name: "To", value: account + "@example.com" },
              ],
              ...(full
                ? {
                    body: {
                      data: Buffer.from(
                        `<p>${account.toUpperCase()} 账号独立正文。</p><p>请周五 15:00 参加方案评审。</p>${"<p>评审安排：请提前阅读附件中的设计说明，准备意见与待确认事项。会议后会发出纪要与下一步计划。</p>".repeat(40)}<script>window.mailScriptRan=true</script><img src="https://example.invalid/tracker.png" onerror="window.mailScriptRan=true">`,
                      ).toString("base64url"),
                    },
                  }
                : {}),
            },
          },
        ],
      };
    }
    if (slow && account === "a" && url.pathname.endsWith("/threads")) {
      slowStarted = true;
      setTimeout(() => res.end(q(result)), 1500);
    } else res.end(q(result));
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  try {
    const yaml = `id: gmail\nname: Gmail fixture\nversion: 1.0.0\nauth:\n  required: true\n  methods:\n    - id: fixture\n      type: header\n      header: X-Fixture-Account\n      label: Fixture account\n      default: true\nendpoints:\n  gmail_rest:\n    kind: rest\n    url: http://127.0.0.1:${upstream.address().port}\n`;
    await api("/plugins/install", "POST", {
      packageJSON: q({
        kind: "pudding.plugin.package",
        schema_version: 1,
        plugin: { id: "gmail", name: "Gmail fixture", version: "1.0.0" },
        files: [{ path: "plugin.yaml", content: yaml }],
      }),
    });
    for (const account of ["a", "b"])
      await api("/plugin-connections/gmail-" + account, "PUT", {
        pluginID: "gmail",
        name: "Gmail " + account.toUpperCase(),
        authMethodID: "fixture",
        authType: "header",
        token: account,
      });
    const raw = fs.readFileSync(
      path.join(hubWidgetDirectory(process.env.PUDDING_HUB_DIR, "gmail-board"), "dev/gmail-board.pudding-widget.json"),
      "utf8",
    );
    const pkg = JSON.parse(raw);
    let item = await api("/studio/items/install", "POST", {
      packageJSON: raw,
      packageHash: hash(raw),
      registryURL: "https://teatak.github.io/pudding-hub/widgets/registry.json",
      packageID: pkg.id,
      version: pkg.version,
      mode: "install",
      clientRequestID: randomUUID(),
      locale: "zh-CN",
    });
    const built = await js(
      `import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`,
    );
    assert.equal(built.ok, true, q(built.diagnostics));
    item = await api(`/studio/items/${item.id}/activate`, "POST", {
      expectedRevision: item.revision,
      revisionHash: item.headRevision,
    });
    const session = await api("/sessions", "POST", {
      title: "Gmail 看板真实验收",
      provider: process.env.PUDDING_MUSIC_PROFILE,
      model: "deepseek-flash",
    });
    const mount = await api(
      `/sessions/${session.id}/studio/items/${item.id}/open`,
      "POST",
      {},
    );
    await js(
      `(async()=>{const {router}=await import('/src/main.tsx');const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(session.id)},true);w.setWorkspaceActiveTab(${q(session.id)},${q("studio:" + mount.id)});await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{session:${q(session.id)}}});})()`,
    );
    const selector = `webview[data-widget-ready="true"][data-session-id="${session.id}"][data-widget-guest^="${item.id}:"]`;
    let page;
    const ready = async (account) =>
      waitFor(
        async () => {
          const id = await js(
            `document.querySelector(${q(selector)})?.getWebContentsId()`,
          );
          if (id) page = webContents.fromId(id);
          return (
            page &&
            !page.isDestroyed() &&
            (await page.executeJavaScript(
              `document.querySelector('.gb-account')?.textContent===${q(account + "@example.com")}&&document.querySelectorAll('.gb-status-tabs [role=tab]').length===4&&document.querySelector('.gb-page-info').textContent.includes('3')`,
            ))
          );
        },
        "Gmail " + account + " ready",
      );
    async function switchAccount(account) {
      await click('[data-studio-widget-toolbar] [role="combobox"]');
      await waitFor(
        () =>
          js(
            `!![...document.querySelectorAll('[role="option"]')].find(e=>e.textContent.includes(${q("Gmail " + account.toUpperCase())}))`,
          ),
        "account choices",
      );
      await js(
        `[...document.querySelectorAll('[role="option"]')].find(e=>e.textContent.includes(${q("Gmail " + account.toUpperCase())})).click()`,
      );
      await ready(account);
    }
    await waitFor(
      () =>
        js(
          "!!document.querySelector('[data-studio-widget-toolbar] [role=combobox]')",
        ),
      "host account selector",
    );
    await switchAccount("a");
    const tools = (name, args = {}) =>
      js(
        `import('/src/mcp/widgetInteractionTools.ts').then(m=>m.createWidgetInteractionTools(${q(token)}).find(t=>t.name===${q(name)}).handler(${q({ ...args, _pudding_session_id: session.id })}))`,
      );
    const data = (r) => {
      assert.notEqual(r.isError, true, q(r));
      return JSON.parse(r.content[0].text);
    };
    const target = async () =>
      data(await tools("widget_targets")).targets.find(
        (t) => t.itemID === item.id,
      );
    const invoke = async (name, input = {}) => {
      const t = await target();
      const obs = data(
        await tools("widget_observe", {
          targetID: t.targetID,
          include: ["interfaces"],
        }),
      );
      return data(
        await tools("widget_invoke", {
          targetID: t.targetID,
          name,
          input,
          expectedStateVersion: obs.stateVersion,
        }),
      ).result;
    };
    const before = await invoke("getBoard");
    assert.equal(before.account, "a@example.com");
    await invoke("listThreads", { account: before.account });
    await invoke("updateCards", {
      account: before.account,
      expectedStorageVersion: before.storageVersion,
      updates: [{ id: "t1", status: "reply", note: "A-only note" }],
    });
    let version = (await invoke("getBoard")).storageVersion;
    await invoke("saveReplyDraft", {
      account: before.account,
      expectedStorageVersion: version,
      id: "t1",
      draft: { subject: "A only", body: "A private draft" },
    });
    const oldTarget = (await target()).targetID;
    await switchAccount("b");
    assert.notEqual((await target()).targetID, oldTarget);
    let b = await invoke("readThread", { account: "b@example.com", id: "t1" });
    assert.equal(b.draft, null);
    assert.equal(b.note, "");
    assert.equal(b.status, "todo");
    await invoke("saveReplyDraft", {
      account: b.account,
      expectedStorageVersion: b.storageVersion,
      id: "t1",
      draft: { subject: "B only", body: "B private draft" },
    });
    const wrong = await tools("widget_invoke", {
      targetID: (await target()).targetID,
      name: "saveReplyDraft",
      expectedStateVersion: 0,
      input: {
        account: "a@example.com",
        expectedStorageVersion: b.storageVersion,
        id: "t1",
        draft: null,
      },
    });
    assert.equal(wrong.isError, true);
    await switchAccount("a");
    const a = await invoke("readThread", {
      account: "a@example.com",
      id: "t1",
    });
    assert.equal(a.draft.body, "A private draft");
    assert.equal(a.note, "A-only note");
    check(
      "Host switches real plugin bindings; same thread IDs retain account-specific notes, statuses and drafts",
    );
    await page.executeJavaScript(
      "document.querySelector('#gb-tab-reply').click()",
      true,
    );
    await waitFor(
      () =>
        page.executeJavaScript(
          "document.querySelectorAll('.gb-card').length===1 && !!document.querySelector('[data-thread-id=t1]')",
        ),
      "status tab filters the one-column list",
    );
    await page.executeJavaScript(
      "document.querySelector('[data-thread-id=t1]').click()",
      true,
    );
    await waitFor(
      () =>
        page.executeJavaScript("!!document.querySelector('.gb-messages pre')"),
      "thread detail",
    );
    assert.match(
      await page.executeJavaScript(
        "document.querySelector('.gb-messages pre').textContent",
      ),
      /周五 15:00/,
    );
    assert.equal(
      await page.executeJavaScript(
        "!!window.mailScriptRan||!!document.querySelector('.gb-messages img')",
      ),
      false,
    );
    await page.executeJavaScript(
      "document.querySelector('#gb-tab-todo').click()",
      true,
    );
    await waitFor(
      () =>
        page.executeJavaScript(
          "document.querySelectorAll('.gb-card').length===2 && !document.querySelector('.gb-detail')",
        ),
      "status switch clears the previous reader",
    );
    await page.executeJavaScript(
      "document.querySelector('[data-thread-id=t2]').click()",
      true,
    );
    await waitFor(
      () =>
        page.executeJavaScript(
          "document.querySelector('.gb-thread-title')?.textContent.includes('项目合同')",
        ),
      "list stays usable beside reader",
    );
    await page.executeJavaScript(
      "document.querySelector('[data-thread-id=t3]').click()",
      true,
    );
    await waitFor(
      () =>
        page.executeJavaScript(
          "document.querySelector('.gb-thread-title')?.textContent==='本周工作摘要'",
        ),
      "another list row replaces the right reader",
    );
    await page.executeJavaScript(
      "document.querySelector('#gb-tab-todo').focus()",
      true,
    );
    page.sendInputEvent({ type: "keyDown", keyCode: "Right" });
    page.sendInputEvent({ type: "keyUp", keyCode: "Right" });
    await waitFor(
      () =>
        page.executeJavaScript(
          "document.querySelector('#gb-tab-reply').getAttribute('aria-selected')==='true'",
        ),
      "keyboard status tabs",
    );
    await page.executeJavaScript(
      "document.querySelector('[data-thread-id=t1]').click()",
      true,
    );
    await waitFor(
      () =>
        page.executeJavaScript("!!document.querySelector('.gb-form textarea')"),
      "form loaded",
    );
    check(
      "Status tabs filter one list; keyboard navigation and direct mail switching work alongside the right reader",
    );
    await page.executeJavaScript(
      "document.querySelectorAll('.gb-detail-tabs button')[1].click()",
      true,
    );
    await page.executeJavaScript(
      `(()=>{const el=document.querySelector('.gb-form textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'A UI note');el.dispatchEvent(new Event('input',{bubbles:true}));})()`,
      true,
    );
    await waitFor(
      () =>
        page.executeJavaScript(
          "!document.querySelector('.gb-save button').disabled",
        ),
      "UI note dirty",
    );
    await page.executeJavaScript(
      "document.querySelector('.gb-save button').click()",
      true,
    );
    await waitFor(
      () =>
        page.executeJavaScript(
          "document.querySelector('.gb-save button').disabled",
        ),
      "UI note saved",
    );
    assert.equal(
      (await invoke("readThread", { account: "a@example.com", id: "t1" })).note,
      "A UI note",
    );
    await js(
      `import('/src/state/workspaceStore.ts').then(m=>m.setWorkspacePresentation(${q(session.id)},'focused'))`,
    );
    await page.executeJavaScript(
      "document.querySelectorAll('.gb-detail-tabs button')[0].click()",
      true,
    );
    const layout = [];
    for (const locale of ["zh-CN", "zh-TW", "en"]) {
      await js(
        `import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`,
      );
      await waitFor(
        () =>
          page.executeJavaScript(
            `document.querySelector('.gb-save button')?.textContent===${q(locale === "en" ? "Save" : locale === "zh-TW" ? "儲存" : "保存")}`,
          ),
        "locale " + locale,
      );
      for (const theme of ["light", "dark"]) {
        nativeTheme.themeSource = theme;
        await page.executeJavaScript(
          `document.documentElement.style.colorScheme=${q(theme)}`,
        );
        for (const width of [520, 1200, 1700]) {
          await page.setZoomFactor(1);
          window.setSize(width, 1000);
          await new Promise((r) => setTimeout(r, 120));
          const dim = await page.executeJavaScript(
            "({width:innerWidth,scroll:document.documentElement.scrollWidth,detail:document.querySelector('.gb-detail').getBoundingClientRect().toJSON(),height:innerHeight,detailScroll:document.querySelector('.gb-detail-scroll').scrollHeight,detailClient:document.querySelector('.gb-detail-scroll').clientHeight,inbox:document.querySelector('.gb-inbox').getBoundingClientRect().toJSON(),workspace:document.querySelector('.gb-workspace').getBoundingClientRect().toJSON(),background:getComputedStyle(document.body).backgroundColor})",
          );
          assert.ok(dim.scroll <= dim.width + 2, q(dim));
          assert.equal(dim.detail.y, dim.inbox.y, q(dim));
          assert.equal(dim.detail.height, dim.inbox.height, q(dim));
          assert.ok(dim.detail.x >= dim.inbox.right, q(dim));
          assert.ok(dim.detail.width >= 320 && dim.inbox.width >= 280, q(dim));
          assert.ok(
            dim.detailScroll > dim.detailClient,
            "long messages scroll inside reader",
          );
          layout.push({ locale, theme, width, ...dim });
        }
      }
    }
    window.setSize(1700, 1100);
    await page.executeJavaScript(
      "document.querySelector('.gb-detail-top button').click()",
      true,
    );
    await js("import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))");
    await screenshot("gmail-board-dark");
    nativeTheme.themeSource = "light";
    await page.executeJavaScript(
      "document.documentElement.style.colorScheme='light'",
    );
    await screenshot("gmail-board-light");
    fs.writeFileSync(path.join(reportDir, "gmail-layout.json"), q(layout));
    await js(
      `import('/src/state/workspaceStore.ts').then(m=>m.setWorkspacePresentation(${q(session.id)},'standard'))`,
    );
    check(
      "Three languages, light/dark and narrow/wide layout; HTML mail converted to inert text",
    );
    // An old account's late refresh must not repopulate the new account.
    slow = true;
    await page.executeJavaScript(
      "document.querySelector('.gb-refresh').click()",
      true,
    );
    await waitFor(() => slowStarted, "old account request in flight");
    await switchAccount("b");
    await new Promise((r) => setTimeout(r, 1800));
    slow = false;
    assert.equal(
      await page.executeJavaScript(
        "document.querySelector('.gb-account').textContent",
      ),
      "b@example.com",
    );
    assert.ok(
      !(
        await page.executeJavaScript(
          "document.querySelector('.gb-workspace').innerText",
        )
      ).includes("A 账号"),
    );
    check(
      "Delayed response from the previous binding cannot replace the new account",
    );
    const boardBeforeError = await page.executeJavaScript(
      "document.querySelector('.gb-workspace').getBoundingClientRect().toJSON()",
    );
    fail = true;
    await page.executeJavaScript(
      "document.querySelector('.gb-refresh').click()",
      true,
    );
    await waitFor(
      () => page.executeJavaScript("!!document.querySelector('.gb-error')"),
      "upstream error",
    );
    await page.executeJavaScript(
      "document.querySelector('.gb-error summary').click()",
      true,
    );
    const errorHeight = await page.executeJavaScript(
      "document.querySelector('.gb-error textarea').getBoundingClientRect().height",
    );
    assert.ok(errorHeight <= 142, "long errors stay scrollable");
    await screenshot("gmail-board-error");
    assert.deepEqual(
      await page.executeJavaScript(
        "document.querySelector('.gb-workspace').getBoundingClientRect().toJSON()",
      ),
      boardBeforeError,
      "error must not move or resize the board",
    );
    copiedError = await page.executeJavaScript(
      "document.querySelector('.gb-error textarea').value",
    );
    await page.executeJavaScript(
      "document.querySelector('.gb-copy-row button').click()",
      true,
    );
    await waitFor(
      async () => (await clipboard.readText()) === copiedError,
      "real sandbox clipboard copy",
    );
    assert.equal(
      await page.executeJavaScript(
        "document.querySelector('.gb-copy-row button').innerText",
      ),
      "已复制",
    );
    await page.executeJavaScript(
      "window.originalCopyCommand=document.execCommand;document.execCommand=()=>false;document.querySelector('.gb-copy-row button').click();document.execCommand=window.originalCopyCommand;delete window.originalCopyCommand",
      true,
    );
    assert.match(
      await page.executeJavaScript(
        "document.querySelector('.gb-copy-row [role=status]').textContent",
      ),
      /Ctrl/,
    );
    assert.equal(
      await page.executeJavaScript(
        "document.querySelector('.gb-error textarea').selectionEnd",
      ),
      copiedError.length,
    );
    assert.equal(
      await js("!!document.querySelector('[data-widget-error=runtime]')"),
      false,
    );
    check(
      "Error copy reaches the real system clipboard; denial selects text with keyboard instructions instead of throwing",
    );
    fail = false;
    await page.executeJavaScript(
      "document.querySelector('.gb-refresh').click()",
      true,
    );
    await waitFor(
      () => page.executeJavaScript("!document.querySelector('.gb-error')"),
      "read recovery",
    );
    check(
      "UI saves share the model write path; long upstream errors are bounded and recoverable",
    );
    // The actual model operates only through public widget interfaces.
    const prompt =
      "这是 Gmail 看板真实会话验收。只用 widget_targets/widget_observe/widget_invoke 读取并操作当前打开的 Gmail 看板，不要读源码，不要创建或打开其它页面。先 getBoard、listThreads 和 readThread，确认当前邮箱账号。把主题为“周五方案评审，请确认参会”的会话改为待跟进（followUp），跟进日期 2026-11-06，备注“Flash 真实验收”，再保存本地回复草稿，主题“Re: 周五方案评审”，正文“确认参加周五 15:00 的评审。”。每次修改使用最近读取返回的 storageVersion，必要时重新读。最后 readThread 核对草稿和状态。不要发送邮件，不要修改其它会话，不需要向我确认。";
    const turn = await js(
      `import('/src/api/client.ts').then(m=>m.submitMessage(${q(token)},${q(session.id)},${q({ clientMessageID: randomUUID(), parts: [{ type: "text", text: prompt }] })}))`,
    );
    await waitFor(
      async () => {
        const t = await api(`/sessions/${session.id}/turns/${turn.turnID}`);
        assert.ok(!["failed", "cancelled"].includes(t.status), q(t));
        return t.status === "completed";
      },
      "DeepSeek Flash Gmail board turn",
      360000,
    );
    const history = await api(`/sessions/${session.id}/messages`);
    fs.writeFileSync(
      path.join(reportDir, "gmail-board-live-session.json"),
      q({
        sessionID: session.id,
        model: "deepseek-flash",
        messages: history.messages,
      }),
      { mode: 0o600 },
    );
    const parts = history.messages.flatMap((m) => m.parts || []);
    assert.ok(
      parts.some((p) => p.type === "tool_use" && p.name === "widget_invoke"),
    );
    const failures = parts.filter(
      (p) => p.type === "tool_result" && p.ok === false,
    );
    assert.deepEqual(failures, [], "model tool calls should succeed");
    b = await invoke("readThread", { account: "b@example.com", id: "t1" });
    assert.equal(b.status, "followUp");
    assert.equal(b.note, "Flash 真实验收");
    assert.equal(b.followUpAt, "2026-11-06");
    assert.equal(b.draft.body, "确认参加周五 15:00 的评审。");
    await switchAccount("a");
    assert.equal(
      (await invoke("readThread", { account: "a@example.com", id: "t1" })).draft
        .body,
      "A private draft",
    );
    assert.ok(
      calls.every((c) => c.method === "GET"),
      "no remote mailbox writes",
    );
    check(
      "Actual DeepSeek Flash reads the bound account, updates follow-up, saves and verifies local draft; other account untouched",
    );
    fs.writeFileSync(
      path.join(reportDir, "gmail-board-requests.json"),
      q(calls),
    );
    await page.executeJavaScript(
      "document.querySelector('#gb-tab-todo').click()",
      true,
    );
    dense = true;
    await page.executeJavaScript(
      "document.querySelector('.gb-refresh').click()",
      true,
    );
    await waitFor(
      () =>
        page.executeJavaScript(
          "document.querySelectorAll('.gb-card').length===19",
        ),
      "dense mailbox",
    );
    await js(
      `import('/src/state/workspaceStore.ts').then(m=>m.setWorkspacePresentation(${q(session.id)},'focused'))`,
    );
    window.setSize(1500, 1000);
    await new Promise((r) => setTimeout(r, 200));
    const denseLayout = await page.executeJavaScript(
      `(()=>{const board=document.querySelector('.gb-workspace'), cards=document.querySelector('.gb-cards');return {appBottom:document.querySelector('.gb-app').getBoundingClientRect().bottom,height:innerHeight,top:board.getBoundingClientRect().top,cardHeight:document.querySelector('.gb-card').getBoundingClientRect().height,scroll:cards.scrollHeight,client:cards.clientHeight,snippets:document.querySelectorAll('.gb-card > p').length}})()`,
    );
    assert.equal(
      denseLayout.snippets,
      19,
      "Gmail message-level snippets render in the active status tab",
    );
    assert.ok(
      denseLayout.scroll > denseLayout.client,
      "long column owns its scroll",
    );
    assert.ok(denseLayout.appBottom <= denseLayout.height + 1, q(denseLayout));
    assert.ok(
      denseLayout.top < 160 && denseLayout.cardHeight < 190,
      q(denseLayout),
    );
    await screenshot("gmail-board-dense-light");
    await page.executeJavaScript(
      "document.querySelector('[data-thread-id=t2]').click()",
      true,
    );
    await waitFor(
      () =>
        page.executeJavaScript("!!document.querySelector('.gb-messages pre')"),
      "dense reader",
    );
    await screenshot("gmail-board-reader-light");
    nativeTheme.themeSource = "dark";
    await page.executeJavaScript(
      "document.documentElement.style.colorScheme='dark'",
    );
    await screenshot("gmail-board-reader-dark");
    await page.executeJavaScript(
      "document.querySelectorAll('.gb-detail-tabs button')[1].click()",
      true,
    );
    await waitFor(
      () =>
        page.executeJavaScript(
          "document.querySelector('.gb-form')?.hidden===false",
        ),
      "organize tab",
    );
    await screenshot("gmail-board-organize-dark");
    check(
      "20 realistic messages grouped by tabs, one compact list and independent right reading pane",
    );
    await screenshot("gmail-board-live-complete");
  } finally {
    if (copiedError && (await clipboard.readText()) === copiedError) {
      if (clipboardBefore.length) await clipboard.write(clipboardBefore);
      else clipboard.clear();
    }
    nativeTheme.themeSource = "system";
    await new Promise((r) => {
      upstream.close(r);
      upstream.closeAllConnections();
    });
  }
};
