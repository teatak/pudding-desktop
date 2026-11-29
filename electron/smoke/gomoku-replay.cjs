const assert = require("node:assert/strict");

module.exports = async ({ js, page, invoke, geometry, waitFor, check, screenshot, window }) => {
  const q = JSON.stringify;
  const originalBounds = window.getBounds();
  const originalWidth = await page.executeJavaScript("innerWidth");
  window.setSize(1360, originalBounds.height);
  await waitFor(() => page.executeJavaScript("innerWidth>420&&innerWidth<680"), "stacked narrow game layout");
  let lastGeometry, stableSince = Date.now();
  await waitFor(async () => {
    const current = q(await geometry());
    if (current !== lastGeometry) { lastGeometry = current; stableSince = Date.now(); }
    return Date.now() - stableSince >= 250;
  }, "narrow viewport settles before measuring the game");
  const saved = await page.executeJavaScript("window.__smokeState()");
  const notices = await page.executeJavaScript("window.__smokeRun().receipts.map(n=>n.id)");
  const score = saved.data.position.history;
  const before = await geometry();
  const click = selector => page.executeJavaScript(`document.querySelector(${q(selector)}).click()`);
  const stoneCount = () => page.executeJavaScript("document.querySelectorAll('.gd-stone').length");
  const seek = async count => {
    await page.executeJavaScript(`(()=>{const input=document.querySelector('#replay-progress');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${q(String(count))});input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await waitFor(async () => await stoneCount() === count, `replay seeks to ${count}`);
  };
  assert.equal(score.length, 9);
  assert.equal(await page.executeJavaScript("document.querySelector('#move-numbers').getAttribute('aria-pressed')"), "false");
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-stone-number').length"), 0);
  await click("#move-numbers");
  await waitFor(() => page.executeJavaScript("document.querySelectorAll('.gd-stone-number').length===9"), "move numbers rendered");
  const numbered = await page.executeJavaScript("Array.from(document.querySelectorAll('[data-move-number]')).map(e=>({number:Number(e.dataset.moveNumber),row:Number(e.closest('.gd-spot').dataset.row),column:e.closest('.gd-spot').dataset.column})).sort((a,b)=>a.number-b.number)");
  assert.deepEqual(numbered, score.map((m, i) => ({ number: i + 1, row: m.row, column: m.column })));
  assert.equal(await page.executeJavaScript("document.querySelector('.gd-stone.is-last').textContent"), "9");
  await click("#replay-start");
  await waitFor(async () => await stoneCount() === 0, "replay opens at the empty board");
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-win-badge').length"),0,"replay hides the result stamp");
  assert.equal(await page.executeJavaScript("document.querySelector('#replay-previous').disabled"), true);
  assert.equal(await page.executeJavaScript("document.querySelectorAll('[data-speech-move],.gd-stone.is-win,.gd-think-time').length"), 0);
  await click("#replay-next");
  await waitFor(async () => await stoneCount() === 1, "first replay move");
  assert.match(await page.executeJavaScript("document.querySelector('[data-speech-move=\"1\"]').textContent"), /先占左下角/);
  await click("#replay-next");
  await waitFor(async () => await stoneCount() === 2, "second replay move");
  assert.match(await page.executeJavaScript("document.querySelector('[data-speech-move=\"2\"]').textContent"), /我在左上角/);
  await click("#replay-previous");
  await waitFor(async () => await stoneCount() === 1, "previous replay move");
  assert.equal(await page.executeJavaScript("!!document.querySelector('[data-speech-move=\"2\"]')"), false, "future comments stay hidden");
  await seek(8);
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-stone.is-win').length"), 0);
  await seek(9);
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-stone.is-win').length"), 5);
  assert.equal(await page.executeJavaScript("document.querySelector('#replay-next').disabled"), true);
  await seek(2);
  // Exercise native keyboard navigation of the slider as well as direct seeks.
  await page.executeJavaScript("document.querySelector('#replay-progress').focus()");
  page.sendInputEvent({ type: "keyDown", keyCode: "Right" });
  page.sendInputEvent({ type: "keyUp", keyCode: "Right" });
  await waitFor(async () => await stoneCount() === 3, "replay slider keyboard step");
  assert.equal(await page.executeJavaScript("!!document.querySelector('[data-speech-move=\"1\"]')"), false, "silent moves replace earlier comments");
  await seek(2);
  assert.deepEqual(await geometry(), before, "viewing controls do not move the board or cards");
  for (const [locale, replay, numbers, exit] of [
    ["en", "Replay", "Show move numbers", "Back to result"],
    ["zh-TW", "復盤", "顯示手數", "返回終局"],
    ["zh-CN", "复盘", "显示手数", "返回终局"],
  ]) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
    await waitFor(() => page.executeJavaScript(`document.querySelector('.gd-game-title strong').textContent===${q(replay)}`), "localized replay");
    assert.equal(await page.executeJavaScript("document.querySelector('#move-numbers').getAttribute('aria-label')"), numbers);
    assert.equal(await page.executeJavaScript("document.querySelector('#replay-exit').textContent"), exit);
    assert.equal(await stoneCount(), 2);
    assert.deepEqual((await geometry()).cards.map(c=>c.height), before.cards.map(c=>c.height));
  }
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-spot:not(:disabled)').length"), 0);
  const actual = (await invoke("readBoard", { includeHistory: true })).result;
  assert.equal(actual.moveCount, 9, "LLM reads the canonical final game, never the replay cursor");
  assert.equal(actual.winner, "Black");
  assert.deepEqual(actual.history, score);
  await screenshot("gomoku-replay-narrow");
  // Host locale changes may resize the app sidebar, and therefore the guest.
  const localizedGeometry = await geometry();
  await click("#replay-exit");
  await waitFor(async () => await stoneCount() === 9, "return to final board");
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-win-badge').length"),1,"the winner stamp returns with the final result");
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-stone.is-win').length"), 5);
  await click("#move-numbers");
  await waitFor(() => page.executeJavaScript("document.querySelectorAll('.gd-stone-number').length===0"), "hide move numbers");
  assert.deepEqual(await geometry(), localizedGeometry);
  assert.deepEqual(await page.executeJavaScript("window.__smokeState()"), saved, "viewing does not write game state or its version");
  assert.deepEqual(await page.executeJavaScript("window.__smokeRun().receipts.map(n=>n.id)"), notices, "viewing sends no notifications");
  window.setBounds(originalBounds);
  await waitFor(() => page.executeJavaScript(`innerWidth===${originalWidth}`), "restore game viewport");
  check("Move numbers and terminal replay preserve coordinates, comments, state/version, notifications and fixed geometry; replay controls follow all three languages");
};
