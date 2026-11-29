const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { clipboard, ClipboardItem, webContents } = require("electron");
const { WidgetPermissionController } = require("../widget-permissions.cjs");
let controller;
const prompts = [];

function install() {
  const register = WidgetPermissionController.prototype.register;
  WidgetPermissionController.prototype.register = function (...args) {
    controller = this;
    return register.apply(this, args);
  };
  const ask = WidgetPermissionController.prototype.ask;
  WidgetPermissionController.prototype.ask = function (record, permission) {
    prompts.push({ itemID: record.itemID });
    return ask.call(this, record, permission);
  };
}

async function run({ api, js, waitFor, click, check, screenshot, token, focusSmokeWindow }) {
  const q = JSON.stringify;
  const prefix = `widget-clipboard-${randomUUID()}:`;
  const before = await Promise.all((await clipboard.read()).map(async item => new ClipboardItem(
    Object.fromEntries(await Promise.all(item.types.map(async type => [type, await item.getType(type)]))),
  )));
  const create = async name => {
    let item = await api("/studio/items", "POST", { kind: "widget", name });
    let draft = await api(`/studio/items/${item.id}/draft`, "POST", {});
    const source = `import {useState} from 'react';import {pudding} from '@pudding/widget';
      export default function App(){const [status,setStatus]=useState('idle');return <main style={{padding:24}}>
      <h1>${name}</h1><textarea id="text" defaultValue=${q(prefix + name)}/>
      <button id="sdk" onClick={async()=>{try{await pudding.clipboard.writeText(${q(prefix + name + '-sdk')});setStatus('copied')}catch(e){setStatus(String(e))}}}>SDK copy</button>
      <button id="legacy" onClick={()=>{const t=document.querySelector('textarea');t?.select();document.execCommand('copy')}}>Legacy copy</button>
      <button id="native" onClick={()=>{void navigator.clipboard.writeText(${q(prefix + name + '-native')})}}>Browser copy</button>
      <output>{status}</output></main>}`;
    for (const [path, content] of Object.entries({ "widget.json": JSON.stringify({ schemaVersion: 1, sdkVersion: "1", entry: "src/App.tsx", sources: {}, operations: {} }), "src/App.tsx": source }))
      draft = await api(`/studio/items/${item.id}/draft/file`, "PUT", { path, content, expectedDraftHash: draft.draftHash });
    item = await api(`/studio/items/${item.id}/draft/commit`, "POST", { expectedDraftHash: draft.draftHash, clientRequestID: randomUUID() });
    const build = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
    assert.equal(build.ok, true, JSON.stringify(build.diagnostics));
    return api(`/studio/items/${item.id}/activate`, "POST", { revisionHash: item.headRevision, expectedRevision: item.revision });
  };
  const open = async item => {
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
    const selector = `webview[data-widget-ready="true"][data-session-id="library"][data-widget-guest^="${item.id}:"]`;
    await waitFor(() => js(`!!document.querySelector(${q(selector)})`), "clipboard fixture ready");
    return webContents.fromId(await js(`document.querySelector(${q(selector)}).getWebContentsId()`));
  };
  const menu = async () => {
    const label = await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.moreActions'))`);
    await click(`button[aria-label=${q(label)}]`);
    await click("[data-widget-permissions-open]");
    await waitFor(() => js(`!!document.querySelector('[data-widget-clipboard-permission]')`), "permission switch ready");
    await waitFor(() => js(`getComputedStyle(document.querySelector('[data-widget-permissions]')).opacity === '1' && !document.querySelector('[role="menu"][data-state="open"]')`), "permission dialog animation finished");
  };
  const closeDialog = () => js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  const focusGuest = async (guest, item) => {
    await focusSmokeWindow(true);
    await js(`document.querySelector('webview[data-widget-ready="true"][data-widget-guest^="${item.id}:"]').focus()`);
    guest.focus();
    const point = await guest.executeJavaScript(`(()=>{const r=document.querySelector('textarea').getBoundingClientRect();return {x:Math.round(r.x+10),y:Math.round(r.y+10)}})()`);
    guest.sendInputEvent({type:'mouseDown', ...point, button:'left',clickCount:1});
    guest.sendInputEvent({type:'mouseUp', ...point, button:'left',clickCount:1});
    await waitFor(() => guest.executeJavaScript('document.hasFocus()'), 'native clipboard guest focused');
  };
  try {
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('light'))`);
    await waitFor(() => js(`!document.documentElement.classList.contains('dark')`), "light theme");
    const a = await create("Clipboard A"), b = await create("Clipboard B");
    let guest = await open(a);
    assert.equal(controller.get(a.id), "prompt");
    await guest.executeJavaScript(`document.querySelector('#sdk').click()`);
    await waitFor(() => js(`!!document.querySelector('[data-widget-permission-prompt]')`), "in-app clipboard prompt");
    await waitFor(() => js(`getComputedStyle(document.querySelector('[data-widget-permission-prompt]')).opacity==='1'`), "prompt animation");
    assert.equal(await js(`document.activeElement?.hasAttribute('data-widget-permission-deny')`), true, "deny receives default keyboard focus");
    const promptBounds = await js(`(()=>{const r=document.querySelector('[data-widget-permission-prompt]').getBoundingClientRect();return {cx:r.x+r.width/2,cy:r.y+r.height/2,width:innerWidth,height:innerHeight}})()`);
    assert.ok(Math.abs(promptBounds.cx-promptBounds.width/2)<2 && Math.abs(promptBounds.cy-promptBounds.height/2)<2, "prompt centered in host app");
    for (const locale of ["en", "zh-TW", "zh-CN"]) {
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      const label = await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.permissions.allow'))`);
      await waitFor(() => js(`document.querySelector('[data-widget-permission-allow]').textContent===${q(label)}`), `request locale ${locale}`);
    }
    await screenshot("widget-clipboard-request-light");
    await click("[data-widget-permission-allow]");
    await waitFor(async () => await clipboard.readText() === prefix + "Clipboard A-sdk", "SDK copy after first persistent permission");
    assert.equal(controller.get(a.id), "granted");
    assert.equal(new WidgetPermissionController({ filePath: controller.filePath }).get(a.id), "granted");
    check("first SDK copy asks once, saves the decision and writes the exact text");

    await guest.executeJavaScript(`document.querySelector('#legacy').click()`, true);
    await waitFor(async () => await clipboard.readText() === prefix + "Clipboard A", "legacy execCommand respects same grant");
    assert.equal(prompts.length, 1);
    await focusGuest(guest, a);
    const nativeWrite = await guest.executeJavaScript(`navigator.clipboard.writeText(${q(prefix + 'native')}).then(()=>true,e=>e.name+': '+e.message)`, true);
    assert.equal(nativeWrite, true, "granted browser writeText works");
    await waitFor(async () => await clipboard.readText() === prefix + "native", "native browser clipboard commit");
    assert.equal(await guest.executeJavaScript(`navigator.clipboard.readText().then(()=>true,()=>false)`, true), false);
    assert.equal(await guest.executeJavaScript(`document.execCommand('paste')`, true), false);
    check("legacy and native async copying work; async and synchronous programmatic reading remain denied");

    const id = guest.id;
    await menu();
    await screenshot("widget-clipboard-permissions-light");
    await click("[data-widget-clipboard-permission]");
    await waitFor(() => controller.get(a.id) === "denied", "switch revokes persistently");
    await closeDialog();
    await guest.executeJavaScript(`document.querySelector('#legacy').click()`, true);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(await js(`!!document.querySelector('[data-widget-error],[data-sonner-toast]')`), false, "denied copying stays quiet");
    assert.equal(await clipboard.readText(), prefix + "native");
    assert.equal(await guest.executeJavaScript(`navigator.clipboard.writeText(${q(prefix + 'not allowed')}).then(()=>true,()=>false)`, true), false);
    assert.equal(prompts.length, 1);
    check("revocation blocks legacy and native writes without repeated dialogs or guest reload");

    await menu();
    assert.equal(await js(`document.querySelector('[data-widget-permissions] [role="status"]')!==null`), false, "switch does not duplicate allowed/denied text");
    for (const locale of ["en", "zh-TW", "zh-CN"]) {
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      const label = await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.permissions.clipboard'))`);
      await waitFor(() => js(`document.querySelector('[data-widget-permissions]').textContent.includes(${q(label)})`), `permission locale ${locale}`);
    }
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))`);
    await waitFor(() => js(`document.documentElement.classList.contains('dark')`), "dark theme");
    await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    await new Promise(resolve => setTimeout(resolve, 250));
    await screenshot("widget-clipboard-permissions-dark");
    await click("[data-widget-clipboard-permission]");
    await waitFor(() => controller.get(a.id) === "granted", "switch allows again");
    await closeDialog();
    assert.equal(guest.id, id);
    await guest.executeJavaScript(`document.querySelector('#sdk').click()`);
    await waitFor(async () => await clipboard.readText() === prefix + "Clipboard A-sdk", "copy resumes after allow");
    check("permission switch supports three languages and light/dark themes; re-enabling retains the guest");

    guest = await open(b);
    assert.equal(controller.get(b.id), "prompt");
    await guest.executeJavaScript(`document.querySelector('#legacy').click()`, true);
    await click("[data-widget-permission-deny]");
    await waitFor(() => controller.get(b.id) === "denied", "old-style copying asks and remembers denial for another widget");
    assert.equal(await clipboard.readText(), prefix + "Clipboard A-sdk");
    assert.equal(prompts.length, 2);
    await guest.executeJavaScript(`document.querySelector('textarea').select();document.execCommand('cut')`, true);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(await clipboard.readText(), prefix + "Clipboard A-sdk");
    assert.equal(await guest.executeJavaScript(`document.querySelector('textarea').value`), prefix + "Clipboard B");
    await guest.executeJavaScript(`document.querySelector('#sdk').click()`);
    await waitFor(() => guest.executeJavaScript(`document.querySelector('output').textContent.includes('permission_denied')`), "SDK returns short denial");
    assert.equal(prompts.length, 2);
    check("another widget cannot inherit grants, denied legacy cut preserves text, SDK returns a bounded error");

    await focusGuest(guest, b);
    await guest.executeJavaScript(`void puddingClipboard.writeText(${q(prefix + 'unhandled denied')});void navigator.clipboard.writeText(${q(prefix + 'unhandled browser denied')})`, true);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(await js(`document.querySelector('[data-widget-error],[data-sonner-toast]')?.textContent || ''`), "", "unhandled clipboard refusal produces no error panel or toast");
    await guest.executeJavaScript(`dispatchEvent(new ErrorEvent('error',{error:new Error('Dismissible runtime error')}))`);
    await waitFor(() => js(`!!document.querySelector('[data-widget-error]')`), "actual failure still reported");
    const bID = guest.id;
    await click('[data-widget-error-dismiss]');
    await waitFor(() => js(`!document.querySelector('[data-widget-error]')`), "error dismissed");
    assert.equal(guest.id, bID);
    await guest.executeJavaScript(`dispatchEvent(new ErrorEvent('error',{error:new Error('A different runtime error')}))`);
    await waitFor(() => js(`document.querySelector('[data-widget-error]')?.textContent.includes('A different runtime error')`), "new error appears after dismissal");
    await click('[data-widget-error-dismiss]');
    check("permission refusal stays silent; actual runtime failures can be dismissed and new errors still appear without reloading");

    assert.equal(await guest.executeJavaScript(`(()=>{try{document.open();return 'replaced'}catch(e){return e.name}})()`, true), "NotSupportedError");
    assert.equal(await guest.executeJavaScript(`(()=>{try{document.write('replacement');return 'replaced'}catch(e){return e.name}})()`, true), "NotSupportedError");
    const childEscape = await guest.executeJavaScript(`(()=>{const frame=document.createElement('iframe');document.body.append(frame);try{frame.contentWindow.Document.prototype.open.call(document);return 'replaced'}catch(e){return e.name}finally{frame.remove()}})()`, true);
    assert.notEqual(childEscape, "replaced", "a child frame cannot provide an unguarded document replacement API");
    await guest.executeJavaScript(`document.querySelector('textarea').value=${q(prefix + 'replacement')};document.querySelector('textarea').select();document.execCommand('copy')`, true);
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(await clipboard.readText(), prefix + "Clipboard A-sdk", "replacing the document cannot bypass denied clipboard permission");
    check("document replacement cannot bypass denied clipboard permission");

    const realCopyClick = async () => {
      await focusGuest(guest, b);
      const point = await guest.executeJavaScript(`(()=>{const r=document.querySelector('#sdk').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
      guest.sendInputEvent({type:'mouseDown', ...point, button:'left',clickCount:1});
      guest.sendInputEvent({type:'mouseUp', ...point, button:'left',clickCount:1});
    };
    await realCopyClick();
    await waitFor(() => js(`!!document.querySelector('[data-widget-clipboard-hint]')`), "user retry shows neutral permission bar");
    const bounds = await js(`(()=>{const p=document.querySelector('webview[data-widget-guest^="${b.id}:"]').getBoundingClientRect(),h=document.querySelector('[data-widget-clipboard-hint]').getBoundingClientRect();return {page:p.toJSON(),hint:h.toJSON(),fixed:getComputedStyle(document.querySelector('[data-widget-clipboard-hint]')).position}})()`);
    assert.equal(bounds.fixed, "static", "permission hint uses the existing inline error-bar position");
    assert.ok(Math.abs(bounds.hint.bottom-bounds.page.top)<2, "hint sits immediately above widget content");
    assert.ok(Math.abs(bounds.hint.width-bounds.page.width)<2 && bounds.hint.height<=44, "hint is a compact full-width bar");
    await screenshot("widget-clipboard-permission-hint");
    await click('[data-widget-clipboard-hint-dismiss]');
    await waitFor(() => js(`!document.querySelector('[data-widget-clipboard-hint]')`), "hint can be closed");
    await realCopyClick();
    await waitFor(() => js(`!!document.querySelector('[data-widget-clipboard-hint]')`), "another user copy can show hint again");
    await click('[data-widget-clipboard-manage]');
    await waitFor(() => js(`!!document.querySelector('[data-widget-clipboard-permission]')`), "hint opens permissions directly");
    await click('[data-widget-clipboard-permission]');
    await waitFor(() => controller.get(b.id)==="granted", "hint lets user re-enable copying");
    await closeDialog();
    await realCopyClick();
    await waitFor(async () => await clipboard.readText()===prefix+"Clipboard B-sdk", "copy works after using permission bar");
    assert.equal(guest.id, bID);
    check("neutral permission bar uses the compact error-bar position, closes, and opens settings to restore copying without reloading");

    guest = await open(a);
    const aID = guest.id;
    const reloadLabel = await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.refresh'))`);
    await click(`button[aria-label=${q(reloadLabel)}]`);
    await waitFor(() => js(`!!document.querySelector('webview[data-widget-ready="true"][data-widget-guest^="${a.id}:\"]')`), "widget reload ready");
    guest = webContents.fromId(aID);
    await guest.executeJavaScript(`document.querySelector('#sdk').click()`);
    await waitFor(async () => await clipboard.readText() === prefix + "Clipboard A-sdk", "saved permission after reload");
    assert.equal(prompts.length, 2);
    check("refresh retains the item grant and does not prompt again");

    const c = await create("Clipboard C");
    guest = await open(c);
    await focusGuest(guest, c);
    await guest.executeJavaScript(`void navigator.clipboard.writeText(${q(prefix + 'native-first')})`, true);
    await waitFor(() => js(`!!document.querySelector('[data-widget-permission-prompt]')`), "native API first request uses app dialog");
    await waitFor(() => js(`getComputedStyle(document.querySelector('[data-widget-permission-prompt]')).opacity==='1'`), "native request animation");
    await screenshot("widget-clipboard-request-dark");
    await click('[data-widget-permission-allow]');
    await waitFor(async () => await clipboard.readText() === prefix + "native-first", "native first copy completes after app permission");
    assert.equal(prompts.length, 3);
    assert.equal(await js(`!!document.querySelector('[data-widget-error]')`), false);
    check("first browser API copy uses the in-app dialog and completes after authorization");
    await js(`window.puddingElectronDesktop.widgetPermissions.set(${q(c.id)},'denied')`);
    await focusGuest(guest, c);
    const nativePoint = await guest.executeJavaScript(`(()=>{const r=document.querySelector('#native').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    guest.sendInputEvent({type:'mouseDown', ...nativePoint, button:'left',clickCount:1});
    guest.sendInputEvent({type:'mouseUp', ...nativePoint, button:'left',clickCount:1});
    await waitFor(() => js(`!!document.querySelector('[data-widget-clipboard-hint]')`), "browser API user copy also shows permission bar");
    assert.equal(await js(`!!document.querySelector('[data-widget-error],[data-sonner-toast]')`), false);
    assert.equal(await clipboard.readText(), prefix + "native-first");
    check("a real browser-copy button shows the neutral permission bar when access is denied");
  } finally {
    if ((await clipboard.readText()).startsWith(prefix)) await clipboard.write(before);
  }
}

module.exports = { install, run };
