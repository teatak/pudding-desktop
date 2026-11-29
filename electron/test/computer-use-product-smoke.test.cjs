const assert = require("node:assert/strict");
const test = require("node:test");

test('native smoke wraps raw Helpers but leaves an existing app untouched',()=>{
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
  const {prepareSmokeHelper}=require('../../scripts/computer-use-smoke-helper.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-cu-bundle-test-'));
  try{
    const raw=path.join(dir,'PuddingComputerUseHelper');fs.writeFileSync(raw,'fixture binary');
    const commands=[];
    const wrapped=prepareSmokeHelper(raw,dir,(cmd,args)=>commands.push({cmd,args}));
    assert(wrapped.startsWith(dir+path.sep));
    assert.equal(path.relative(path.dirname(commands[0].args[2]),wrapped),path.join('Pudding Computer Use.app','Contents/MacOS/PuddingComputerUseHelper'));
    assert.equal(commands[0].cmd,'bash');assert.equal(commands[0].args[1],raw);
    assert.equal(commands[1].cmd,'codesign');assert.equal(commands[1].args.at(-1),commands[0].args[2]);
    assert.equal(fs.readFileSync(raw,'utf8'),'fixture binary');
    fs.mkdirSync(path.dirname(wrapped),{recursive:true});fs.writeFileSync(wrapped,'bundled binary');
    const info=path.join(path.dirname(path.dirname(wrapped)),'Info.plist');fs.writeFileSync(info,'fixture info');
    assert.equal(prepareSmokeHelper(wrapped,dir,()=>assert.fail('must not modify existing bundle')),wrapped);
    assert.equal(fs.readFileSync(info,'utf8'),'fixture info');
    assert.equal(fs.readFileSync(wrapped,'utf8'),'bundled binary');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('live foreground checks allow concurrent user switches but never target/helper activation',()=>{
  const {assertForegroundPolicy}=require('../smoke/computer-use-live.cjs');
  const options={guardPID:10,targetPID:20,helperPIDs:[30],concurrent:true};
  const monitor={samples:100,foregroundPIDs:[10,40],activations:[40]};
  assert.doesNotThrow(()=>assertForegroundPolicy(monitor,options));
  assert.throws(()=>assertForegroundPolicy(monitor,{...options,concurrent:false}));
  for(const pid of [20,30]){
    assert.throws(()=>assertForegroundPolicy({...monitor,foregroundPIDs:[10,pid]},options));
    assert.throws(()=>assertForegroundPolicy({...monitor,activations:[pid]},options));
  }
  assert.throws(()=>assertForegroundPolicy({...monitor,samples:0},options));
});

test('Computer Use live acceptance caps requests across restarts without logging credentials', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
  const {startProxy} = require('../smoke/computer-use-live.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-cu-live-budget-'));
  let received = 0, proxy;
  const upstream = http.createServer((req,res) => {
    received++;
    assert.equal(req.url,'/v1/responses');
    assert.equal(req.headers.authorization,'Bearer fixture-key');
    req.resume();res.writeHead(200,{'Content-Type':'application/json'});res.end('{}');
  });
  const close = server => new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const report = {requests:[]}, base = `http://127.0.0.1:${upstream.address().port}/v1`;
  const send = (input=[]) => fetch(`http://127.0.0.1:${proxy.address().port}/v1/responses`,{
    method:'POST',headers:{Authorization:'Bearer fixture-key','Content-Type':'application/json'},
    body:JSON.stringify({model:'fixture',input,tools:[]})}).then(async response=>{await response.text();return response.status;});
  try {
    proxy = await startProxy(base,report,dir);
    assert.deepEqual(await Promise.all([send('fixture text'),send(),send(),send()]),[200,200,200,200]);
    await close(proxy);proxy = await startProxy(base,report,dir);
    const statuses = await Promise.all(Array.from({length:12},()=>send()));
    assert.equal(statuses.filter(s=>s===200).length,8);
    assert.equal(statuses.filter(s=>s===400).length,4);
    assert.equal(received,12);
    assert.equal(report.requests.length,12);
    assert(!JSON.stringify(report).includes('fixture-key'));
  } finally {
    if(proxy)await close(proxy);await close(upstream);fs.rmSync(dir,{recursive:true,force:true});
  }
});

const {
  closeLeakedApp,
  isRetainedLaunch,
  isRunningInventoryApp,
} = require("../../scripts/computer-use-product-smoke.cjs");

test("Computer Use product smoke ignores installed apps that are not running", () => {
  const appID = "com.apple.calculator";

  assert.equal(isRunningInventoryApp({ bundleID: appID, running: false }, appID), false);
  assert.equal(isRunningInventoryApp({ bundleID: appID, running: true, pid: 42 }, appID), true);
  assert.equal(isRunningInventoryApp({ bundleID: appID, pid: 42 }, appID), false);
  assert.equal(isRunningInventoryApp({ bundleID: "com.example.Other", running: true, pid: 42 }, appID), false);
});

test("Computer Use product smoke verifies that a pre-existing process was retained", () => {
  const appID = "com.example.App";
  assert.equal(isRetainedLaunch({ bundleID: appID, newlyLaunched: false, pid: 42 }, appID, 42), true);
  assert.equal(isRetainedLaunch({ bundleID: appID, newlyLaunched: true, pid: 42 }, appID, 42), false);
  assert.equal(isRetainedLaunch({ bundleID: appID, newlyLaunched: false, pid: 43 }, appID, 42), false);
});

test("Computer Use product smoke cleans only the running process it owns", async () => {
  const requests = [];
  const host = {
    async listApps() {
      return { apps: [{ bundleID: "com.example.App", running: true }] };
    },
    async useApp(params) {
      requests.push(["use", params]);
      return { bundleID: params.bundleID, newlyLaunched: false, pid: 42 };
    },
    async quitApp(params) {
      requests.push(["quit", params]);
    },
  };

  await closeLeakedApp(host, "com.example.App", 42);
  assert.deepEqual(requests, [
    ["use", { bundleID: "com.example.App" }],
    ["quit", { bundleID: "com.example.App", pid: 42 }],
  ]);
});

test("Computer Use product smoke leaves stopped and unrelated processes alone", async () => {
  let used = false;
  const stoppedHost = {
    async listApps() {
      return { apps: [{ bundleID: "com.example.App", running: false }] };
    },
    async useApp() {
      used = true;
    },
  };
  await closeLeakedApp(stoppedHost, "com.example.App", 42);
  assert.equal(used, false);

  let quit = false;
  const replacedHost = {
    async listApps() {
      return { apps: [{ bundleID: "com.example.App", running: true }] };
    },
    async useApp() {
      return { bundleID: "com.example.App", newlyLaunched: false, pid: 43 };
    },
    async quitApp() {
      quit = true;
    },
  };
  await closeLeakedApp(replacedHost, "com.example.App", 42);
  assert.equal(quit, false);
});
