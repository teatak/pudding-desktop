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
const {BrowserDownloadList}=await server.ssrLoadModule("/src/browser/BrowserDownloads.tsx");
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
  list:(sessionID:string)=>Promise<DownloadList>;
  cancel?:(sessionID:string,id:string)=>Promise<unknown>;
  reveal?:(sessionID:string,id:string)=>Promise<void>;
}) {
  const listeners=new Set<(event:{sessionID:string})=>void>();
  Object.assign(window,{puddingElectronDesktop:{browserDownloads:{
    list:({sessionID}:{sessionID:string})=>options.list(sessionID),
    cancel:({sessionID,downloadID}:{sessionID:string;downloadID:string})=>options.cancel!(sessionID,downloadID),
    reveal:({sessionID,downloadID}:{sessionID:string;downloadID:string})=>options.reveal!(sessionID,downloadID),
    onChanged:(listener:(event:{sessionID:string})=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};},
  }}});
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity},mutations:{gcTime:Infinity}}});
  const container=document.body.appendChild(document.createElement("div")),root=createRoot(container);
  const render=async(sessionID="s")=>{
    await act(async()=>root.render(createElement(QueryClientProvider,{client},createElement(BrowserDownloadList,{key:sessionID,sessionID}))));
    await tick();
  };
  await render();
  return {
    container,render,listeners,
    change:async(sessionID:string)=>{await act(async()=>{listeners.forEach(listener=>listener({sessionID}));});await tick();},
    close:async()=>{await act(async()=>root.unmount());assert.equal(listeners.size,0);client.clear();container.remove();Reflect.deleteProperty(window,"puddingElectronDesktop");},
  };
}
const data=(downloads:BrowserDownload[],historyError:DownloadList["historyError"]=null):DownloadList=>({downloads,historyError,historyLimit:500});
const row=(container:Element,id:string)=>container.querySelector<HTMLElement>(`[data-download-id="${id}"]`);
const button=(container:Element,id:string,action:string)=>row(container,id)!.querySelector<HTMLButtonElement>(`[data-download-action="${action}"]`)!;

test("download controls act on exact records, retain errors and reflect native changes",async()=>{
  let records=[record("active",{sourceTitle:"Export document",windowID:"popup"}),record("done",{state:"completed",fileStatus:"available",receivedBytes:12})];
  let failed=true,lists=0;const cancelled:string[][]=[],revealed:string[][]=[];
  const view=await fixture({
    list:async()=>{lists++;return data(records);},
    cancel:async(s,id)=>{cancelled.push([s,id]);if(failed) throw new Error("native failure");records=records.map(item=>item.id===id?{...item,state:"cancelled"}:item);},
    reveal:async(s,id)=>{revealed.push([s,id]);},
  });
  try {
    const progress=()=>row(view.container,"active")?.querySelector<HTMLProgressElement>("progress");
    assert.equal(progress()!.value,3);assert.equal(progress()!.max,12);
    assert.ok(row(view.container,"active")?.textContent?.includes("Export document"));
    await act(async()=>button(view.container,"active","cancel").click());await tick();
    assert.deepEqual(cancelled,[["s","active"]]);assert.ok(view.container.querySelector('[role="alert"]'));assert.ok(progress());
    failed=false;
    await act(async()=>button(view.container,"active","cancel").click());await tick();
    assert.deepEqual(cancelled,[["s","active"],["s","active"]]);assert.equal(progress(),null);
    assert.ok(row(view.container,"active")?.textContent?.includes(t("browser.downloads_cancelled")));
    await act(async()=>button(view.container,"done","reveal").click());await tick();
    assert.deepEqual(revealed,[["s","done"]]);
    const before=lists;await view.change("foreign");assert.equal(lists,before);
    records=records.map(item=>item.id==="done"?{...item,fileStatus:"missing"}:item);
    await view.change("s");assert.ok(lists>before);assert.equal(button(view.container,"done","reveal").disabled,true);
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

test("switching conversations clears old records and actions while keeping each query scoped",async()=>{
  const requests:string[]=[];
  const view=await fixture({list:async(sessionID)=>{requests.push(sessionID);return data([record("old"),record("new",{sessionID:"other",state:"failed",errorCode:"interrupted_on_restart"})]);}});
  try {
    assert.ok(row(view.container,"old"));assert.equal(row(view.container,"new"),null);
    await view.render("other");
    assert.equal(row(view.container,"old"),null);assert.ok(row(view.container,"new"));
    assert.ok(row(view.container,"new")?.textContent?.includes(t("browser.downloadsRestarted")));
    assert.deepEqual(requests,["s","other"]);assert.equal(view.listeners.size,1);
  } finally {await view.close();}
});
