const assert = require("node:assert/strict");

module.exports = async ({ api, js, waitFor, click, check, window, navigate, network }) => {
  for (const { body, paste, replace, expected, range, reopen } of [
    {
      body: "```html\nold\n```\n",
      paste: "<div>Hello</div>\n**literal**",
      replace: false,
      // The editable code excludes the closing fence's newline: the
      // collapsed DOM selection is immediately after "old" on that line.
      expected: "```html\nold<div>Hello</div>\n**literal**\n```\n",
    },
    {
      body: "```html\nold\n```\n",
      paste: '<img src="https://document-image.invalid/code.png">',
      replace: true,
      expected:
        '```html\n<img src="https://document-image.invalid/code.png">\n```\n',
    },
    {
      body: "Use `old` here.\n",
      paste: "<div>**literal**</div>",
      replace: true,
      expected: "Use `<div>**literal**</div>` here.\n",
      reopen: true,
    },
    {
      body: "Use `old` here.\n", paste: "**bold**", replace: true,
      expected: "Use `**bold**` here.\n",
    },
    {
      body: "Use `old` here.\n", paste: "<b>", range: [0, 2],
      expected: "Use `<b>d` here.\n",
    },
    {
      body: "Use `old` here.\n", paste: "**bold**", range: [3, 1],
      expected: "Use `o**bold**` here.\n",
    },
  ]) {
    const literal = await api("/studio/items", "POST", {
      kind: "page",
      name: "Literal code",
      body,
    });
    await navigate({ view: "studio", item: literal.id });
    const codeRoot = `[data-page="${literal.id}"] .pudding-crepe-content[contenteditable="true"]`;
    const codeSelector = `${codeRoot} ${body.startsWith("```") ? '.cm-content[contenteditable="true"]' : 'code'}`;
    if (body.startsWith("```")) {
      await waitFor(() => js(`!!document.querySelector(${JSON.stringify(codeRoot + ' .milkdown-code-block')})`), "code block rendered");
      await js(`document.querySelector(${JSON.stringify(codeRoot + ' .milkdown-code-block')}).scrollIntoView({block:'center'})`);
    }
    await waitFor(
      () =>
        js(
          `document.querySelector(${JSON.stringify(codeSelector)})?.textContent.includes('old')`,
        ),
      "code paste editor ready",
    );
    await js(
      `(()=>{const code=document.querySelector(${JSON.stringify(codeSelector)});code.closest('[contenteditable="true"]').focus();const offsets=${JSON.stringify(range ?? null)};if(offsets){getSelection().setBaseAndExtent(code.firstChild,offsets[0],code.firstChild,offsets[1]);return;}const range=document.createRange();range.selectNodeContents(code);if(!${!!replace})range.collapse(false);getSelection().removeAllRanges();getSelection().addRange(range)})()`,
    );
    await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    await js(`(()=>{const data=new DataTransfer();data.setData('text/plain',${JSON.stringify(paste)});data.setData('text/html','<img src="https://document-image.invalid/code-clipboard.png">');document.querySelector(${JSON.stringify(codeSelector)}).dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))})()`);
    await waitFor(
      async () =>
        (await api(`/studio/items/${literal.id}/content`)).body === expected,
      "code paste preserves exact literal content and position",
    ).catch(async (error) => { throw new Error(`${error.message}; ${JSON.stringify({ expected, actual: (await api('/studio/items/'+literal.id+'/content')).body })}`); });
    if (network) assert.deepEqual(network, []);
    assert.equal(await js(`!!document.querySelector(${JSON.stringify(codeRoot + ' img[src^="http"]')})`), false, "literal code never renders a remote image");
    await window.webContents.sendInputEvent({
      type: "keyDown",
      keyCode: "z",
      modifiers: [process.platform === "darwin" ? "meta" : "control"],
    });
    await window.webContents.sendInputEvent({ type: "keyUp", keyCode: "z" });
    await waitFor(
      async () =>
        (await api(`/studio/items/${literal.id}/content`)).body === body,
      "undo restores the code before pasting",
    );
    if (reopen) {
      await window.webContents.sendInputEvent({ type: "keyDown", keyCode: "z", modifiers: [process.platform === "darwin" ? "meta" : "control", "shift"] });
      await window.webContents.sendInputEvent({ type: "keyUp", keyCode: "z" });
      await waitFor(async () => (await api(`/studio/items/${literal.id}/content`)).body === expected, "redo saves literal code");
      await click(`[data-studio-tab="${literal.id}"] .pudding-workspace-tab-close`);
      await waitFor(() => js(`!document.querySelector(${JSON.stringify(codeRoot)})`), "saved Page unmounted");
      await navigate({view: "studio", item: literal.id});
      await waitFor(() => js(`document.querySelector(${JSON.stringify(codeSelector)})?.textContent===${JSON.stringify(paste)}`), "fresh Page read keeps code formatting");
      check("inline code paste survives save, undo, redo and reopening the Page");
    }
  }
  check(
    "fenced and inline code paste keeps literal HTML and Markdown, replaces selections and stays inside code",
  );

};
