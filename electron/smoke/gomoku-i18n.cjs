const assert = require("node:assert/strict");

module.exports = async ({api,js,page,call,invoke,target,first,second,waitFor,check,screenshot}) => {
  const q = JSON.stringify;
  const locales = [
    {locale:"en", play:"Black to move", invite:color=>`Game invitation: you are ${color}; get ready`, move:"White to move", coordinates:"row: integer (1–15)", turn:"Not your turn", result:"Match finished: Hub player A $& $$ {result} wins"},
    {locale:"zh-TW", play:"黑方回合", invite:color=>`棋局邀請：你執${color==="Black"?"黑棋":"白棋"}，請準備`, move:"等待白方落子", coordinates:"row: 整數 (1–15)", turn:"還沒輪到你", result:"本局結束，Hub player A $& $$ {result}獲勝"},
    {locale:"zh-CN", play:"黑方回合", invite:color=>`棋局邀请：你执${color==="Black"?"黑棋":"白棋"}，请准备`, move:"等待白方落子", coordinates:"row: 整数 (1–15)", turn:"还没轮到你", result:"本局结束，Hub player A $& $$ {result}获胜"},
  ];
  const fs = require("node:fs"), path = require("node:path");
  const catalogs = JSON.parse(fs.readFileSync(path.join(process.env.PUDDING_HUB_DIR, "extensions/widgets/gomoku/source/src/locales.json"), "utf8"));
  const integers = { ja: "整数", ko: "정수", es: "entero", de: "Ganzzahl", fr: "entier" };
  const fill = (text, params) => text.replace(/\{(\w+)\}/g, (token, key) => params[key] ?? token);
  for (const locale of ["ja", "ko", "es", "de", "fr"]) {
    const { messages: m, errors } = catalogs[locale];
    locales.push({ locale, play: fill(m.turnToMove, {color:m.colorBlack}),
      invite: color => fill(m.notifyInviteSummary, {color:color === "Black" ? m.stoneBlack : m.stoneWhite}),
      move: fill(m.notifyWaitingMoveSummary, {color:m.colorWhite}),
      coordinates: `row: ${integers[locale]} (1–15)`, turn:errors["Not your turn"],
      result: fill(m.notifyMatchFinished, {name:"Hub player A $& $$ {result}"}), description:m.descPlaceStone });
  }
  // Existing notifications are immutable even when the current game changes language.
  const receiptsBefore = await page.executeJavaScript("window.__smokeRun().receipts");
  async function notice(sid, topic, round) {
    let found;
    await waitFor(async () => {
      found = (await api(`/sessions/${sid}/messages`)).messages
        .map(m => m.metadata?.widgetNotification)
        .findLast(n => n?.runID === target.runID && n.topic === topic && n.data?.round === round);
      return !!found;
    }, `${topic} notification in canonical conversation`);
    return found;
  }
  // The existing smoke leaves round 2 in its lobby.
  await page.executeJavaScript("document.querySelector('#pause').click()");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#resume:not(:disabled)')"),"pause opening round");
  for (const expected of locales) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(expected.locale)}))`);
    await waitFor(()=>page.executeJavaScript(`document.documentElement.lang===${q(expected.locale)}`),"host locale reaches game");
    const before = await page.executeJavaScript("window.__smokeState().data.lobby.round");
    await page.executeJavaScript("document.querySelector('#start').click()");
    await waitFor(()=>page.executeJavaScript(`window.__smokeState().data.lobby.round===${before+1}&&!!document.querySelector('#pause:not(:disabled)')`),"new localized round");
    const round = before+1;
    const board=(await invoke("readBoard")).result;
    const blackID=board.self.seats[0]==="Black"?first.id:second.id;
    const whiteID=blackID===first.id?second.id:first.id;
    const resultSummary=expected.result.replace("Hub player A $& $$ {result}",()=>board.seats.Black.name);
    for (const sid of [first.id,second.id]) {
      const invitation = await notice(sid,"invitation",round);
      assert.equal(invitation.data.assignedColor,sid===blackID?"Black":"White");
      assert.equal(invitation.summary,expected.invite(invitation.data.assignedColor));
      assert.doesNotMatch(invitation.message,/joinSeat|leaveSeat/);
      assert.match(invitation.message,/widget_invoke/);
    }
    await invoke("ready");
    await invoke("ready",{},second.id);
    await waitFor(()=>page.executeJavaScript(`document.querySelector('.gd-game-title strong').textContent===${q(expected.play)}`),"localized countdown completes");
    const observed = JSON.parse((await call("widget_observe",{targetID:target.targetID})).content[0].text);
    const placement = observed.interfaces.find(i=>i.name==="placeStone");
    assert.ok(placement.description.startsWith(expected.description ?? (expected.locale==="en"?"Place your stone":expected.locale==="zh-TW"?"按棋盤實際座標":"按棋盘真实坐标")));
    for (const row of [0,16,1.5,"8"]) {
      const invalid = await call("widget_invoke",{targetID:target.targetID,name:"placeStone",input:{column:"H",row},expectedStateVersion:observed.stateVersion});
      assert.equal(invalid.isError,true);
      // The SDK now reports localized field constraints from the published
      // schema; business errors below still use the author's own messages.
      assert.ok(JSON.parse(invalid.content[0].text).error.message.includes(expected.coordinates), invalid.content[0].text);
    }
    const wrongTurn=await call("widget_invoke",{targetID:target.targetID,name:"placeStone",input:{column:"H",row:8},expectedStateVersion:observed.stateVersion},whiteID);
    assert.equal(wrongTurn.isError,true);
    assert.equal(JSON.parse(wrongTurn.content[0].text).error.message,expected.turn);
    const comment="保留原文 $& {result}";
    await invoke("placeStone",{column:"H",row:8,comment},blackID);
    const next=await notice(whiteID,"move",round);
    assert.equal(next.summary,expected.move);
    assert.equal(next.data.lastMove.comment,comment);
    assert.equal(next.data.turn,"White");
    await invoke("resign",{},whiteID);
    for (const sid of [first.id,second.id]) {
      const result=await notice(sid,"result",round);
      assert.equal(result.summary,resultSummary);
      assert.ok(result.message.startsWith(resultSummary));
      assert.equal(result.data.winner,"Black","protocol values remain stable");
      assert.doesNotMatch(result.message,/\bBlack\b|\bWhite\b|\bdraw\b/);
    }
    await screenshot(`gomoku-i18n-${expected.locale}`);
    await page.executeJavaScript("document.querySelector('#replay-start').click()");
    await waitFor(()=>page.executeJavaScript("!!document.querySelector('#replay-next')&&document.querySelectorAll('.gd-stone').length===0"),"resigned game replay");
    await page.executeJavaScript("document.querySelector('#replay-next').click()");
    await waitFor(()=>page.executeJavaScript("document.querySelectorAll('.gd-stone').length===1"),"resigned final board replay");
    assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-stone.is-win').length"),0);
    await page.executeJavaScript("document.querySelector('#replay-exit').click()");
  }
  await js(`import('/src/i18n/index.ts').then(m=>m.setLocale("zh-CN"))`);
  await waitFor(()=>page.executeJavaScript('document.documentElement.lang==="zh-CN"'),"restore locale for subsequent human-player checks");
  const receiptsAfter=await page.executeJavaScript("window.__smokeRun().receipts");
  for(const original of receiptsBefore) {
    const retained=receiptsAfter.find(n=>n.id===original.id);
    assert.equal(retained.summary,original.summary);
    assert.equal(retained.message,original.message);
  }
  check("Gomoku switches all eight languages in the desktop; invitations, turns, results, schema/business errors and literal names stay localized while receipts and comments retain their original text");
};
