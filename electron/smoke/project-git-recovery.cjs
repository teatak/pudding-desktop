const assert=require('node:assert/strict'), fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {execFileSync}=require('node:child_process');
module.exports=async({api,js:evaluate,waitFor,click,clickText,input,check,screenshot,window,home,sessionID,secondaryID,projectID,projectRoot})=>{
 const js=async source=>{try{return await evaluate(source);}catch(error){throw new Error('Renderer script failed: '+source+'\n'+error.message);}};
 const q=JSON.stringify, findings=[];
 const finding=async(id,title,details)=>{findings.push({id,title,...details});fs.writeFileSync(path.join(process.env.PUDDING_SMOKE_OUTPUT,'findings.json'),JSON.stringify(findings,null,2));await screenshot(id);check(id+': '+title);};
 const git=(args,dir=projectRoot)=>execFileSync('git',['-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-c','commit.gpgSign=false','-C',dir,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const nav=search=>js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
 const invalidate=key=>js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:${q(key)}}))`);
 const fault=async(suffix,method='POST',mode='lost')=>js(`(()=>{const original=window.fetch.bind(window);window.__auditFetch=original;window.__auditCalls=[];window.__auditStatus=undefined;window.fetch=async(...args)=>{const url=new URL(typeof args[0]==='string'?args[0]:args[0].url,location.href);if(url.pathname.endsWith(${q(suffix)})&&(args[1]?.method||'GET')===${q(method)}){window.__auditCalls.push(args[1]?.body);if(${q(mode)}==='before')throw new TypeError('M05 simulated network failure');const response=await original(...args);window.__auditStatus=response.status;throw new TypeError('M05 discarded committed response');}return original(...args)}})()`);
 const restore=()=>js('window.fetch=window.__auditFetch;void 0');
 // Restore the simulated transport and activate Retry in one renderer task.
 // Polling/focus refetches can otherwise remove it between native hit testing
 // and click delivery. The normal component handler still owns the request.
 const restoreAndRetry=()=>js(`(()=>{const button=[...document.querySelectorAll('[role="dialog"] button')].find(el=>el.textContent.trim()==='重试');if(!button||button.disabled)throw new Error('Retry must be available');window.fetch=window.__auditFetch;button.click();})()`);
 // Only disposable repositories and a local bare remote are touched.
 git(['init','-b','main']);git(['config','user.name','M05 audit']);git(['config','user.email','m05@example.invalid']);
 fs.writeFileSync(path.join(projectRoot,'audit.txt'),'base\n');git(['add','.']);git(['commit','-m','Audit baseline']);
 const roots=(await api(`/sessions/${sessionID}/project/tree`)).roots;const rootID=roots.find(r=>r.path===projectRoot).id;
 const route=`/sessions/${sessionID}/project/git`;
 const op=(name,body={})=>api(route+'/'+name,'POST',{rootID,...body});
 const status=()=>api(route+'/status?'+new URLSearchParams({rootID}));
 fs.writeFileSync(path.join(projectRoot,'audit.txt'),'edit\n');
 assert.equal((await status()).files.find(f=>f.path==='audit.txt').worktreeStatus,'M');
 assert.equal((await op('stage',{paths:['audit.txt']})).stagedCount,1);
 assert.equal((await op('unstage',{paths:['audit.txt']})).stagedCount,0);
 await op('discard',{paths:['audit.txt']});assert.equal(fs.readFileSync(path.join(projectRoot,'audit.txt'),'utf8'),'base\n');
 check('real Git status, stage, unstage and explicit discard preserve the expected index and worktree');
 // Local publication and fast-forward synchronization exercise real Git transport without external services.
 const remote=path.join(home,'remote.git');fs.mkdirSync(remote);git(['init','--bare','-b','main'],remote);git(['remote','add','origin',remote]);await op('publish');
 const peer=path.join(home,'peer');git(['clone',remote,peer],home);git(['config','user.name','M05 peer'],peer);git(['config','user.email','peer@example.invalid'],peer);
 fs.writeFileSync(path.join(peer,'peer.txt'),'remote change\n');git(['add','.'],peer);git(['commit','-m','Remote change'],peer);git(['push','origin','main'],peer);await op('sync');
 assert.equal(fs.readFileSync(path.join(projectRoot,'peer.txt'),'utf8'),'remote change\n');check('publish establishes upstream and sync fast-forwards from a disposable local remote');
 await op('branches',{name:'feature/normal'});await op('branches/rename',{name:'feature/renamed'});await op('branches/switch',{name:'main'});await op('branches/delete',{name:'feature/renamed'});
 assert.equal((await api(route+'/branches?'+new URLSearchParams({rootID}))).branches.some(b=>b.name==='feature/renamed'),false);check('branch create, rename, switch and merged-branch deletion work normally');
 // A successful commit loses its response; new files arrive before the same form retries.
 await nav({session:sessionID});await js(`import('/src/state/projectRevealStore.ts').then(m=>m.requestProjectFileReveal({sessionID:${q(sessionID)},rootPath:${q(projectRoot)},relativePath:'audit.txt'}))`);
 await waitFor(()=>js(`(()=>{const e=document.querySelector('button[aria-label="源代码管理"]');if(!e)return false;const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})()`),'Git UI entry ready');await click('button[aria-label="源代码管理"]');
 fs.writeFileSync(path.join(projectRoot,'audit.txt'),'first commit\n');await invalidate(['session',sessionID,'project','git']);
 const message='[data-project-git-list] [aria-label="提交信息"]', submit='[data-project-git-list] button[type="submit"]:enabled';
 await waitFor(()=>js(`!!document.querySelector(${q(message)})`),'commit form');await input(message,'M05 uncertain commit');
 await fault('/project/git/commit');await click(submit);await waitFor(()=>js(`window.__auditStatus===200&&!document.querySelector(${q(message)}).disabled`),'commit response lost');
 const firstHead=git(['rev-parse','HEAD']);assert.equal(git(['log','-1','--format=%s']),'M05 uncertain commit');assert.equal(await js(`document.querySelector(${q(message)}).value`),'M05 uncertain commit');await restore();
 await waitFor(()=>js(`document.querySelector(${q(submit)})?.innerText.includes('确认上次提交')&&!document.querySelector(${q(submit)}).disabled`),'clean repository still permits confirming the uncertain commit');
 await nav({session:secondaryID});await waitFor(()=>js(`!!document.querySelector('.pudding-conversation[data-session-id="${secondaryID}"]')`),'other conversation');await nav({session:sessionID});await click('button[aria-label="源代码管理"]');await waitFor(()=>js(`document.querySelector(${q(message)})?.value==='M05 uncertain commit'`),'uncertain commit survives remount');
 fs.writeFileSync(path.join(projectRoot,'later.txt'),'Unrelated work created after first commit\n');await invalidate(['session',sessionID,'project','git']);await click(submit);
 await waitFor(()=>js(`document.querySelector(${q(message)})?.value===''`),'commit retry acknowledged');const secondHead=git(['rev-parse','HEAD']);assert.equal(firstHead,secondHead);assert.equal(git(['ls-files','later.txt']),'');
 await finding('B28','uncertain commit retry confirms the original commit and preserves later work',{firstHead,secondHead});
 await input(message,'M05 uncertain commit');await click(submit);await waitFor(async()=>git(['rev-parse','HEAD'])!==firstHead&&await js(`!document.querySelector(${q(message)})?.value`),'deliberately new commit');assert.equal(git(['ls-files','later.txt']),'later.txt');check('same message in a deliberately new commit has a new identity');
 // A request that never reached Core must not expand its scope when retried.
 fs.writeFileSync(path.join(projectRoot,'offline.txt'),'original review\n');await invalidate(['session',sessionID,'project','git']);await input(message,'M05 offline review');
 const offlineHead=git(['rev-parse','HEAD']);await fault('/project/git/commit','POST','before');await click(submit);await waitFor(()=>js(`window.__auditCalls.length===1&&!document.querySelector(${q(message)}).disabled`),'request failed before reaching Core');await restore();
 fs.writeFileSync(path.join(projectRoot,'offline-later.txt'),'not part of original review\n');await invalidate(['session',sessionID,'project','git']);
 await js(`(()=>{const original=window.fetch.bind(window);window.__reviewFetch=original;window.__reviewStatus=undefined;window.fetch=async(...args)=>{const r=await original(...args);if(String(args[0]).includes('/project/git/commit')&&args[1]?.method==='POST')window.__reviewStatus=r.status;return r;}})()`);
 await click(submit);await waitFor(()=>js(`window.__reviewStatus===409&&!document.querySelector(${q(message)}).disabled`),'changed state requires review');assert.equal(git(['rev-parse','HEAD']),offlineHead);assert.equal(git(['ls-files','offline-later.txt']),'');assert.equal(await js(`document.querySelector(${q(message)}).value`),'M05 offline review');await js('window.fetch=window.__reviewFetch;void 0');
 await invalidate(['session',sessionID,'project','git']);await click(submit);await waitFor(async()=>git(['rev-parse','HEAD'])!==offlineHead&&await js(`!document.querySelector(${q(message)})?.value`),'fresh explicit action after reviewing changed state');check('an unexecuted stale request stops for review, preserves its draft and only a fresh action commits');
 // A branch creation retry must acknowledge the receipt while preserving a later branch choice.
 await clickText('main','[data-project-git-list] button');await clickText('创建新分支','[role="dialog"] button');await input('[role="dialog"] form input','feature/lost-response');
 await fault('/project/git/branches');await click('[role="dialog"] form button[type="submit"]');await waitFor(()=>js(`window.__auditStatus===200&&!document.querySelector('[role="dialog"] form input').disabled`),'branch committed with lost response');assert.equal(git(['branch','--show-current']),'feature/lost-response');await restore();
 await op('branches/switch',{name:'main'});await invalidate(['session',sessionID,'project','git']);
 await click('[role="dialog"] form button[type="submit"]');await waitFor(()=>js(`!document.querySelector('[role="dialog"] form input')`),'branch retry acknowledged');
 assert.equal(git(['branch','--show-current']),'main');await finding('B29','branch creation retry closes its dialog without switching away from a later branch choice',{});
 // Start a real sandboxed background process through the normal model tool path.
 fs.writeFileSync(path.join(projectRoot,'background.cjs'),'process.stdout.write("READY real background output\\n");setInterval(()=>process.stdout.write("tick\\n"),1000);\n');
 let providerFailure;const provider=http.createServer(async(req,res)=>{try{let raw='';for await(const c of req)raw+=c;const body=JSON.parse(raw);fs.writeFileSync(path.join(process.env.PUDDING_SMOKE_OUTPUT,'provider-request.json'),JSON.stringify({tools:body.tools?.map(t=>t.function.name),roles:body.messages?.map(m=>m.role)}));res.writeHead(200,{'Content-Type':'text/event-stream'});const send=(delta,finish)=>res.write(`data: ${JSON.stringify({choices:[{index:0,delta,finish_reason:finish}]})}\n\n`);
 if(!body.tools?.some(t=>t.function.name==='builtin_command_run'))send({content:'Background audit'},'stop');else if(body.messages.slice(body.messages.findLastIndex(m=>m.role==='user')+1).some(m=>m.role==='tool'))send({content:'后台任务已启动'},'stop');else send({tool_calls:[{index:0,id:'background-audit',type:'function',function:{name:'builtin_command_run',arguments:JSON.stringify({scope:'project',command:'node background.cjs',background:true})}}]},'tool_calls');res.end('data: [DONE]\n\n');}catch(e){providerFailure=e;res.destroy(e);}});
 await new Promise(r=>provider.listen(0,'127.0.0.1',r));
 let sid,pid;
 try{
 await api('/providers','POST',{id:'m05-process',displayName:'M05 process',protocol:'openai-compatible',baseURL:`http://127.0.0.1:${provider.address().port}/v1`,apiKey:'fixture',models:[{id:'process',contextWindow:64000,capabilities:{tools:true},limits:{maxOutputTokens:2048}}]});
 const session=await api('/sessions','POST',{title:'M05 process audit',provider:'m05-process',model:'process',projectID});sid=session.id;await api(`/sessions/${sid}`,'PATCH',{activeMode:'code',modeLease:'session'});
 await invalidate(['providers']);await invalidate(['sessions']);await nav({session:sid});await waitFor(()=>js(`!!document.querySelector('.pudding-conversation[data-session-id="${sid}"] textarea')`),'background composer');
 const turn=await api(`/sessions/${sid}/submit`,'POST',{clientMessageID:'process-audit',text:'启动测试后台任务'});
 await waitFor(async()=>{if(providerFailure)throw providerFailure;return(await api(`/sessions/${sid}/turns/${turn.turnID}`)).status==='completed';},'background tool completes',30000);
 const processes=(await api(`/sessions/${sid}/processes`)).processes;assert.equal(processes.length,1);pid=processes[0].processID;assert.equal(processes[0].running,true);assert.equal(processes[0].execution,'sandbox');
 await waitFor(async()=>(await api(`/sessions/${sid}/processes/${pid}`)).output.some(o=>o.content.includes('READY')),'actual output available');
 check('real sandboxed background process outlives its completed turn and exposes output');
 await invalidate(['session',sid,'processes']);

 // A failed first log fetch must remain distinguishable from genuinely empty output.
 await fault(`/processes/${pid}`,'GET','before');await click('.pudding-conversation button[aria-label="后台任务 1"]');await waitFor(()=>js(`(()=>{const button=[...document.querySelectorAll('[role="dialog"] button')].find(e=>e.textContent.includes('node background.cjs'));if(!button)return false;button.click();return true;})()`),'background row');
 await waitFor(()=>js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.getQueryState(['session',${q(sid)},'processes',${q(pid)}])?.status==='error')`),'logs fetch has failed',30000);
 await waitFor(()=>js(`document.querySelector('[role="dialog"]')?.innerText.includes('输出加载失败')`),'log failure visible');assert.match(await js(`document.querySelector('[role="dialog"]').innerText`),/输出加载失败/);assert.doesNotMatch(await js(`document.querySelector('[role="dialog"]').innerText`),/暂无输出/);
 await finding('B30-logs','output failure is explicit and never represented as no output',{actualOutput:(await api(`/sessions/${sid}/processes/${pid}`)).output.map(o=>o.content).join(''),panel:await js(`document.querySelector('[role="dialog"]').innerText`)});
 await restoreAndRetry();await waitFor(()=>js(`document.querySelector('[role="dialog"]').innerText.includes('READY')`),'logs recover after explicit cache refetch');
 await fault(`/processes/${pid}`,'GET','before');await invalidate(['session',sid,'processes',pid]);await waitFor(()=>js(`document.querySelector('[role="dialog"]')?.innerText.includes('输出加载失败')`),'cached output refresh error');assert.match(await js(`document.querySelector('[role="dialog"]').innerText`),/READY/);assert.equal(await js(`!!document.querySelector('[role="dialog"] button[aria-label="停止后台任务"]')`),true);await restoreAndRetry();check('log refresh failure preserves previous output and the stop control');
 // List first-load failure after leaving/reentering the completed conversation.
 await nav({session:sessionID});await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.removeQueries({queryKey:['session',${q(sid)},'processes'],exact:true}))`);
 await fault(`/sessions/${sid}/processes`,'GET','before');await nav({session:sid});
 await waitFor(()=>js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.getQueryState(['session',${q(sid)},'processes'])?.status==='error')`),'process list fetch failed',30000);
 assert.equal(await js(`!!document.querySelector('.pudding-conversation button[aria-label="后台任务"]')`),true);await click('.pudding-conversation button[aria-label="后台任务"]');await waitFor(()=>js(`document.querySelector('[role="dialog"]')?.innerText.includes('后台任务加载失败')`),'process-list failure visible');assert.equal((await api(`/sessions/${sid}/processes`)).processes[0].running,true);
 await finding('B30-list','process-list failure retains a reachable panel with retry',{running:true,listQueryStatus:'error'});
 await restoreAndRetry();await waitFor(()=>js(`document.querySelector('[role="dialog"]')?.innerText.includes('node background.cjs')`),'process-list retry restores live controls');
 await fault(`/sessions/${sid}/processes`,'GET','before');await invalidate(['session',sid,'processes']);await waitFor(()=>js(`document.querySelector('[role="dialog"]')?.innerText.includes('后台任务加载失败')`),'cached process-list refresh error');assert.equal(await js(`!!document.querySelector('[role="dialog"] button[aria-label="停止后台任务"]')`),true);await restoreAndRetry();check('list refresh failure retains known tasks and stop controls');
 await waitFor(()=>js(`import('/src/main.tsx').then(({router})=>{
   const state=router.options.context.queryClient.getQueryState(['session',${q(sid)},'processes']);
   return state?.status==='success' && state.fetchStatus==='idle';
 })`),'cached process list finishes refreshing');
 const stopLabel=await js(`import('/src/i18n/index.ts').then(({translate})=>translate('composer.backgroundProcessStop'))`);
 const stopSelector=`[role="dialog"] button[aria-label=${q(stopLabel)}]:enabled`;
 // Log polling can move the popover between hit testing and mouse delivery.
 // Activate the reachable stop button in the same renderer task.
 const stopFromPanel=()=>waitFor(()=>js(`(()=>{
   const button=document.querySelector(${q(stopSelector)});
   if(!button)return false;
   const {x,y,width,height}=button.getBoundingClientRect();
   if(!button.contains(document.elementFromPoint(x+width/2,y+height/2)))return false;
   button.click();
   return true;
 })()`),'stop action is reachable');
 await fault(`/processes/${pid}`,'DELETE','before');await stopFromPanel();
 await waitFor(()=>js(`[...document.querySelectorAll('[data-sonner-toast]')].some(e=>e.textContent.includes('停止后台任务失败'))`),'stop failure feedback');assert.equal((await api(`/sessions/${sid}/processes`)).processes[0].running,true);await restore();
 await stopFromPanel();await waitFor(async()=>!(await api(`/sessions/${sid}/processes`)).processes[0].running,'real process stopped');
 check('stop failure is reported and keeps the process; retry stops it and retains recent output');
 }finally{if(sid&&pid){try{await api(`/sessions/${sid}/processes/${pid}`,'DELETE');}catch{}}provider.closeAllConnections();await new Promise(r=>provider.close(r));}
};
