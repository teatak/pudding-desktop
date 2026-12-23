const assert = require("node:assert/strict");

module.exports = async ({ host, window, tab, waitUntil }) => {
  const js = (source) => window.webContents.executeJavaScript(source);
  const target = { sessionID: tab.sessionID, tabID: tab.tabID };
  const finishAutomation = host.onAutomationEnd;
  await js(`(() => {
    const fixture = document.createElement("div");
    fixture.id = "host-focus-interaction";
    Object.assign(fixture.style, {position: "fixed", left: "16px", top: "96px", zIndex: "10"});
    fixture.innerHTML = '<button id="host-focus-button" style="width:180px;height:32px">Host action</button>' +
      '<div id="host-focus-blank" style="width:180px;height:48px;margin-top:16px;background:#ddd"></div>';
    fixture.addEventListener("pointerdown", (event) => {
      fixture.dataset.pointerTarget = event.target.id;
      fixture.dataset.pointerTrusted = String(event.isTrusted);
    });
    document.body.append(fixture);
  })()`);
  try {
    for (const id of ["host-focus-button", "host-focus-blank"]) {
      await js(`(() => {
        const composer = document.getElementById("host-composer");
        composer.focus();
        composer.setSelectionRange(2, 7, "backward");
      })()`);
      let markPaused;
      let resume;
      const paused = new Promise((resolve) => { markPaused = resolve; });
      const resumed = new Promise((resolve) => { resume = resolve; });
      // Pause the actual input lifecycle immediately before its focus release.
      // No timers or mocked Chromium events decide when the user can intervene.
      host.onAutomationEnd = async (...args) => {
        markPaused();
        await resumed;
        return finishAutomation(...args);
      };
      const action = host.hover({ ...target, selector: "#target-button" });
      try {
        await Promise.race([paused, action.then(() => assert.fail("input ended without reaching focus release"))]);
        assert.deepEqual(await js("(() => { const el = document.activeElement; return [el.id, el.selectionStart, el.selectionEnd] })()"),
          ["host-composer", 2, 7], "hover must leave typing and its selection uninterrupted");
        const point = await js(`(() => {
          const rect = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();
          return {x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2)};
        })()`);
        window.webContents.sendInputEvent({ type: "mouseDown", ...point, button: "left", clickCount: 1 });
        window.webContents.sendInputEvent({ type: "mouseUp", ...point, button: "left", clickCount: 1 });
        await waitUntil(() => js(`document.getElementById("host-focus-interaction").dataset.pointerTarget === ${JSON.stringify(id)}`));
        assert.equal(await js('document.getElementById("host-focus-interaction").dataset.pointerTrusted'), "true");
        const expectedFocus = id === "host-focus-button" ? id : "body";
        const readFocus = () => js('document.activeElement.id || document.activeElement.tagName.toLowerCase()');
        assert.equal(await readFocus(), expectedFocus, "the native click selects the user's host target");
        resume();
        await action;
        assert.equal(await readFocus(), expectedFocus, "automation must not restore the old composer after host interaction");
      } finally {
        resume();
        await action;
      }
    }
  } finally {
    host.onAutomationEnd = finishAutomation;
    await js('document.getElementById("host-focus-interaction").remove()');
  }
  console.log("browser host focus: production helper preserves native button/blank user choice; original input selection restoration remains covered");
};
