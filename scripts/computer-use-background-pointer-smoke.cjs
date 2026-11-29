#!/usr/bin/env node
// Real product Helper + existing Electron bridge; isolated AppKit/Electron receivers only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {Fixture, createProbe, pause, run, assess} = require('./computer-use-background-probe.cjs');
const {ComputerUseHost} = require('../electron/computer-use-host.cjs');
const {ComputerUseBridgeServer} = require('../electron/computer-use-bridge-server.cjs');
const {ComputerUsePermissionCoordinator} = require('../electron/computer-use-permissions.cjs');

async function main() {
  const binaryPath = process.argv[2], receiver = process.argv[3] || 'appkit';
  assert.ok(process.platform === 'darwin' && path.isAbsolute(binaryPath || '') && fs.statSync(binaryPath).isFile());
  assert.ok(['appkit', 'electron'].includes(receiver));
  const probe = createProbe(), fixtures = [], results = [];
  const host = new ComputerUseHost({binaryPath});
  let bridge;
  try {
    const permissions = {refresh:async () => ({supported:true, ...await host.permissions()})};
    const status = await permissions.refresh();
    assert.ok(status.accessibility && status.screenRecording, 'Existing permissions required; no prompt/reset issued');
    const coordinator = new ComputerUsePermissionCoordinator({permissions,
      onGuideChange:guide => { if (guide) coordinator.deny(guide.requestID); }});
    bridge = new ComputerUseBridgeServer(host, {permissionCoordinator:coordinator});
    const identity = await bridge.start();
    const root = path.resolve(__dirname, '..');
    const target = receiver === 'appkit' ? new Fixture(probe.bundle('target'), 'target')
      : new Fixture(path.join(root,'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), 'electron',
        [path.join(root,'electron/smoke/background-input-fixture.cjs'), probe.dir, 'default']);
    fixtures.push(target); await target.ready();
    const guardExecutable = probe.bundle('guard');
    const guard = new Fixture(guardExecutable, 'guard');
    fixtures.push(guard); await guard.ready();
    const appID = receiver === 'appkit' ? 'com.teatak.pudding.background-probe.target' : 'com.github.Electron';
    await host.useApp({bundleID:appID, pid:target.child.pid, foreground:false});
    if (process.argv.includes('--switch-foreground')) {
      assert.equal(receiver, 'appkit', 'foreground transition regression uses the native event recorder');
      const secondGuard = new Fixture(guardExecutable, 'guard');
      fixtures.push(secondGuard); await secondGuard.ready();
      for (const takeover of [false, true]) {
        await target.request('position', {covered:true});
        await guard.request('position', {covered:true});
        await pause(250);
        const state = await target.request('state'), point = state.points.drag, frame = state.frame;
        assert.equal(state.foregroundPID, guard.child.pid);
        const start = target.events.length, firstGuardStart = guard.events.length, secondGuardStart = secondGuard.events.length;
        await guard.request('monitor', {targetPID:target.child.pid});
        const params = {bundleID:appID,windowID:state.windowID,action:'drag',
          x:(point.x-frame.x)/frame.width,y:(point.y-frame.y)/frame.height,
          toX:(point.x-frame.x+70)/frame.width,toY:(point.y-frame.y)/frame.height};
        const pending = host.pointer(params).then(body=>({body}),error=>({error:{code:error.code,outcome:error.outcome,message:error.message}}));
        const deadline = Date.now()+3000;
        while (!target.events.slice(start).some(e=>e.kind==='event'&&e.type===1)) {
          assert(Date.now()<deadline,'no mouse-down before foreground switch'); await pause(2);
        }
        const switched = await (takeover ? target : secondGuard).request('position', {covered:true});
        const result = await pending;
        await pause(150);
        const final = await target.request('state'), monitor = await guard.request('stop-monitor');
        const received = target.events.slice(start);
        assert.equal(final.foregroundPID,takeover?target.child.pid:secondGuard.child.pid);
        assert.equal(final.holdingPointer,false,'pointer release was not recovered');
        assert.equal(received.filter(e=>e.kind==='event'&&e.type===2).length,1,'expected exactly one mouse-up');
        assert.equal(monitor.maxCursorDistance,0,'global cursor moved');
        for (const events of [guard.events.slice(firstGuardStart),secondGuard.events.slice(secondGuardStart)]) {
          assert(!events.some(e=>e.kind==='event'||e.kind==='effect'),'foreground guard received target input');
        }
        if(takeover){
          assert.equal(result.error?.outcome,'unknown');
          assert.match(result.error?.message,/Target foreground state changed/);
          assert(received.filter(e=>e.kind==='event'&&e.type===6).length<8,'input continued after takeover');
          assert(final.active,'recovery deactivated the user-selected target');
        } else {
          assert.equal(result.body?.completed,true);
          assert.equal(received.filter(e=>e.kind==='event'&&e.type===6).length,8);
          assert.equal(received.filter(e=>e.kind==='effect'&&e.effect==='drag').length,1);
          assert(monitor.foregroundPIDs.includes(guard.child.pid)&&monitor.foregroundPIDs.includes(secondGuard.child.pid),'foreground did not actually switch');
        }
        results.push({takeover,result,switched,final,monitor,received,pass:true});
        fs.writeFileSync(path.join(probe.dir,'foreground-transitions.json'),JSON.stringify(results,null,2));
        console.log(JSON.stringify({takeover,result,pass:true}));
      }
    }
    for (const action of process.argv.includes('--switch-foreground') ? [] : ['click', 'double', 'right', 'drag', 'scroll']) {
      await target.request('position', {covered:true});
      await guard.request('position', {covered:true});
      await pause(250);
      const state = await target.request('state');
      if (receiver === 'electron') Object.assign(state, JSON.parse(run(probe.binary,['window'],{input:JSON.stringify(state)})));
      assert.equal((await guard.request('state')).foregroundPID, guard.child.pid, 'Guard must already be foreground');
      const point = state.points[action], frame = state.frame;
      const params = {action:action === 'double' || action === 'right' ? 'click' : action,
        x:(point.x-frame.x)/frame.width, y:(point.y-frame.y)/frame.height};
      if (action === 'double') params.clickCount = 2;
      if (action === 'right') params.button = 'right';
      if (action === 'drag') Object.assign(params, {toX:params.x+70/frame.width, toY:params.y});
      if (action === 'scroll') params.deltaY = 120;
      const start = target.events.length, guardStart = guard.events.length;
      await guard.request('monitor', {targetPID:target.child.pid});
      const response = await fetch(`${identity.url}/computer/pointer`, {method:'POST',
        headers:{Authorization:`Bearer ${identity.token}`, 'Content-Type':'application/json'},
        body:JSON.stringify({sessionID:'pointer-smoke',appID,windowID:state.windowID,...params})});
      const body = await response.json();
      assert.equal(body.delivery, 'background', 'Omitted delivery must resolve to background');
      await pause(250);
      const monitor = await guard.request('stop-monitor');
      const received = target.events.slice(start), guardReceived = guard.events.slice(guardStart);
      const assessment = assess(action,received,monitor,guardReceived,response.ok,guard.child.pid);
      // AppKit may create extra target-owned tooltip windows below the guard.
      // Check actual occlusion ordering, not the number of windows in the app.
      const orderStable = monitor.windowOrders.length > 0 && monitor.windowOrders.every(order => {
        const pids = order.split(',');
        return pids[0] === String(guard.child.pid) && pids.length > 1 && pids.slice(1).every(pid => pid === String(target.child.pid));
      });
      const result = {receiver,action,params,body,...assessment,orderStable,pass:assessment.pass&&orderStable,
        monitor,received,guardReceived};
      results.push(result);
      fs.writeFileSync(path.join(probe.dir,'production-pointer.json'),JSON.stringify({receiver,results},null,2));
      console.log(JSON.stringify({action,body,...assessment,orderStable,pass:result.pass}));
      assert.ok(result.pass, 'Gesture failed; stopping without retry or foreground fallback');
    }
  } finally {
    if (bridge) await bridge.stop();
    await host.stop();
    for (const fixture of fixtures.reverse()) await fixture.close();
  }
  console.log(JSON.stringify({pass:results.length===(process.argv.includes('--switch-foreground')?2:5)&&results.every(r=>r.pass),evidence:probe.dir}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
