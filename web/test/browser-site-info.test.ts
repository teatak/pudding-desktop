import assert from 'node:assert/strict';
import {after,test} from 'node:test';
import {JSDOM} from 'jsdom';
import {act,createElement} from 'react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {createTestViteServer} from './vite-test-server.ts';
import {browserConnectionError} from '../src/browser/browserConnectionError.ts';
import type {BrowserSiteInfo as Info,BrowserSiteAction} from '../src/lib/desktopBridge.ts';

const dom=new JSDOM('<!doctype html><body></body>',{url:'http://localhost',pretendToBeVisual:true});
for(const name of ['window','document','navigator','HTMLElement','Element','Node','NodeFilter','HTMLInputElement','MutationObserver','CustomEvent','Event','MouseEvent'] as const) Object.defineProperty(globalThis,name,{configurable:true,value:dom.window[name]});
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,getComputedStyle:dom.window.getComputedStyle.bind(dom.window)});
const {createRoot}=await import('react-dom/client');
const server=await createTestViteServer();
const {BrowserSiteInfo}=await server.ssrLoadModule('/src/browser/BrowserSiteInfo.tsx');
const {BrowserLoadErrorPage}=await server.ssrLoadModule('/src/browser/ElectronWebviewBrowser.tsx');
const {setLocale,translate}=await server.ssrLoadModule('/src/i18n/index.ts');
setLocale('en');after(()=>dom.window.close());
const tick=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,30));});
const click=async(selector:string)=>{const button=document.querySelector<HTMLButtonElement>(selector);assert.ok(button,selector);await act(async()=>button.click());await tick();};
const base:Info={sessionID:'s',tabID:'t',pageID:'doc1',origin:'https://current.test',connection:'https',canClear:true,permissions:[],certificate:{protocol:'TLS 1.3',issuer:'Fixture CA',subject:'current.test',validFrom:1,validTo:2000000000}};
async function fixture(initial:Info=base) {
  let info=initial,failed=false;const cleared:BrowserSiteAction[]=[],revoked:object[]=[],queries:object[]=[];
  const pageListeners=new Set<(value:object)=>void>(),permissionListeners=new Set<()=>void>();
  Object.assign(window,{puddingElectronDesktop:{browserSiteInfo:{
    get:async(request:object)=>{queries.push(request);if(failed)throw Error('read failed');return info;},
    clear:async(request:BrowserSiteAction)=>{cleared.push(request);return {origin:request.origin};},
    revoke:async(request:object)=>{revoked.push(request);info={...info,permissions:[]};},
  },browserPermissions:{onChanged:(listener:()=>void)=>{permissionListeners.add(listener);return()=>permissionListeners.delete(listener);}}},puddingElectronBrowser:{onUpdated:(listener:(value:object)=>void)=>{pageListeners.add(listener);return()=>pageListeners.delete(listener);}}});
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity},mutations:{gcTime:Infinity}}});
  const container=document.body.appendChild(document.createElement('div')),root=createRoot(container);
  const render=async(active=true)=>{await act(async()=>root.render(createElement(QueryClientProvider,{client},createElement(BrowserSiteInfo,{sessionID:'s',tabID:'t',url:'https://current.test/page',active}))));await tick();};
  await render();
  return {container,render,cleared,revoked,queries,setInfo:(value:Info)=>{info=value;},setFailed:(value:boolean)=>{failed=value;},
    page:async(value:object)=>{await act(async()=>pageListeners.forEach(listener=>listener(value)));await tick();},
    permissions:async()=>{await act(async()=>permissionListeners.forEach(listener=>listener()));await tick();},
    close:async()=>{await act(async()=>root.unmount());client.clear();container.remove();assert.equal(pageListeners.size,0);assert.equal(permissionListeners.size,0);Reflect.deleteProperty(window,'puddingElectronDesktop');Reflect.deleteProperty(window,'puddingElectronBrowser');}};
}
const open=()=>click('[data-browser-site-info-trigger]');

test('issuer prefers its verified organization and falls back to the common name when enrichment is unavailable',async()=>{
  const f=await fixture({...base,certificate:{...base.certificate!,issuerOrganization:'Fixture organization'}});
  const issuer=()=>document.querySelector<HTMLElement>('[data-site-certificate] dd[title]');
  try {
    await open();assert.equal(issuer()?.textContent?.trim(),'Fixture organization');assert.equal(issuer()?.title,'Fixture CA');
    f.setInfo(base);await f.permissions();
    assert.equal(issuer()?.textContent?.trim(),'Fixture CA');assert.equal(issuer()?.title,'Fixture CA');
  }finally{await f.close();}
});

test('panel uses native site identity, exposes transport metadata and confirms the exact clear target',async()=>{
  const f=await fixture();try{
    await open();
    assert.ok(document.querySelector('[data-site-certificate]')?.textContent?.includes('Fixture CA'));
    assert.deepEqual(f.queries[0],{sessionID:'s',tabID:'t'},'address drafts cannot select a different native page');
    await click('[data-site-info-action=clear]');assert.equal(document.querySelector('[data-browser-site-info]'),null);
    assert.ok(document.querySelector('[role=alertdialog] [data-slot=alert-dialog-description]')?.textContent?.includes(base.origin!));
    await click('[role=alertdialog] [data-dialog-cancel]');assert.deepEqual(f.cleared,[]);
    await open();await click('[data-site-info-action=clear]');await click('[data-site-data-action=confirm]');
    assert.deepEqual(f.cleared,[{sessionID:'s',tabID:'t',pageID:'doc1',origin:'https://current.test'}]);
  }finally{await f.close();}
});

test('navigation and hidden surfaces dismiss stale site controls and confirmation',async()=>{
  const f=await fixture();try{
    await open();await f.page({sessionID:'other',tabID:'t',loading:true});assert.ok(document.querySelector('[data-browser-site-info]'));
    await f.page({sessionID:'s',tabID:'t',url:'https://current.test/page',loading:true});assert.equal(document.querySelector('[data-browser-site-info]'),null);
    await open();await click('[data-site-info-action=clear]');
    await f.page({sessionID:'s',tabID:'t',url:'https://next.test',loading:false});assert.equal(document.querySelector('[role=alertdialog]'),null);assert.deepEqual(f.cleared,[]);
    await open();await f.render(false);assert.equal(document.querySelector('[data-browser-site-info]'),null);
  }finally{await f.close();}
});

test('embedded permission shows its origin and resets only the selected native permission',async()=>{
  const permission={id:'frame-camera',sessionID:'s',tabID:'t',windowID:'',topOrigin:'https://current.test',origin:'https://embedded.test',permission:'camera' as const,decision:'allowed' as const};
  const f=await fixture({...base,permissions:[permission]});try{
    await open();const row=document.querySelector('[data-permission-id=frame-camera]');assert.ok(row?.textContent?.includes(permission.origin));
    await click('[data-permission-id=frame-camera] button');assert.deepEqual(f.revoked,[{sessionID:'s',tabID:'t',pageID:'doc1',origin:'https://current.test',permissionID:'frame-camera'}]);
    await f.permissions();assert.equal(document.querySelector('[data-permission-id=frame-camera]'),null);
    f.setFailed(true);await f.permissions();assert.ok(document.querySelector('[data-browser-site-info] [role=alert]'));assert.equal(document.querySelector('[data-site-certificate]'),null,'failed refresh must not present old security information');
  }finally{await f.close();}
});

test('connection errors are classified without treating certificate failures as network failures',()=>{
  for(const [code,kind] of Object.entries({ERR_CERT_DATE_INVALID:'certificateDate',ERR_CERT_COMMON_NAME_INVALID:'certificateName',ERR_CERT_AUTHORITY_INVALID:'certificate',ERR_SSL_PROTOCOL_ERROR:'tls',ERR_NAME_NOT_RESOLVED:'dns',ERR_INTERNET_DISCONNECTED:'offline',ERR_TIMED_OUT:'timeout',ERR_CONNECTION_REFUSED:'refused',ERR_CONNECTION_RESET:'interrupted',ERR_PROXY_CONNECTION_FAILED:'proxy',ERR_BLOCKED_BY_ADMINISTRATOR:'blocked',ERR_FAILED:'generic'})) {
    assert.equal(browserConnectionError(code).kind,kind);assert.equal(browserConnectionError('net::'+code).kind,kind);
  }
});

test('error page renders targeted translated guidance and keeps certificate failures blocked',async()=>{
  const container=document.body.appendChild(document.createElement('div')),root=createRoot(container);let reloads=0;
  try{
    for(const locale of ['zh-CN','zh-TW','en']) {
      await act(async()=>setLocale(locale));
      for(const code of ['ERR_CERT_DATE_INVALID','ERR_CERT_COMMON_NAME_INVALID','ERR_CERT_AUTHORITY_INVALID','ERR_NAME_NOT_RESOLVED','ERR_INTERNET_DISCONNECTED','ERR_CONNECTION_REFUSED','ERR_PROXY_CONNECTION_FAILED']) {
        await act(async()=>root.render(createElement(BrowserLoadErrorPage,{error:{url:'https://failed.test',code,description:'raw'},onReload:()=>reloads++})));
        assert.ok(container.textContent?.includes(translate(browserConnectionError(code).descriptionKey,locale)));
        const buttons=container.querySelectorAll('button');assert.equal(buttons.length,1,'only retry; no certificate bypass action');
        assert.equal(buttons[0].textContent?.trim(),translate('browser.errorReload',locale));
      }
    }
    await act(async()=>container.querySelector('button')!.click());assert.equal(reloads,1);
  }finally{await act(async()=>root.unmount());container.remove();setLocale('en');}
});
