import assert from "node:assert/strict";
import { after, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
after(() => server.close());
const requests = await server.ssrLoadModule('/src/lib/turnFileChangeRequests.ts');
const pages = await server.ssrLoadModule('/src/components/transcript/useTranscriptTurns.ts');
const key = ['session', 'session', 'turns', 'pages'];
const turn = (state = 'applied', revision = 100) => ({ id:'old-turn', sessionID:'session', clientMessageID:'client', status:'completed', createdAt:'2026-10-01T00:00:00Z', updatedAt:'2026-10-01T00:00:01Z', messages:[], fileChangeState:state, fileChangeRevision:revision });
function setup() {
 const client = new QueryClient();
 client.setQueryData(key, {pages:[{turns:[{...turn(),id:'new-turn'}],hasMore:true},{turns:[turn()],hasMore:false}],pageParams:[undefined,'new-turn']});
 return {client, read:()=> (client.getQueryData(key) as any).pages[1].turns[0], run:(action='undo',revision=100)=>requests.replayTurnFileChanges(client,'token','session','old-turn',action,revision)};
}
for (const action of ['undo','redo']) test(`${action}: lost success reconciles the old turn without sending another write`, async t => {
 const {client,read,run}=setup(); const calls:any[]=[];
 const state=action==='undo'?'undone':'applied';
 t.mock.method(globalThis,'fetch',async(url,init)=>{calls.push({url,init});if(init?.method==='POST')throw new TypeError('lost success');return Response.json(turn(state,101));});
 assert.equal(await run(action),'refreshed');
 assert.equal(calls.length,2);assert.match(String(calls[1].url),/\/turns\/old-turn$/);assert.equal(calls[0].init.body,'{"expectedRevision":100}');
 assert.equal(read().fileChangeState,state);assert.equal(read().fileChangeRevision,101);
 assert.equal(requests.turnFileChangeRequestStatus(client,'token','session','old-turn'),'idle');
});
test('failed reconciliation survives unmount: retry only GETs, including after later cycles',async t=>{
 const {client,read,run}=setup();let online=false;const methods:string[]=[];
 t.mock.method(globalThis,'fetch',async(_url,init)=>{methods.push(init?.method??'GET');if(!online)throw new TypeError('offline');return Response.json(turn('applied',104));});
 await assert.rejects(run());assert.equal(requests.turnFileChangeRequestStatus(client,'token','session','old-turn'),'reconcile');
 await assert.rejects(run());online=true;
 assert.equal(await requests.replayTurnFileChanges(client,'token','session','old-turn','redo',999),'refreshed');
 assert.deepEqual(methods,['POST','GET','GET','GET']);assert.equal(read().fileChangeRevision,104);assert.equal(read().fileChangeState,'applied');
});
test('request never executed: refresh retains direction; only a fresh explicit action writes',async t=>{
 const {read,run}=setup();let writes=0;
 t.mock.method(globalThis,'fetch',async(_url,init)=>{if(init?.method==='POST'){writes++;if(writes===1)throw new TypeError('not sent');return Response.json({state:'undone',revision:101});}return Response.json(turn());});
 assert.equal(await run(),'refreshed');assert.equal(writes,1);assert.equal(read().fileChangeState,'applied');
 assert.equal(await run(),'confirmed');assert.equal(writes,2);assert.equal(read().fileChangeRevision,101);
});
test('real 409 remains an error while refreshing the current state',async t=>{
 const {read,run}=setup();let writes=0;
 t.mock.method(globalThis,'fetch',async(_url,init)=>{if(init?.method==='POST'){writes++;return Response.json({error:'turn_file_changes_conflict'},{status:409});}return Response.json(turn('applied',102));});
 await assert.rejects(run(),(error:any)=>error.status===409);assert.equal(writes,1);assert.equal(read().fileChangeRevision,102);
});

test("workspace busy leaves undo immediately retryable without a reconciliation read", async (t) => {
  const { client, read, run } = setup();
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    methods.push(init?.method ?? "GET");
    return methods.length === 1
      ? Response.json({ error: "workspace_busy" }, { status: 409 })
      : Response.json({ state: "undone", revision: 101 });
  });
  await assert.rejects(run(), { code: "workspace_busy" });
  assert.equal(requests.turnFileChangeRequestStatus(client, "token", "session", "old-turn"), "idle");
  assert.equal(read().fileChangeRevision, 100);
  assert.equal(await run(), "confirmed");
  assert.deepEqual(methods, ["POST", "POST"]);
  assert.equal(read().fileChangeRevision, 101);
});
test('simultaneous cards share one attempt and notify pending/reconciliation status',async t=>{
 const {client,run}=setup();let release!:()=>void,writes=0;const statuses:string[]=[];
 const unsubscribe=requests.subscribeTurnFileChangeRequests(client,()=>statuses.push(requests.turnFileChangeRequestStatus(client,'token','session','old-turn')));
 t.mock.method(globalThis,'fetch',async()=>{writes++;await new Promise<void>(r=>release=r);return Response.json({state:'undone',revision:101});});
 const first=run(),second=run();assert.equal(first,second);await Promise.resolve();release();await first;unsubscribe();
 assert.equal(writes,1);assert.deepEqual(statuses,['pending','idle']);
});
test('late action/GET/list/SSE data cannot roll back a newer replay revision',async t=>{
 const {client,read,run}=setup();let release!:()=>void;
 t.mock.method(globalThis,'fetch',async()=>{await new Promise<void>(r=>release=r);return Response.json({state:'undone',revision:101});});
 const pending=run();await Promise.resolve();
 client.setQueryData(key,(data:any)=>({...data,pages:data.pages.map((p:any)=>({...p,turns:p.turns.map((v:any)=>v.id==='old-turn'?turn('applied',104):v)}))}));
 release();await pending;assert.equal(read().fileChangeRevision,104);assert.equal(read().fileChangeState,'applied');
 const newer={...turn('undone',103),error:'new metadata'};
 const sse=pages.upsertTurnIntoPages(client.getQueryData(key),newer);assert.equal(sse.pages[1].turns[0].fileChangeRevision,104);assert.equal(sse.pages[1].turns[0].error,'new metadata');
 const incoming={pages:[{turns:[newer],hasMore:false}],pageParams:[undefined]};
 const merged=requests.preserveTurnFileChangePages(client.getQueryData(key),incoming);assert.equal(merged.pages[0].turns[0].fileChangeState,'applied');
});
test('auth/session/query client isolate pending reconciliation',async t=>{
 const {client,run}=setup();let writes=0;
 t.mock.method(globalThis,'fetch',async(_url,init)=>{if(init?.method==='POST')writes++;throw new TypeError('offline');});
 await assert.rejects(run());
 for(const [c,token,session] of [[client,'other','session'],[client,'token','other'],[new QueryClient(),'token','session']] as const) {
  await assert.rejects(requests.replayTurnFileChanges(c,token,session,'old-turn','undo',100));
 }
 assert.equal(writes,4);
});
