import assert from "node:assert/strict";
import { after, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
after(() => server.close());
const requests = await server.ssrLoadModule('/src/lib/projectGitRequests.ts');
const status = { rootID:'root', available:true, revision:'b'.repeat(64), head:'commit', branch:'main', detached:false, ahead:0, behind:0, clean:true, files:[], fileCount:0, stagedCount:0, unstagedCount:0, untrackedCount:0, conflictedCount:0 };
const commit = { message:'Original', stageAll:true, expectedRevision:'a'.repeat(64) };
const branch = { name:'feature/recover', expectedRevision:'a'.repeat(64) };
for (const kind of ['commit','branch']) test(`${kind}: uncertain retry retains original payload and identity after current status changes`, async t => {
 const client=new QueryClient(), calls:any[]=[]; let fail=true;
 t.mock.method(globalThis,'fetch',async (_url,init)=>{calls.push(JSON.parse(init.body));if(fail){fail=false;throw new TypeError('lost response');}return Response.json(status);});
 const run=(revision:string)=>kind==='commit'?requests.commitGitOnce(client,'token','session','root',{...commit,expectedRevision:revision}):requests.createGitBranchOnce(client,'token','session','root',{...branch,expectedRevision:revision});
 await assert.rejects(run('a'.repeat(64)));
 await run('b'.repeat(64)); assert.deepEqual(calls[0],calls[1]);
 await run('b'.repeat(64)); assert.notEqual(calls[2].clientRequestID,calls[0].clientRequestID);
});
test('concurrent commit requests share one flight; cancellation creates a distinct intent',async t=>{
 const client=new QueryClient();let finish!:()=>void;const calls:any[]=[];
 t.mock.method(globalThis,'fetch',async (_url,init)=>{calls.push(JSON.parse(init.body));await new Promise<void>(r=>finish=r);return Response.json(status);});
 const run=()=>requests.commitGitOnce(client,'token','session','root',commit);
 const first=run(),second=run();assert.equal(first,second);finish();await first;assert.equal(calls.length,1);
 const third=run();requests.forgetGitAttempt(client,'token','session','root','commit');finish();await third;
 const fourth=run();finish();await fourth;assert.notEqual(calls[1].clientRequestID,calls[2].clientRequestID);
});
test('state conflict requires a new reviewed action; network failure keeps the attempt',async t=>{
 const client=new QueryClient(),calls:any[]=[];let conflict=false;
 t.mock.method(globalThis,'fetch',async (_url,init)=>{calls.push(JSON.parse(init.body));if(!conflict)throw new TypeError('offline');return Response.json({error:'git_state_conflict'},{status:409});});
 const run=()=>requests.commitGitOnce(client,'token','session','root',commit);
 await assert.rejects(run());assert.deepEqual(requests.gitCommitAttempt(client,'token','session','root'),commit);
 conflict=true;await assert.rejects(run());assert.equal(requests.gitCommitAttempt(client,'token','session','root'),undefined);
 await assert.rejects(run());assert.notEqual(calls[2].clientRequestID,calls[0].clientRequestID);
});
test('changed branch name, explicit cancel, session and auth have independent identities',async t=>{
 const client=new QueryClient(),calls:any[]=[];
 t.mock.method(globalThis,'fetch',async(_url,init)=>{calls.push(JSON.parse(init.body));throw new TypeError('offline');});
 const run=(name=branch.name,session='session',token='token')=>assert.rejects(requests.createGitBranchOnce(client,token,session,'root',{...branch,name}));
 await run();await run('other');requests.forgetGitAttempt(client,'token','session','root','branch');await run('other');await run('other','other');await run('other','session','other');
 assert.equal(new Set(calls.map(v=>v.clientRequestID)).size,5);
});
