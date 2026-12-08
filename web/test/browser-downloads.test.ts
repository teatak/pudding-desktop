import assert from "node:assert/strict";
import {after, test} from "node:test";
import {JSDOM} from "jsdom";
import {act, createElement} from "react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createTestViteServer} from "./vite-test-server.ts";
import type {BrowserDownload, BrowserDownloadList as DownloadList} from "../src/lib/desktopBridge.ts";

const dom=new JSDOM("<!doctype html><body></body>",{url:"http://localhost"});
for(const name of ["window","document","navigator","HTMLElement","Element","Node"] as const) {
  Object.defineProperty(globalThis,name,{configurable:true,value:dom.window[name]});
}
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
const {createRoot}=await import("react-dom/client");
const server=await createTestViteServer();
const {BrowserDownloadList, BrowserDownloads}=await server.ssrLoadModule("/src/browser/BrowserDownloads.tsx");
const {setLocale,translate}=await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("en");
after(()=>dom.window.close());
const t=(key:string)=>translate(key,"en");
const record=(id:string,extra:Partial<BrowserDownload>={}):BrowserDownload=>({
  id,sessionID:"s",tabID:"tab",windowID:"",url:"https://export.test/file",filename:id+".txt",
  state:"progressing",receivedBytes:3,totalBytes:12,startedAt:"2026-11-13T01:00:00Z",...extra,
});
const tick=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
async function fixture(options:{
  list:()=>Promise<DownloadList>;
  cancel?:(id:string)=>Promise<unknown>;
  reveal?:(id:string)=>Promise<void>;
  remove?:(id:string)=>Promise<{removed:number}>;
  clear?:()=>Promise<{removed:number}>;
}) {
  const listeners=new Set<(event?:{sessionID?:string})=>void>();
  Object.assign(window,{puddingElectronDesktop:{browserDownloads:{
    list:()=>options.list(),
    cancel:({downloadID}:{downloadID:string})=>options.cancel!(downloadID),
    reveal:({downloadID}:{downloadID:string})=>options.reveal!(downloadID),
    remove:({downloadID}:{downloadID:string})=>options.remove!(downloadID),
    clear:()=>options.clear!(),
    onChanged:(listener:(event?:{sessionID?:string})=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};},
  }}});
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity},mutations:{gcTime:Infinity}}});
  const container=document.body.appendChild(document.createElement("div")),root=createRoot(container);
  const render=async()=>{
    await act(async()=>root.render(createElement(QueryClientProvider,{client},createElement(BrowserDownloadList))));
    await tick();
  };
  await render();
  return {
    container,render,listeners,
    change:async(sessionID?:string)=>{await act(async()=>{listeners.forEach(listener=>listener(sessionID?{sessionID}:{}));});await tick();},
    close:async()=>{await act(async()=>root.unmount());assert.equal(listeners.size,0);client.clear();container.remove();Reflect.deleteProperty(window,"puddingElectronDesktop");},
  };
}
const data=(downloads:BrowserDownload[],historyError:DownloadList["historyError"]=null):DownloadList=>({downloads,historyError,historyLimit:500});
const row=(container:Element,id:string)=>container.querySelector<HTMLElement>(`[data-download-id="${id}"]`);
const button=(container:Element,id:string,action:string)=>row(container,id)!.querySelector<HTMLButtonElement>(`[data-download-action="${action}"]`)!;

test("download controls act on exact records, retain errors and reflect native changes",async()=>{
  let records=[record("active",{sourceTitle:"Export document",windowID:"popup"}),record("done",{state:"completed",fileStatus:"available",receivedBytes:12})];
  let failed=true,lists=0;const cancelled:string[]=[],revealed:string[]=[];
  const view=await fixture({
    list:async()=>{lists++;return data(records);},
    cancel:async(id)=>{cancelled.push(id);if(failed) throw new Error("native failure");records=records.map(item=>item.id===id?{...item,state:"cancelled"}:item);},
    reveal:async(id)=>{revealed.push(id);},
  });
  try {
    const progress=()=>row(view.container,"active")?.querySelector<HTMLProgressElement>("progress");
    assert.equal(progress()!.value,3);assert.equal(progress()!.max,12);
    assert.ok(row(view.container,"active")?.textContent?.includes("Export document"));
    await act(async()=>button(view.container,"active","cancel").click());await tick();
    assert.deepEqual(cancelled,["active"]);assert.ok(view.container.querySelector('[role="alert"]'));assert.ok(progress());
    failed=false;
    await act(async()=>button(view.container,"active","cancel").click());await tick();
    assert.deepEqual(cancelled,["active","active"]);assert.equal(progress(),null);
    assert.ok(row(view.container,"active")?.textContent?.includes(t("browser.downloads_cancelled")));
    await act(async()=>button(view.container,"done","reveal").click());await tick();
    assert.deepEqual(revealed,["done"]);
    const before=lists;
    records=records.map(item=>item.id==="done"?{...item,fileStatus:"missing"}:item);
    await view.change("other");assert.ok(lists>before);assert.equal(button(view.container,"done","reveal").disabled,true);
    assert.ok(row(view.container,"done")?.textContent?.includes(t("browser.downloadsMissing")));
  } finally {await view.close();}
});

test("download list reports load/storage failures and refreshes file status after reveal failure",async()=>{
  let failLoad=true,historyError:DownloadList["historyError"]={operation:"read",message:"corrupt"};
  let rows=[record("done",{state:"completed",fileStatus:"available"})];
  const view=await fixture({
    list:async()=>{if(failLoad) throw new Error("offline");return data(rows,historyError);},
    reveal:async()=>{rows=[{...rows[0],fileStatus:"missing"}];throw new Error("file moved");},
  });
  try {
    assert.ok(view.container.querySelector('[role="alert"]'));
    failLoad=false;await view.change("s");
    assert.ok(view.container.textContent?.includes(t("browser.downloadsHistory_read")));
    await act(async()=>button(view.container,"done","reveal").click());await tick();
    assert.equal(button(view.container,"done","reveal").disabled,true);
    assert.ok(view.container.textContent?.includes(t("browser.downloadsAction_reveal")));
    historyError={operation:"write",message:"read-only"};await view.change("s");
    assert.ok(view.container.textContent?.includes(t("browser.downloadsHistory_write")));
    historyError=null;await view.change("s");
    assert.ok(!view.container.textContent?.includes(t("browser.downloadsHistory_write")));
  } finally {await view.close();}
});

test("download list shows records across conversations globally",async()=>{
  const view=await fixture({list:async()=>data([record("old",{sessionID:"s"}),record("new",{sessionID:"other",state:"failed",errorCode:"interrupted_on_restart"})])});
  try {
    assert.ok(row(view.container,"old"));
    assert.ok(row(view.container,"new"));
    assert.ok(row(view.container,"new")?.textContent?.includes(t("browser.downloadsRestarted")));
  } finally {await view.close();}
});

test("download list removes individual finished records and clears history while keeping active downloads",async()=>{
  let records=[
    record("active"),
    record("done1",{state:"completed",fileStatus:"available",receivedBytes:12}),
    record("done2",{state:"failed",error:"network error"}),
  ];
  const view=await fixture({
    list:async()=>data(records),
    remove:async(id)=>{records=records.filter(item=>item.id!==id);return {removed:1};},
    clear:async()=>{records=records.filter(item=>item.state==="progressing");return {removed:1};},
  });
  try {
    assert.ok(row(view.container,"done1"));
    assert.ok(row(view.container,"done2"));
    await act(async()=>button(view.container,"done1","remove").click());await tick();
    assert.equal(row(view.container,"done1"),null);
    assert.ok(row(view.container,"done2"));
    const clearBtn=view.container.querySelector<HTMLButtonElement>('[data-download-action="clear"]')!;
    assert.ok(clearBtn);
    await act(async()=>clearBtn.click());await tick();
    assert.equal(row(view.container,"done2"),null);
    assert.ok(row(view.container,"active"));
    assert.equal(view.container.querySelector('[data-download-action="clear"]'),null);
  } finally {await view.close();}
});

test("toolbar downloads button indicates active progress and unseen completion",async()=>{
  let records=[record("dl1",{state:"progressing",receivedBytes:6,totalBytes:12})];
  const listeners=new Set<(event?:{sessionID?:string})=>void>();
  Object.assign(window,{puddingElectronDesktop:{browserDownloads:{
    list:async()=>data(records),
    cancel:async()=>undefined,
    reveal:async()=>undefined,
    remove:async()=>({removed:1}),
    clear:async()=>({removed:1}),
    onChanged:(listener:(event?:{sessionID?:string})=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};},
  }}});
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity},mutations:{gcTime:Infinity}}});
  const container=document.body.appendChild(document.createElement("div")),root=createRoot(container);
  try {
    await act(async()=>root.render(createElement(QueryClientProvider,{client},createElement(BrowserDownloads,{active:true}))));
    await tick();
    const trigger=()=>container.querySelector<HTMLButtonElement>("[data-download-indicator]")!;
    assert.equal(trigger().dataset.downloadIndicator,"progressing");
    records=[record("dl1",{state:"completed",fileStatus:"available",receivedBytes:12,totalBytes:12})];
    await act(async()=>{listeners.forEach(fn=>fn({sessionID:"other"}));});await tick();
    assert.equal(trigger().dataset.downloadIndicator,"unseen");
  } finally {
    await act(async()=>root.unmount());client.clear();container.remove();Reflect.deleteProperty(window,"puddingElectronDesktop");
  }
});
