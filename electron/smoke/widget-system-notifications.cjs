const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { webContents } = require("electron");
const { WidgetPermissionController } = require("../widget-permissions.cjs");
const { WidgetNotifications } = require("../widget-notifications.cjs");
let controller, service;

function install() {
  const register = WidgetPermissionController.prototype.register;
  WidgetPermissionController.prototype.register = function (...args) { controller = this; return register.apply(this, args); };
  const show = WidgetNotifications.prototype.show;
  WidgetNotifications.prototype.show = function (...args) { service = this; return show.apply(this, args); };
}

async function run({ api, js, waitFor, click, check, screenshot, token }) {
  const q = JSON.stringify;
  const create = async name => {
    let item = await api("/studio/items", "POST", {kind:"widget", name});
    let draft = await api(`/studio/items/${item.id}/draft`, "POST", {});
    const source = `import {useState} from 'react';import {pudding} from '@pudding/widget';
      export default function App(){const [result,setResult]=useState('idle');const show=async()=>setResult(JSON.stringify(await pudding.notifications.show({title:'Pudding notification test',body:'System notification from ${name}',tag:'test'})));return <main style={{padding:24}}><h1>${name}</h1>
      <button id="request" onClick={async()=>setResult(await pudding.notifications.requestPermission())}>Allow notifications</button>
      <button id="show" onClick={show}>Send notification</button>
      <button id="later" onClick={()=>{setResult('scheduled');setTimeout(show,1200)}}>Notify in background</button><output>{result}</output></main>}`;
    for (const [path, content] of Object.entries({"widget.json":JSON.stringify({schemaVersion:1,sdkVersion:"1",entry:"src/App.tsx",sources:{},operations:{}}),"src/App.tsx":source}))
      draft = await api(`/studio/items/${item.id}/draft/file`, "PUT", {path, content, expectedDraftHash:draft.draftHash});
    item = await api(`/studio/items/${item.id}/draft/commit`, "POST", {expectedDraftHash:draft.draftHash, clientRequestID:randomUUID()});
    const build = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
    assert.equal(build.ok, true, JSON.stringify(build.diagnostics));
    return api(`/studio/items/${item.id}/activate`, "POST", {revisionHash:item.headRevision,expectedRevision:item.revision});
  };
  const open = async item => {
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
    const selector = `webview[data-widget-ready="true"][data-session-id="library"][data-widget-guest^="${item.id}:"]`;
    await waitFor(() => js(`!!document.querySelector(${q(selector)})`), "notification fixture ready");
    return webContents.fromId(await js(`document.querySelector(${q(selector)}).getWebContentsId()`));
  };
  const output = guest => guest.executeJavaScript(`document.querySelector('output').textContent`);
  const menu = async () => {
    const label = await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.moreActions'))`);
    await click(`button[aria-label=${q(label)}]`);
    await click('[data-widget-permissions-open]');
    await waitFor(() => js(`!!document.querySelector('[data-widget-notifications-permission]')`), "notification permission switch ready");
  };
  const closeDialog = () => js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  const a = await create("Notification A"), b = await create("Notification B");
  const aGuest = await open(a), aID = aGuest.id;
  assert.equal(await aGuest.executeJavaScript(`!!puddingNotifications.show`), true);
  await aGuest.executeJavaScript(`document.querySelector('#show').click()`);
  await waitFor(() => js(`!!document.querySelector('[data-widget-permission-prompt]')`), "system notification uses app permission prompt");
  for (const locale of ['en','zh-TW','zh-CN']) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
    const text = await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.permissions.notificationsRequest',{name:'Notification A'}))`);
    await waitFor(() => js(`document.querySelector('[data-widget-permission-prompt]')?.textContent.includes(${q(text)})`), `notification prompt locale ${locale}`);
  }
  await click('[data-widget-permission-deny]');
  await waitFor(async () => (await output(aGuest)).includes('permission_denied'), "denial returns a structured result");
  assert.equal(await js(`!!document.querySelector('[data-widget-error],[data-sonner-toast]')`), false);
  assert.equal(controller.get(a.id), 'prompt', 'notification decision does not grant clipboard');
  check('notification permission is independent; denying it is quiet and returns a compact result');

  await menu();
  assert.equal(await js(`document.querySelector('[data-widget-clipboard-permission]').getAttribute('aria-checked')`), 'false');
  for (const locale of ['en','zh-TW','zh-CN']) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
    const label = await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.permissions.notifications'))`);
    await waitFor(() => js(`document.querySelector('[data-widget-permissions]').textContent.includes(${q(label)})`), `permission management locale ${locale}`);
  }
  await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('light'))`);
  await waitFor(() => js(`!document.documentElement.classList.contains('dark')`), 'light theme');
  await new Promise(resolve => setTimeout(resolve, 200));
  await screenshot('widget-notifications-permissions-light');
  await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))`);
  await waitFor(() => js(`document.documentElement.classList.contains('dark')`), 'dark theme');
  await new Promise(resolve => setTimeout(resolve, 200));
  await screenshot('widget-notifications-permissions-dark');
  await click('[data-widget-notifications-permission]');
  await waitFor(() => controller.get(a.id,'notifications.show')==='granted', 'enable system notifications');
  await closeDialog();
  await aGuest.executeJavaScript(`document.querySelector('#show').click()`);
  await waitFor(async () => (await output(aGuest))!=='{"shown":false,"reason":"permission_denied"}', 'native notification result');
  const result = JSON.parse(await output(aGuest));
  assert.deepEqual(result, {shown:true}, `native notification must acknowledge delivery: ${JSON.stringify(result)}`);
  assert.ok([...service.active][0].notification.title.includes('Notification A'));
  check('real OS notification acknowledges delivery and includes the widget name; UI supports three languages and both themes');

  await aGuest.executeJavaScript(`document.querySelector('#show').click()`);
  await waitFor(async () => (await output(aGuest)).includes('rate_limited'), 'native notification rate limit');
  const bGuest = await open(b);
  assert.equal(await bGuest.executeJavaScript(`puddingNotifications.getPermission()`), 'prompt');
  await bGuest.executeJavaScript(`document.querySelector('#request').click()`);
  await click('[data-widget-permission-deny]');
  await waitFor(async () => (await output(bGuest))==='denied', 'another widget cannot inherit permission');
  check('rate limits and per-widget permission isolation are enforced');

  await new Promise(resolve => setTimeout(resolve, 3100));
  await aGuest.executeJavaScript(`document.querySelector('#show').click()`);
  await waitFor(async () => (await output(aGuest))==='{"shown":true}', 'authorized hidden widget can notify');
  const notification = [...service.active].find(entry => entry.itemID===a.id).notification;
  notification.emit('click');
  await waitFor(() => js(`import('/src/main.tsx').then(m=>m.router.state.location.search.item===${q(a.id)})`), 'notification click reveals original widget');
  assert.equal((await open(a)).id, aID);
  check('an authorized background widget can notify; clicking returns to the original instance without reload');

  await menu();
  await click('[data-widget-notifications-permission]');
  await waitFor(() => controller.get(a.id,'notifications.show')==='denied', 'revoke notifications');
  assert.equal([...service.active].filter(entry=>entry.itemID===a.id).length, 0);
  await closeDialog();
  await aGuest.executeJavaScript(`document.querySelector('#show').click()`);
  await waitFor(async () => (await output(aGuest)).includes('permission_denied'), 'revoked API cannot notify');
  assert.equal(controller.get(a.id), 'prompt');
  check('revocation closes outstanding notifications and blocks subsequent delivery without changing clipboard permission');
}

module.exports = {install, run};
