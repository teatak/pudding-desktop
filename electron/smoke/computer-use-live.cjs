// Explicit opt-in paid-model acceptance through the real Desktop/daemon/Helper.
// User approval is required for the chosen credential, endpoint and request cap.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const {spawn, execFileSync} = require('node:child_process');
const {ComputerUseHost} = require('../computer-use-host.cjs');
const {Fixture, createProbe, pause} = require('../../scripts/computer-use-background-probe.cjs');
const yaml = require('../../web/node_modules/yaml');
const root = path.resolve(__dirname, '../..');
const scope = {active:false,calls:[],metadataCalls:[],target:null};
let groundTruth;

function assertForegroundPolicy(monitor,{guardPID,targetPID,helperPIDs=[],concurrent=false}) {
  assert(monitor.samples>0&&monitor.foregroundPIDs.length>0,'foreground monitor did not sample');
  const pids=[...monitor.foregroundPIDs,...monitor.activations];
  if(concurrent){
    assert(pids.every(pid=>pid!==targetPID&&!helperPIDs.includes(pid)),'target or helper took real foreground');
  }else{
    assert(pids.every(pid=>pid===guardPID),'model changed real foreground');
  }
}

function fixtureSnapshot(child) {
  return new Promise((resolve,reject)=>{
    const id=`snapshot-${Date.now()}`;
    const cleanup=()=>{clearTimeout(timer);child.off('message',receive);};
    const receive=message=>{if(message?.id!==id)return;cleanup();message.error?reject(new Error(message.error)):resolve(message.state);};
    const timer=setTimeout(()=>{cleanup();reject(new Error('fixture snapshot timed out'));},3000);
    child.on('message',receive);child.send({type:'snapshot',id},error=>{if(error){cleanup();reject(error);}});
  });
}

function install(home) {
  const {prepareSmokeHelper}=require('../../scripts/computer-use-smoke-helper.cjs');
  process.env.PUDDING_COMPUTER_USE_HELPER_BIN=prepareSmokeHelper(process.env.PUDDING_COMPUTER_USE_HELPER_BIN,home);
  const original = ComputerUseHost.prototype.request;
  ComputerUseHost.prototype.request = async function(command, params = {}, options) {
    if (this === groundTruth || !scope.active || command === 'permissions') return original.call(this,command,params,options);
    // Renderer app labels resolve identity independently of model tools. Keep
    // that evidence separate so a missing fixture registration is not a model failure.
    const call = {command,params,startedAt:Date.now()};
    (command === 'app_identity' ? scope.metadataCalls : scope.calls).push(call);
    try {
      assert(scope.calls.length <= 32, 'bounded native calls');
      assert(['list_apps','app_identity','use_app','observe','observe_capture','act','pointer','keyboard'].includes(command),'unexpected native operation');
      if(command !== 'list_apps') assert.equal(params.bundleID,scope.target.appID,'outside fixture app');
      if(command === 'use_app') {
        assert.equal(params.pid,scope.target.pid,'explicit fixture PID required');
        assert(!params.foreground,'model attempted foreground activation');
      }
      if(['observe','observe_capture','act','pointer','keyboard'].includes(command)) assert.equal(params.windowID,scope.target.windowID,'outside fixture window');
      assert(command !== 'keyboard','model attempted foreground keyboard input');
      if(command === 'pointer') assert(params.delivery !== 'foreground','model attempted foreground pointer');
      let result = await original.call(this,command,params,options);
      // The model is deliberately scoped to this child, not the user's app inventory.
      if(command === 'list_apps') result = {...result,apps:result.apps.filter(a=>a.bundleID===scope.target.appID).map(a=>({...a,instances:a.instances.filter(i=>i.pid===scope.target.pid)}))};
      call.helperPID = this.child?.pid;
      call.completedAt = Date.now();
      return result;
    } catch(error) { call.error = {code:error.code,message:error.message}; throw error; }
  };
}

async function selectedProfile() {
  const sourceHome = process.env.PUDDING_CU_LIVE_SOURCE_HOME;
  const profileID = process.env.PUDDING_CU_LIVE_PROFILE;
  const modelID = process.env.PUDDING_CU_LIVE_MODEL;
  assert(sourceHome && profileID && modelID,'explicit source home, profile and model required');
  const profile = yaml.parse(fs.readFileSync(path.join(sourceHome,'config/profiles.yaml'),'utf8')).profiles[profileID];
  assert(profile,'selected provider missing');
  assert.equal(new URL(profile.base_url).origin,process.env.PUDDING_CU_LIVE_APPROVED_ORIGIN,'endpoint must match explicit approval');
  const model = profile.models.find(m=>m.id===modelID);
  assert(model?.capabilities?.tools,'selected model must support tools');
  assert.match(profile.credential_ref,/^[a-f0-9]{64}$/,'encrypted credential reference required');
  const encrypted = fs.readFileSync(path.join(sourceHome,'credentials/providers',profile.credential_ref));
  // The source Desktop owns its OS-backed cipher and home binding. Use its
  // existing private bridge, never copy OS keys or decrypt with another profile.
  const bridge=JSON.parse(fs.readFileSync(path.join(sourceHome,'run/plugin-credentials.json'),'utf8'));
  const bridgeURL=new URL(bridge.url);
  assert(bridgeURL.protocol==='http:'&&bridgeURL.hostname==='127.0.0.1'&&bridgeURL.port&&bridgeURL.pathname==='/'&&!bridgeURL.username&&!bridgeURL.password&&!bridgeURL.search&&!bridgeURL.hash);
  assert.match(bridge.token,/^[a-f0-9]{64}$/);
  const opened=await fetch(`${bridgeURL.origin}/open`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{Authorization:`Bearer ${bridge.token}`,'Content-Type':'application/json'},body:JSON.stringify({data:encrypted.toString('base64')})});
  assert(opened.ok,'source Desktop credential interface unavailable');
  const record = JSON.parse(Buffer.from((await opened.json()).data,'base64').toString('utf8'));
  assert.equal(record.owner,`providers/${profileID}`);
  assert(record.data.apiKey,'provider credential is empty');
  return {profile,model,apiKey:record.data.apiKey};
}

async function startProxy(baseURL, report, reportDir) {
  const upstream = new URL(baseURL); assert(!upstream.username&&!upstream.password);
  const reserveRequest=()=>{
    for(let index=1;index<=12;index++){
      try {fs.writeFileSync(path.join(reportDir,`paid-request-${index}`),String(Date.now()),{flag:'wx',mode:0o600});return index;}
      catch(error){if(error.code!=='EEXIST')throw error;}
    }
    throw new Error('paid request allowance exhausted');
  };
  const server = http.createServer(async(req,res)=>{
    try {
      const chunks=[]; let size=0;
      for await(const chunk of req){size+=chunk.length; assert(size<2*1024*1024);chunks.push(chunk);}
      const raw=Buffer.concat(chunks), body=raw.length?JSON.parse(raw):{};
      const route=(req.url||'').replace(/^\/v1/,'');
      assert(['/responses','/chat/completions'].includes(route),'unexpected provider route');
      // Persist before dispatch, including failed requests and harness restarts.
      report.paidRequests=reserveRequest();
      const tools=body.tools||[];
      const action=tools.find(t=>(t.name||t.function?.name)==='builtin_computer_act');
      const context=JSON.stringify({instructions:body.instructions,input:body.input,messages:body.messages});
      report.requests.push({at:Date.now(),model:body.model,tools:tools.map(t=>t.name||t.function?.name),
        insertTextExposed:JSON.stringify(action?.parameters||action?.function?.parameters||{}).includes('insert_text'),
        plainTextGuidanceInContext:context.includes('AXTextField'),
        toolInputs:(Array.isArray(body.input)?body.input:[]).filter(i=>i.type==='function_call').map(i=>({name:i.name,arguments:i.arguments}))});
      const url=new URL(upstream); url.pathname=upstream.pathname.replace(/\/$/,'')+route;
      const forwarded=(url.protocol==='https:'?https:http).request(url,{method:req.method,headers:{...req.headers,host:url.host}},response=>{
        res.writeHead(response.statusCode,response.headers);response.pipe(res);
      });
      forwarded.on('error',()=>{report.providerTransportError=true;res.destroy();});
      req.on('aborted',()=>forwarded.destroy());
      res.on('close',()=>{if(!res.writableEnded)forwarded.destroy();});
      forwarded.end(raw);
    } catch(error){report.proxyError=error.message;res.writeHead(400);res.end('live acceptance proxy rejected request');}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return server;
}

async function run({api,js,waitFor,check,screenshot,home,reportDir}) {
  const report={requests:[],rounds:[],nativeCalls:scope.calls,metadataCalls:scope.metadataCalls,pass:false};
  const evidence=path.join(reportDir,'computer-use-live.json');
  if(fs.existsSync(evidence))fs.copyFileSync(evidence,path.join(reportDir,`computer-use-live-${Date.now()}.json`));
  const write=stage=>{report.stage=stage;fs.writeFileSync(evidence,JSON.stringify(report,null,2));};
  let child,guard,proxy,session;
  groundTruth=new ComputerUseHost({binaryPath:process.env.PUDDING_COMPUTER_USE_HELPER_BIN});
  try {
    const {profile,model,apiKey}=await selectedProfile();
    report.model=model.id;
    proxy=await startProxy(profile.base_url,report,reportDir);
    await api('/providers','POST',{id:'computer-live',displayName:'Computer Use live acceptance',protocol:profile.protocol,
      baseURL:`http://127.0.0.1:${proxy.address().port}/v1`,apiKey,
      models:[{id:model.id,contextWindow:model.context_window,capabilities:model.capabilities,providerOptions:model.provider_options,
        limits:{maxOutputTokens:4096,maxToolLoops:12}}]});
    const permissions=await groundTruth.permissions();assert(permissions.accessibility&&permissions.screenRecording,'existing native permissions required');
    const appPath=path.join(root,'web/node_modules/electron/dist/Electron.app');
    const appID=execFileSync('/usr/libexec/PlistBuddy',['-c','Print :CFBundleIdentifier',path.join(appPath,'Contents/Info.plist')],{encoding:'utf8'}).trim();
    const dir=fs.mkdtempSync(path.join(home,'cu-fixture-'));
    child=spawn(path.join(appPath,'Contents/MacOS/Electron'),[path.join(__dirname,'computer-use-fixture.cjs'),dir,'live','--live-text'],{stdio:['ignore','ignore','ignore','ipc'],env:{...process.env,ELECTRON_RUN_AS_NODE:''}});
    await waitFor(()=>{assert(child.exitCode===null,'fixture exited');return fs.existsSync(path.join(dir,'live.json'));},'native input fixture');
    const target=await groundTruth.useApp({bundleID:appID,appPath,pid:child.pid});
    assert.equal(target.windows.length,1);
    scope.target={appID,appPath,pid:child.pid,windowID:target.windows[0].windowID};
    const params={bundleID:appID,windowID:scope.target.windowID,maxElements:200};
    const initial=await groundTruth.observe(params);
    const editor=initial.elements.find(e=>e.role==='AXTextField'&&e.value==='前缀[]后缀');
    assert(editor?.actions.includes('insert_text'));
    await groundTruth.act({...params,elementID:editor.elementID,action:'select_text',value:'[]'});
    const initialState=await fixtureSnapshot(child);
    assert.equal(initialState.value,'前缀[]后缀');
    assert.equal(initialState.value.slice(initialState.selectionStart,initialState.selectionEnd),'[]');
    // Only the product Helper captures during the turn. The fixture's own DOM
    // is the independent effect oracle; model final-observation is also required.
    await groundTruth.stop();
    const probe=createProbe();report.probeDirectory=probe.dir;
    guard=new Fixture(probe.bundle('guard'),'guard');await guard.ready();
    await guard.request('place',{frame:target.windows[0].frame});await pause(300);
    assert.equal((await guard.request('state')).foregroundPID,guard.child.pid,'guard is not foreground');
    session=await api('/sessions','POST',{title:'Computer Use 真实模型后台验收',provider:'computer-live',model:model.id});
    await api(`/sessions/${session.id}`,'PATCH',{activeMode:'work',modeLease:'session'});
    report.sessionID=session.id;
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.navigate({to:'/',search:{session:${JSON.stringify(session.id)}}});})()`);

    async function round(text,expected,label) {
      const start=scope.calls.length;
      const monitorStart=await guard.request('monitor',{targetPID:child.pid});
      const clockOffset=Date.now()-monitorStart.monotonicTime*1000;
      scope.active=true;
      const turn=await api(`/sessions/${session.id}/submit`,'POST',{clientMessageID:`cu-live-${label}`,text});
      write(`running-${label}`);
      await waitFor(async()=>{
        const {approvals}=await api(`/sessions/${session.id}/approvals`);
        for(const approval of approvals){
          const payload=typeof approval.payload==='string'?JSON.parse(approval.payload):approval.payload;
          assert.equal(payload?.appID,appID,'unexpected model approval');
          await api(`/sessions/${session.id}/approvals/${approval.id}/approve`,'POST',{scope:'session'});
        }
        const state=await api(`/sessions/${session.id}/turns/${turn.turnID}`);
        assert(!['failed','cancelled','canceled'].includes(state.status),`turn ended as ${state.status}`);
        return state.status==='completed';
      },'real model background turn',240000);
      scope.active=false;
      const monitor=await guard.request('stop-monitor');
      const calls=scope.calls.slice(start);
      const messages=await api(`/sessions/${session.id}/messages?limit=100`);
      fs.writeFileSync(path.join(reportDir,`computer-use-${label}-messages.json`),JSON.stringify(messages,null,2));
      const typing=guard.events.filter(e=>e.kind==='event'&&e.type===10&&e.monotonicTime>=monitorStart.monotonicTime)
        .map(e=>({at:e.monotonicTime*1000+clockOffset,characters:e.characters}));
      const result={label,turnID:turn.turnID,expected,monitor,calls,typing};
      report.rounds.push(result);write(`verifying-${label}`);
      const actual=await fixtureSnapshot(child),value=actual.value;
      result.actual=actual;result.value=value;write(`checked-${label}`);
      assert.equal(value,expected,'model did not achieve the requested text');
      assert.equal(actual.selectionStart,'前缀你好🙂!'.length,'caret is not at insertion end');
      assert.equal(actual.selectionEnd,actual.selectionStart,'selection was not collapsed');
      assert(!actual.events.some(e=>e.type==='keydown'||e.type.startsWith('composition')),'target received foreground keyboard/IME events');
      assert(!calls.some(c=>c.error),'model made an invalid/failed native call');
      assert(calls.some(c=>c.command==='act'&&c.params.action==='insert_text'),'new background text action was not used');
      assert(!calls.some(c=>c.command==='act'&&c.params.action==='set_value'),'model replaced the whole value');
      assertForegroundPolicy(monitor,{guardPID:guard.child.pid,targetPID:child.pid,
        helperPIDs:calls.map(c=>c.helperPID).filter(Boolean),concurrent:process.env.PUDDING_CU_LIVE_HUMAN==='1'});
      assert(monitor.windowOrders.length>0&&monitor.windowOrders.every(order=>order.split(',')[0]===String(guard.child.pid)),'model raised the covered target window');
      const lastAct=calls.findLastIndex(c=>c.command==='act');
      assert(calls.slice(lastAct+1).some(c=>['observe','observe_capture'].includes(c.command)),'model did not verify its final effect');
      result.pass=true;write(`verified-${label}`);
      check(`live model ${label}: real background effect and final observation`);
    }
    let before;
    if(process.env.PUDDING_CU_LIVE_HUMAN==='1'){
      await guard.request('human-prepare');
      await guard.request('human-status',{text:'准备好后点击下方「开始 30 秒测试」，然后在输入框中持续输入 pudding 123，约 30 秒。请勿切换应用或输入隐私内容。'});
      write('awaiting-human');console.info('[computer-live] READY for human typing; click Start in the isolated guard window');
      await waitFor(()=>guard.events.some(e=>e.kind==='human-start'),'human readiness',300000);
      before=await guard.request('state');
    }
    await round(`仅使用 Computer Use 操作隔离测试窗口。appID=${appID}，appPath=${appPath}，pid=${child.pid}，windowID=${scope.target.windowID}。不要操作其他进程或窗口。输入框当前选中的是 []，请把当前选区替换成「你好🙂」，随后在插入末尾继续插入「!」，保留原有前后文字，不要整段重填。保持后台，不激活或置顶应用，不动剪贴板。已知可连续完成的步骤请合并执行，完成后读取结果确认。失败就停止，不重试、不改用前台。`,'前缀你好🙂!后缀','automatic');
    assert(report.requests.some(r=>r.insertTextExposed),'model never received insert_text schema');
    if(before){
      const after=await guard.request('state');
      report.human={before:before.inputText,after:after.inputText};
      assert(after.inputText.length>before.inputText.length,'no concurrent human typing was recorded');
      const result=report.rounds.at(-1),actions=result.calls.filter(c=>c.command==='act');
      report.human.overlappingKeys=result.typing.filter(e=>e.at>=actions[0].startedAt&&e.at<=actions.at(-1).completedAt).length;
      assert(report.human.overlappingKeys>0,'human typing did not overlap native insertion');
    }
    report.pass=true;write('complete');await screenshot('computer-use-live');
  } catch(error){report.error=error.message;write('failed');throw error;}
  finally{
    scope.active=false;
    if(session)await api(`/sessions/${session.id}/cancel`,'POST').catch(()=>{});
    if(guard)await guard.close();
    if(child&&child.exitCode===null)child.kill('SIGTERM');
    await groundTruth.stop();
    if(proxy){proxy.closeAllConnections();await new Promise(resolve=>proxy.close(resolve));}
  }
}
module.exports={install,run,startProxy,assertForegroundPolicy};
