import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "NodeFilter", "HTMLInputElement", "MutationObserver", "CustomEvent", "Event"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, getComputedStyle: dom.window.getComputedStyle.bind(dom.window) });
const { createRoot } = await import("react-dom/client");
const server = await createTestViteServer();
const { PermissionsSettings } = await server.ssrLoadModule("/src/components/settings/PermissionsSettings.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { BrowserPermissionSettings } = await server.ssrLoadModule("/src/components/settings/BrowserPermissionSettings.tsx");
const require = createRequire(import.meta.url);
const { desktopPermissionState } = require("../../electron/desktop-permissions.cjs");
after(() => dom.window.close());

const permissions = ["accessibility", "screenRecording", "camera", "microphone"] as const;
type Permission = typeof permissions[number];

for (const platform of ["win32", "darwin"]) {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    test(`${platform}/${locale}: permission copy is platform-neutral and native controls retain their capabilities`, async () => {
      document.documentElement.dataset.shell = platform === "win32" ? "electron-windows" : "electron-mac";
      setLocale(locale);
      const t = (key: string) => translate(key, locale);
      const title = t("settings.permissions.title");
      const failNative = () => assert.fail("Windows must not query macOS permissions");
      let state = await desktopPermissionState(
        { permissions: platform === "win32" ? failNative : async () => ({ accessibility: false, screenRecording: false }) },
        { getMediaAccessStatus: platform === "win32" ? failNative : () => "denied" },
        platform,
      );
      const requested: Permission[] = [];
      const opened: Permission[] = [];
      let listener: ((next: typeof state) => void) | undefined;
      let unsubscribed = false;
      Object.assign(window, { puddingElectronDesktop: {
        getDesktopPermissions: async () => state,
        requestDesktopPermission: async (permission: Permission) => {
          requested.push(permission);
          state = { ...state, [permission]: true };
          return state;
        },
        openDesktopPermissionSettings: async (permission: Permission) => { opened.push(permission); return true; },
        onDesktopPermissionsUpdated: (callback: typeof listener) => {
          listener = callback;
          return () => { unsubscribed = true; };
        },
      } });
      const container = document.body.appendChild(document.createElement("div"));
      const root = createRoot(container);
      try {
        await act(async () => root.render(createElement(PermissionsSettings)));
        assert.equal(container.querySelector("h3")?.textContent, title);
        assert.doesNotMatch(container.textContent || "", /macOS|Finder|⌘/);
        if (platform === "win32") {
          assert.ok(container.textContent?.includes(t("settings.permissions.unavailable")));
          for (const permission of permissions) assert.ok(!container.textContent?.includes(t(`settings.permissions.${permission}`)));
          assert.equal(container.querySelectorAll("button").length, 1, "only Refresh is available");
          await act(async () => container.querySelector<HTMLButtonElement>("button")!.click());
          assert.deepEqual(requested, []);
          assert.deepEqual(opened, []);
        } else {
          assert.ok(!container.textContent?.includes(t("settings.permissions.unavailable")));
          const rows = [...container.querySelectorAll("section section > div > div")];
          assert.equal(rows.length, 4, "all native macOS permissions remain available");
          for (const [index, permission] of permissions.entries()) {
            const row = rows[index];
            assert.ok(row.textContent?.includes(t(`settings.permissions.${permission}`)));
            const button = row.querySelector<HTMLButtonElement>("button")!;
            assert.equal(button.textContent?.trim(), t("settings.permissions.requestPermission"));
            await act(async () => button.click());
            assert.equal(button.textContent?.trim(), t("settings.permissions.openSettings"));
            await act(async () => button.click());
          }
          assert.deepEqual(requested, [...permissions]);
          assert.deepEqual(opened, [...permissions]);
          await act(async () => listener!({ ...state, microphone: false }));
          assert.equal(rows[3].querySelector("button")?.textContent?.trim(), t("settings.permissions.requestPermission"));
        }
      } finally {
        await act(async () => root.unmount());
        container.remove();
        Reflect.deleteProperty(window, "puddingElectronDesktop");
      }
      assert.equal(unsubscribed, true);
    });
  }
}


test('website permissions show failures, refresh native state, and reset the selected target only', async () => {
  setLocale('en');
  const t = (key: string) => translate(key, 'en');
  const permission = {id:'permission-1', permission:'camera', decision:'allowed', origin:'https://frame.test', topOrigin:'https://top.test', sessionID:'s', tabID:'t', windowID:'popup'};
  let records = [permission, {...permission,id:'permission-2',permission:'microphone'}, {...permission,id:'other-page',windowID:''}];
  let failLoad=true, failReset=true, listener: (()=>void) | undefined, unsubscribed=false;
  const reset: string[]=[];
  Object.assign(window,{puddingElectronDesktop:{browserPermissions:{
    list:async()=>{if(failLoad) throw new Error('offline');return records;},
    revoke:async(id:string)=>{reset.push(id);if(failReset) throw new Error('reset failed');records=records.filter(p=>p.windowID!==permission.windowID);listener?.();},
    onChanged:(callback:()=>void)=>{listener=callback;return()=>{unsubscribed=true;};},
  }}});
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity},mutations:{gcTime:Infinity}}});
  const container=document.body.appendChild(document.createElement('div')),root=createRoot(container);
  const settle=async()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  try {
    await act(async()=>root.render(createElement(QueryClientProvider,{client},createElement(BrowserPermissionSettings))));await settle();
    assert.ok(container.querySelector('[role="alert"]'));
    failLoad=false;
    await act(async()=>container.querySelector<HTMLButtonElement>('button')!.click());await settle();
    const row=()=>container.querySelector('[data-permission-id="permission-1"]')?.closest('li');
    assert.equal(container.querySelectorAll('li button').length,2);
    assert.ok(row()?.querySelector('[data-permission-id="permission-2"]'));
    assert.ok(row()?.textContent?.includes('https://frame.test'));assert.ok(row()?.textContent?.includes('https://top.test'));
    assert.ok(row()?.textContent?.includes(t('browser.permission_camera')));
    const click=async (button: HTMLButtonElement)=>{await act(async()=>button.click());await settle();};
    const confirm=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')).find(b=>b.textContent===t('browser.permissionsReset'))!;
    await click(row()!.querySelector('button')!);
    assert.ok(document.querySelector('[role="alertdialog"]')?.textContent?.includes(t('browser.permissionsScope')));
    await click(document.querySelector<HTMLButtonElement>('[data-dialog-cancel]')!);
    assert.deepEqual(reset,[]);
    await click(row()!.querySelector('button')!);await click(confirm());
    assert.deepEqual(reset,['permission-1']);assert.ok(row());assert.ok(document.querySelector('[role="alertdialog"] [role="alert"]'));
    failReset=false;
    await click(confirm());
    assert.deepEqual(reset,['permission-1','permission-1']);assert.equal(row(),undefined);
    assert.ok(container.querySelector('[data-permission-id="other-page"]'));
    assert.equal(container.querySelector('[data-permission-id="permission-2"]'),null);
    await act(async()=>{records=[];listener!();});await settle();
    assert.ok(container.textContent?.includes(t('browser.permissionsEmpty')));
  } finally {
    await act(async()=>root.unmount());client.clear();container.remove();Reflect.deleteProperty(window,'puddingElectronDesktop');
  }
  assert.equal(unsubscribed,true);
});
