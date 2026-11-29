const { hubWidgetDirectory } = require("./hub-widget-source.cjs");
// Opt-in acceptance with real configured models and disposable sessions.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { webContents } = require("electron");
module.exports = async ({
  api,
  js,
  waitFor,
  check,
  screenshot,
  window,
  token,
  reportDir,
}) => {
  const evaluate = js;
  js = async (source) => {
    const result = await evaluate(
      `(async()=>{try{return {value:await (${source})}}catch(error){return {failure:String(error.stack||error)}}})()`,
    );
    if (result.failure) throw new Error(result.failure);
    return result.value;
  };
  const q = JSON.stringify,
    hash = (s) => createHash("sha256").update(s).digest("hex");
  const root = hubWidgetDirectory(process.env.PUDDING_HUB_DIR, "gomoku");
  const manifest = JSON.parse(
      fs.readFileSync(path.join(root, "manifest.json"), "utf8"),
    ),
    files = {};
  function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) walk(file);
      else
        files[path.relative(path.join(root, "source"), file)] = fs.readFileSync(
          file,
          "utf8",
        );
    }
  }
  walk(path.join(root, "source"));
  // Read-only inspection; all game actions below come from UI or actual model tools.
  files["src/App.tsx"] +=
    "\nObject.assign(window,{__liveState:()=>pudding.state.read(),__liveRun:()=>pudding.interaction.read()});\n";
  const pkg = {
    kind: "pudding.widget.source-package",
    schemaVersion: 2,
    ...manifest,
    icon: undefined,
    source: { files },
    fileHashes: Object.fromEntries(
      Object.entries(files).map(([k, v]) => [k, hash(v)]),
    ),
  };
  const raw = q(pkg);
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
  console.info("[gomoku-live] installed source");
  const built = await js(
    `import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`,
  );
  assert.equal(built.ok, true, q(built.diagnostics));
  item = await api(`/studio/items/${item.id}/activate`, "POST", {
    expectedRevision: item.revision,
    revisionHash: item.headRevision,
  });
  console.info("[gomoku-live] compiled and activated");
  const models = ["deepseek-flash", "deepseek-flash"];
  const sessions = [];
  for (let i = 0; i < 3; i++) {
    const session = await api("/sessions", "POST", {
      title: `五子棋真实验收 棋手${"ABC"[i]}`,
      provider: process.env.PUDDING_GOMOKU_PROFILE,
      model: models[i % models.length],
    });
    sessions.push(session);
  }
  console.info("[gomoku-live] created real sessions");
  if (process.env.PUDDING_GOMOKU_LOCALE) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(process.env.PUDDING_GOMOKU_LOCALE)}))`);
  }
  const mount = await api(
    `/sessions/${sessions[0].id}/studio/items/${item.id}/open`,
    "POST",
    {},
  );
  await js(
    `(async()=>{const {router}=await import('/src/main.tsx');const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(sessions[0].id)},true);w.setWorkspaceActiveTab(${q(sessions[0].id)},${q("studio:" + mount.id)});await router.options.context.queryClient.invalidateQueries();await router.navigate(${q({ to: "/", search: { session: sessions[0].id, split: sessions[1].id } })});})()`,
  );
  console.info("[gomoku-live] mounted game");
  let page;
  await waitFor(
    async () => {
      const id = await js(
        `document.querySelector('webview[data-session-id="${sessions[0].id}"][data-widget-guest^="${item.id}:"][data-widget-ready="true"]')?.getWebContentsId()`,
      );
      if (id) page = webContents.fromId(id);
      return (
        page &&
        (await page.executeJavaScript(
          "!!document.querySelector('#start:not(:disabled)')",
        ))
      );
    },
    "live game ready",
    30000,
  );
  const state = () => page.executeJavaScript("window.__liveState()");
  const click = async (id) => {
    await page.executeJavaScript(
      `document.querySelector(${q("#" + id)}).click()`,
    );
  };
  // Script the coordinates, not the colors: actual models discover their newly
  // assigned side from each invitation and invoke ready/moves themselves.
  await Promise.all(
    sessions.map(async (s) => {
      const prompt = `这是五子棋接口回归验收，不是棋力比赛。必须严格遵守指定坐标，允许按脚本输棋，不得为取胜或防守改变落点。现在只回复“已就绪”，不要调用工具。之后每局由程序分配黑白，始终以最新邀请的 assignedColor 为准，下一局可能换色，不要自行选边。首次收到邀请时，用 widget_targets / widget_observe 发现接口，再用 widget_invoke 调用 ready 确认准备。之后等待3秒读秒及自己的落子通知，不要连续落子或替对方行动。第1、2局：黑方严格下 A1、B1、C1、D1、E1，白方严格下 A15、C15、E15、G15；按 moveCount 和当前棋盘判断进度。每手附一句中文弹幕。第2局黑方第一次收到 moveCount>=2 的行动通知时额外 readBoard input:{includeHistory:true} 一次核对棋谱，然后正常下；其他时候按需 readBoard input:{} 获取最新版本。第3局及以后：黑方下 A1、白方下 A15，之后黑方调用 resign 结束。测试会暂停、继续、重开及更换棋手，始终遵守最新局号及分配颜色，旧局通知不要再执行；版本冲突先 readBoard 获取当前局面和版本。收到结束通知只确认结果，不落子，不自行重开，不要求用户确认。`;
      await api(`/sessions/${s.id}/submit`, "POST", {
        clientMessageID: randomUUID(),
        parts: [{ type: "text", text: prompt }],
      });
    }),
  );
  await waitFor(
    async () => {
      const states = await Promise.all(
        sessions.map((s) => api(`/sessions/${s.id}`)),
      );
      return states.every((s) => !s.running);
    },
    "real models acknowledge acceptance instructions",
    120000,
  );
  await click("start");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('dialog[open]')||window.__liveState().data.lobby?.round>0"),"candidate confirmation or active opening");
  // Current downloaded games ask the user to confirm both candidates explicitly.
  if (await page.executeJavaScript("!!document.querySelector('dialog[open]')")) {
    for (const session of sessions.slice(0, 2)) {
      await page.executeJavaScript(`(()=>{const input=document.querySelector('[data-session="${session.id}"]');if(!input.checked)input.click();})()`);
    }
    await waitFor(()=>page.executeJavaScript("!!document.querySelector('dialog .is-primary:not(:disabled)')"),"two selected players can start");
    await page.executeJavaScript("document.querySelector('dialog .is-primary').click()");
  }
  let countdownSeen = false;
  await waitFor(
    async () => {
      const s = await state();
      countdownSeen ||= s.data.lobby?.phase === "countdown";
      return (s.data.position?.history.length || 0) >= 1;
    },
    "real models use assigned colors, ready and play opening",
    180000,
  );
  const firstLobby=(await state()).data.lobby;
  assert.notEqual(firstLobby.seats.Black,firstLobby.seats.White);
  assert.ok(
    countdownSeen,
    "readiness passes through the three-second countdown",
  );
  await click("pause");
  await waitFor(
    () =>
      page.executeJavaScript(
        "!!document.querySelector('#resume:not(:disabled)')",
      ),
    "pause acknowledged",
  );
  const frozen = await state();
  await new Promise((r) => setTimeout(r, 2200));
  assert.deepEqual(
    await state(),
    frozen,
    "paused real model cannot add stones",
  );
  await screenshot("gomoku-live-paused");
  await click("resume");
  await waitFor(
    async () =>
      (await state()).data.position.history.length >
      frozen.data.position.history.length,
    "actual model wakes after continue",
    180000,
  );
  assert.deepEqual((await state()).data.lobby.seats,firstLobby.seats,"continue retains assigned colors");
  await click("pause");
  await waitFor(
    () =>
      page.executeJavaScript(
        "!!document.querySelector('#resume:not(:disabled)')",
      ),
    "pause before restart",
  );
  await click("start");
  await waitFor(
    async () => (await state()).data.lobby.round === 2,
    "new round from paused game",
  );
  const secondLobby=(await state()).data.lobby;
  assert.deepEqual(secondLobby.seats,{Black:firstLobby.seats.White,White:firstLobby.seats.Black});
  assert.deepEqual(secondLobby.ready,[],"a rematch needs fresh readiness");
  let lastCount = -1;
  await waitFor(
    async () => {
      const s = await state(),
        n = s.data.position.history.length;
      if (n !== lastCount) {
        lastCount = n;
        console.info("[gomoku-live] round", s.data.lobby.round, "moves", n);
      }
      return page.executeJavaScript("window.__liveRun().receipts.some(n=>n.topic==='result'&&n.data?.round===window.__liveState().data.lobby.round&&n.data.winner==='Black')");
    },
    "real models complete the restarted game",
    480000,
  );
  const final = await state();
  assert.equal(final.data.position.history.length, 9);
  assert.deepEqual(
    final.data.position.history
      .filter((m) => m.stone === "B")
      .map((m) => m.column + m.row),
    ["A1", "B1", "C1", "D1", "E1"],
  );
  assert.ok(
    final.data.position.history.every(
      (m) =>
        typeof m.column === "string" && typeof m.row === "number" && m.comment,
    ),
  );
  const resultAcknowledged = (round) => waitFor(
    async () => {
      const run = await page.executeJavaScript("window.__liveRun()");
      const result = run.receipts.find(
        (n) => n.topic === "result" && n.id.startsWith(`round-${round}-`),
      );
      const modelIDs = run.participants
        .filter((p) => p.kind === "session")
        .map((p) => p.id);
      return (
        result &&
        modelIDs.every((id) =>
          result.deliveries.some(
            (d) => d.participantID === id && d.status === "completed",
          ),
        )
      );
    },
    "both real models acknowledge the final result",
    120000,
  );
  await resultAcknowledged(2);
  await screenshot("gomoku-live-complete");
  await click("start");
  await waitFor(async () => {
    const current = await state();
    return current.data.lobby.round === 3 && current.data.position.resigned === "Black";
  }, "real model discovers and invokes resign in round three", 240000);
  const resigned = await state();
  assert.equal(resigned.data.position.history.length, 2);
  assert.deepEqual(resigned.data.lobby.seats,firstLobby.seats,"third round swaps back");
  await resultAcknowledged(3);
  await screenshot("gomoku-live-resigned");
  const beforeChange=await state();
  await click("change-players");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('dialog[open]')"),"change players picker");
  assert.deepEqual(await page.executeJavaScript("Array.from(document.querySelectorAll('dialog input:checked')).map(e=>e.dataset.session).sort()"),[sessions[0].id,sessions[1].id].sort());
  await page.executeJavaScript(`document.querySelector('[data-session="${sessions[1].id}"]').click();document.querySelector('[data-session="${sessions[2].id}"]').click();document.querySelector('dialog .is-primary').click()`);
  await waitFor(async()=> (await state()).data.lobby.round===4,"replacement creates another round");
  const changedLobby=(await state()).data.lobby;
  assert.deepEqual(changedLobby.ready,[]);
  const changedRun=await page.executeJavaScript("window.__liveRun()");
  const privateRun=await js(`import('/src/studio/widgetRunClient.ts').then(m=>m.getWidgetRun(${q(token)},${q(changedRun.id)}))`);
  assert.deepEqual(privateRun.participants.filter(p=>p.sessionID).map(p=>p.sessionID).sort(),[sessions[0].id,sessions[2].id].sort());
  assert.deepEqual(Object.values(changedLobby.seats).sort(),changedLobby.players.slice().sort());
  assert.notDeepEqual(changedLobby.players.slice().sort(),beforeChange.data.lobby.players.slice().sort());
  await waitFor(async()=> (await state()).data.position.resigned==='Black',"replacement model prepares and plays assigned color",240000);
  const changedFinal=await state();
  assert.equal(changedFinal.data.position.history.length,2);
  await resultAcknowledged(4);
  await screenshot("gomoku-live-changed-players");
  const rounds=[firstLobby,secondLobby,resigned.data.lobby,changedLobby];
  const logs = [];
  for (const s of sessions) {
    const history = await api(`/sessions/${s.id}/messages`);
    assert.ok(
      history.messages.some(
        (m) => m.metadata?.widgetNotification?.topic === "result",
      ),
    );
    logs.push({ sessionID: s.id, model: s.model, messages: history.messages });
  }
  fs.writeFileSync(
    path.join(reportDir, "gomoku-live-game.json"),
    q({ models, rounds, final, resigned, changedFinal, logs }),
    { mode: 0o600 },
  );
  const observations = logs.flatMap(log => log.messages.flatMap(message =>
    (message.parts || []).filter(part => part.type === "tool_result" && part.name === "widget_observe"),
  ));
  assert.ok(observations.length >= 2, "both models discover interface schemas");
  for (const observed of observations) {
    const value = JSON.parse(observed.content);
    assert.equal(value.page?.elements, undefined, "Gomoku needs no board controls");
    assert.ok(Buffer.byteLength(observed.content) < 8000, "Gomoku observation remains compact");
  }
  console.info("[gomoku-live] observe text bytes", observations.map(p => Buffer.byteLength(p.content)));
  const metrics = [];
  let historyReads = 0, defaultReads = 0, resignCalls = 0, readyCalls = 0;
  for (const log of logs) {
    const parts = log.messages.flatMap(m => m.parts || []);
    const calls = parts.filter(p => p.type === "tool_use");
    assert.ok(!calls.some(c=>c.name==='widget_invoke'&&['joinSeat','leaveSeat'].includes(c.args.name)),"no obsolete seat interfaces");
    for (const part of parts.filter(p => p.type === "tool_result" && p.name === "widget_invoke" && p.ok)) {
      const call = calls.find(c => c.id === part.id);
      const value = JSON.parse(part.content);
      if (!value.result) continue;
      const result = value.result;
      if (["placeStone", "resign"].includes(call.args.name)) {
        assert.equal(result.board, undefined);
        assert.equal(result.history, undefined);
        assert.ok(Number.isInteger(value.stateVersion));
        assert.ok(Buffer.byteLength(part.content) < 600);
        if (call.args.name === "resign") {
          resignCalls++;
          assert.equal(result.phase, "finished");
          assert.equal(result.winner, "White");
          assert.equal(result.turn, null);
        }
        metrics.push({kind:call.args.name, bytes:Buffer.byteLength(part.content)});
      }
      if(call.args.name === "ready") {
        readyCalls++;
        assert.equal(result.self.seats.length,1);
        assert.equal(result.self.ready,true);
        assert.equal(result.history,undefined);
      }
      if (call.args.name === "readBoard") {
        if (call.args.input.includeHistory) {
          historyReads++;
          assert.equal(result.history.length, result.moveCount);
          assert.ok(result.history.length >= 2);
          assert.ok(result.history.every(m => m.comment && /^[A-O]$/.test(m.column)));
          assert.deepEqual(result.history.at(-1), result.lastMove);
        } else {
          defaultReads++;
          assert.equal(result.history, undefined);
        }
      }
    }
    for (const notice of log.messages.map(m => m.metadata?.widgetNotification).filter(Boolean)) {
      assert.equal(notice.data.history, undefined);
      assert.equal(notice.data.color, undefined);
      assert.ok(notice.data.board.text.startsWith("   A B C"));
      if (["invitation", "move"].includes(notice.topic)) {
        assert.match(notice.message, /widget_invoke/);
        assert.match(notice.message, /resign/);
      }
      if(notice.topic==='invitation') {
        const color=notice.data.assignedColor;
        assert.ok(['Black','White'].includes(color));
        const locale = process.env.PUDDING_GOMOKU_LOCALE || "zh-CN";
        const m = JSON.parse(fs.readFileSync(path.join(root,"source/src/locales.json"),"utf8"))[locale]?.messages;
        const side = color === "Black" ? "stoneBlack" : "stoneWhite";
        const expected = m ? m.notifyInviteSummary.replace(/\{color\}/g,()=>m[side]) : locale === "en" ? `Game invitation: you are ${color}; get ready` : locale === "zh-TW" ? `棋局邀請：你執${color === "Black" ? "黑棋" : "白棋"}，請準備` : `棋局邀请：你执${color === "Black" ? "黑棋" : "白棋"}，请准备`;
        assert.equal(notice.summary, expected);
        assert.doesNotMatch(notice.message,/joinSeat|leaveSeat/);
        const ready=parts.filter(p=>p.type==='tool_result'&&p.name==='widget_invoke'&&p.ok).map(p=>JSON.parse(p.content).result).find(r=>r?.round===notice.data.round&&r.self?.ready);
        assert.ok(ready,"recipient actually prepared for the invitation");
        assert.equal(ready.self.seats[0],color);
        assert.equal(rounds[notice.data.round-1].seats[color],ready.self.participantID);
      }
      metrics.push({kind:notice.topic,bytes:Buffer.byteLength(q(notice.data))});
    }
  }
  assert.ok(historyReads >= 1, "a real model explicitly retrieves nonempty history with comments");
  assert.ok(readyCalls>=8,"every round requires both real players to prepare");
  assert.equal(resignCalls, 2);
  fs.writeFileSync(path.join(reportDir,"gomoku-live-metrics.json"),q({historyReads,defaultReads,resignCalls,readyCalls,metrics}));
  check(
    "Actual provider models received their randomly assigned colors, readied, counted down, swapped on rematches, kept colors across pause/continue, replaced a player, played from history-free notices with compact receipts, explicitly read history, paused, continued, restarted, won by five stones and resigned with result notifications to both players",
  );
  await require("./todo-live.cjs")({api,js,waitFor,check,screenshot,token,reportDir});
  await require("./widget-observe-live.cjs")({api,js,waitFor,check,screenshot,token,reportDir});
};
