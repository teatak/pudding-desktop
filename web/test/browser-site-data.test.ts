import assert from 'node:assert/strict';
import {after,test} from 'node:test';
import {JSDOM} from 'jsdom';
import {act,createElement} from 'react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {createTestViteServer} from './vite-test-server.ts';

const dom=new JSDOM('<!doctype html><body></body>',{url:'http://localhost',pretendToBeVisual:true});
for(const name of ['window','document','navigator','HTMLElement','Element','Node','NodeFilter','HTMLInputElement','MutationObserver','CustomEvent','Event','MouseEvent'] as const) Object.defineProperty(globalThis,name,{configurable:true,value:dom.window[name]});
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,getComputedStyle:dom.window.getComputedStyle.bind(dom.window),requestAnimationFrame:dom.window.requestAnimationFrame.bind(dom.window),cancelAnimationFrame:dom.window.cancelAnimationFrame.bind(dom.window)});
const {createRoot}=await import('react-dom/client');
const server=await createTestViteServer();
const {BrowserSiteDataSettings}=await server.ssrLoadModule('/src/components/settings/BrowserSiteDataSettings.tsx');
const {BrowserSettings}=await server.ssrLoadModule('/src/components/settings/BrowserSettings.tsx');
const {setLocale,translate}=await server.ssrLoadModule('/src/i18n/index.ts');
setLocale('en');
after(()=>dom.window.close());
const tick=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
const click=async(selector:string)=>{const button=document.querySelector<HTMLButtonElement>(selector);assert.ok(button,selector);await act(async()=>button.click());await tick();};
async function fixture(bridge?:{list:()=>Promise<string[]>;clear:(origin:string)=>Promise<{origin:string}>},authentication?:{reset:()=>Promise<{closedPages:number}>}) {
  Object.assign(window,{puddingElectronDesktop:bridge||authentication?{browserSiteData:bridge,browserAuthentication:authentication}:undefined});
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity},mutations:{gcTime:Infinity}}});
  const container=document.body.appendChild(document.createElement('div')),root=createRoot(container);
  await act(async()=>root.render(createElement(QueryClientProvider,{client},createElement(authentication?BrowserSettings:BrowserSiteDataSettings))));await tick();
  return {container,close:async()=>{await act(async()=>root.unmount());client.clear();container.remove();Reflect.deleteProperty(window,'puddingElectronDesktop');}};
}
const selected='https://app.example.test:8443';
const row=`[data-site-origin="${selected}"] button`;
const confirm='[data-site-data-action="confirm"]';

test('shared authentication reset requires confirmation, protects pending operations and reports failures without success',async()=>{
  let calls=0,fail=true,resolve:((value:{closedPages:number})=>void)|undefined;
  const view=await fixture(undefined,{reset:async()=>{calls++;if(fail)throw new Error('native failure');return new Promise(done=>{resolve=done;});}});
  const action='[data-browser-auth-action="reset"]',confirm='[data-browser-auth-action="confirm"]';
  try {
    assert.equal(view.container.querySelector('h3')?.textContent,translate('browser.passwords','en'));
    assert.equal(document.querySelector(action),null);
    const advanced=[...view.container.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent===translate('settings.section.advanced','en'))!;
    await act(async()=>advanced.click());await tick();
    await click(action);assert.ok(document.querySelector('[role="alertdialog"]'));
    const warning=translate('browser.authResetConfirm','en');assert.match(warning,/all conversations/);assert.match(warning,/unsaved/);assert.match(warning,/downloads/);
    assert.match(translate('browser.authResetScope','en'),/Cookies.*passwords.*passkeys.*certificate/);
    await click('[role="alertdialog"] [data-dialog-cancel]');assert.equal(calls,0);
    await click(action);await click(confirm);assert.equal(calls,1);assert.ok(document.querySelector('[role="alert"]'));assert.equal(document.querySelector('[role="status"]'),null);
    fail=false;await click(confirm);assert.equal(document.querySelector<HTMLButtonElement>(confirm)!.disabled,true);
    await click('[role="alertdialog"] [data-dialog-dismiss]');assert.ok(document.querySelector('[role="alertdialog"]'));
    await act(async()=>resolve!({closedPages:3}));await tick();assert.equal(calls,2);assert.equal(document.querySelector('[role="alertdialog"]'),null);assert.ok(document.querySelector('[role="status"]'));
  } finally {await view.close();}
});

test('confirmation cancellation, failure/retry and pending state preserve exact site scope',async()=>{
  let failure=true,resolve:((value:{origin:string})=>void)|undefined;const cleared:string[]=[];
  const view=await fixture({list:async()=>[selected,'https://other.test'],clear:async origin=>{cleared.push(origin);if(failure)throw new Error('native failed');return new Promise(done=>{resolve=done;});}});
  try {
    await click(row);
    assert.ok(document.querySelector('[role="alertdialog"]'));
    assert.ok(document.querySelector('[role="alertdialog"]')!.textContent!.includes(selected));
    const warning=translate('browser.siteDataConfirm','en',{origin:selected,hostname:'app.example.test'});
    assert.match(warning,/cookies/i);assert.match(warning,/subdomains/);assert.match(warning,/unsaved/);
    await click('[role="alertdialog"] [data-dialog-cancel]');assert.deepEqual(cleared,[]);
    await click(row);await click(confirm);
    assert.deepEqual(cleared,[selected]);assert.ok(document.querySelector('[role="alertdialog"] [role="alert"]'));
    assert.equal(document.querySelector('[role="status"]'),null);
    failure=false;await click(confirm);
    assert.equal(document.querySelector<HTMLButtonElement>(confirm)!.disabled,true);
    await click('[role="alertdialog"] [data-dialog-dismiss]');assert.ok(document.querySelector('[role="alertdialog"]'),'pending clear cannot be dismissed');
    await act(async()=>resolve!({origin:selected}));await tick();
    assert.equal(document.querySelector('[role="alertdialog"]'),null);
    assert.ok(document.querySelector('[role="status"]')!.textContent!.includes(selected));
    assert.deepEqual(cleared,[selected,selected]);
  } finally {await view.close();}
});

test('manual URLs work for closed sites, normalize paths and reject invalid schemes',async()=>{
  const cleared:string[]=[];
  const view=await fixture({list:async()=>[],clear:async origin=>{cleared.push(origin);return {origin};}});
  const submit=async(value:string)=>{
    const input=view.container.querySelector('input')!;
    await act(async()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});
    await act(async()=>view.container.querySelector('form')!.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));await tick();
  };
  try {
    assert.equal(view.container.querySelector('input'),null);
    await click('[data-site-data-action="manual"]');
    await submit('file:///private');assert.ok(view.container.querySelector('[role="alert"]'));assert.equal(document.querySelector('[role="alertdialog"]'),null);
    await submit('https://APP.example.test:8443/private?secret=1');
    assert.ok(document.querySelector('[role="alertdialog"]')!.textContent!.includes(selected));
    assert.ok(!document.querySelector('[role="alertdialog"]')!.textContent!.includes('secret'));
    await click(confirm);assert.deepEqual(cleared,[selected]);
  } finally {await view.close();}
});

test('list errors support refresh and remote mode has no clearing control',async()=>{
  let fail=true;
  const view=await fixture({list:async()=>{if(fail)throw new Error('offline');return [selected];},clear:async()=>assert.fail('must not clear')});
  try {
    assert.ok(view.container.querySelector('[role="alert"]'));fail=false;
    await click('[data-site-data-action="refresh"]');assert.ok(view.container.querySelector(row));
  } finally {await view.close();}
  const remote=await fixture();try {assert.equal(remote.container.querySelector('button'),null);}finally{await remote.close();}
});
