// Source Electron + Vite + real daemon; only the model is a loopback fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { webContents } = require('electron');
const { commandResult } = require('./command-tool-result.cjs');

module.exports = async ({api, js, waitFor, click, input, check, screenshot, projectID, projectRoot}) => {
  const failures = [], executions = [];
  let calls = 0;
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      const send = (delta, finish = null) => response.write(`data: ${JSON.stringify({choices: [{index: 0, delta, finish_reason: finish}]})}\n\n`);
      response.writeHead(200, {'Content-Type': 'text/event-stream'});
      const user = body.messages.findLastIndex(m => m.role === 'user');
      const text = JSON.stringify(body.messages[user]);
      const results = body.messages.slice(user + 1).filter(m => m.role === 'tool');
      if (!body.tools?.some(t => t.function.name === 'builtin_command_run')) {
        send({content: 'Windows acceptance'}, 'stop');
      } else if (results.length) {
        executions.push(commandResult(results.at(-1).content));
        send({content: 'WINDOWS_COMMAND_COMPLETE'}, 'stop');
      } else if (text.includes('COMMAND') || text.includes('CANCEL')) {
        assert.ok(++calls <= 4, 'bounded fixture calls');
        const command = text.includes('CANCEL')
          ? "$PID | Set-Content -LiteralPath 'cancel.pid'; Start-Sleep -Seconds 60"
          : "Write-Output 'WINDOWS_COMMAND_OK'";
        send({tool_calls: [{index: 0, id: `windows-${calls}`, type: 'function', function: {
          name: 'builtin_command_run', arguments: JSON.stringify({scope: 'project', command, execution: 'host', host_access_reason: 'Windows acceptance in disposable project'}),
        }}]}, 'tool_calls');
      } else send({content: text.includes('SECOND') ? 'WINDOWS_SECOND_REPLY' : 'WINDOWS_CHAT_REPLY'}, 'stop');
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', {id: 'windows-smoke', displayName: 'Windows smoke', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{id: 'windows', contextWindow: 64000, capabilities: {tools: true}, limits: {maxOutputTokens: 2048}}]});
    const makeSession = async title => {
      const session = await api('/sessions', 'POST', {title, provider: 'windows-smoke', model: 'windows', projectID});
      await api(`/sessions/${session.id}`, 'PATCH', {activeMode: 'code', modeLease: 'session'});
      return session.id;
    };
    const first = await makeSession('Windows 主会话'), second = await makeSession('Windows 隔离会话');
    const navigate = async id => {
      await js(`(async () => {
        const {router} = await import('/src/main.tsx');
        await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});
        await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});
        await router.navigate({to:'/',search:{session:${JSON.stringify(id)}}});
      })()`);
      await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${id}"] textarea'))`), 'session composer');
    };
    const sendUI = async (id, text) => {
      const previous = new Set((await api(`/sessions/${id}/turns`)).turns.map(t => t.id));
      await input('textarea', text);
      await waitFor(() => js("document.querySelector('button[aria-label=\"发送\"]')?.disabled === false"), 'composer send enabled');
      await click('button[aria-label="发送"]');
      let turn;
      await waitFor(async () => {
        const turns = (await api(`/sessions/${id}/turns`)).turns;
        turn = turns.find(t => !previous.has(t.id));
        return Boolean(turn);
      }, 'composer submits one turn');
      return turn.id;
    };
    const ended = (id, turn, status = 'completed') => waitFor(async () => {
      assert.deepEqual(failures, []);
      return (await api(`/sessions/${id}/turns/${turn}`)).status === status;
    }, `turn ${status}`, 30_000);
    await api('/desktop/about');
    const voice = await api('/settings/audio/runtime');
    const live = await api('/settings/audio/runtime?profile=live');
    assert.equal(voice.state, 'idle');
    assert.deepEqual(voice.missing.map(file => file.label).sort(), ['asr_model', 'asr_tokens', 'vad_model']);
    assert.equal(live.state, 'idle');
    assert.deepEqual(live.missing.map(file => file.label), ['vad_model']);
    check('Fresh Windows profile requires only Silero for Live and adds SenseVoice for conversation input');
    await navigate(first);
    await ended(first, await sendUI(first, 'CHAT 中文输入验收'));
    await waitFor(() => js("document.body.innerText.includes('WINDOWS_CHAT_REPLY')"), 'stream/canonical chat rendered');
    await input('textarea', '仅属于主会话的草稿');
    await navigate(second);
    assert.equal(await js("document.querySelector('textarea').value"), '');
    await ended(second, await sendUI(second, 'SECOND'));
    await navigate(first);
    assert.equal(await js("document.querySelector('textarea').value"), '仅属于主会话的草稿');
    assert.ok(!await js("document.querySelector('.pudding-conversation').innerText.includes('WINDOWS_SECOND_REPLY')"));
    await input('textarea', '');
    check('Chinese composer send, canonical reply, two sessions and isolated drafts');

    const approve = async () => {
      await waitFor(() => js("Boolean(document.querySelector('[data-approval-panel] [role=option]'))"), 'host approval visible');
      const pending = (await api(`/sessions/${first}/approvals`)).approvals;
      assert.equal(pending.length, 1);
      assert.equal(pending[0].payload.execution, 'host');
      assert.ok(!pending[0].payload.sessionGrant, 'no reusable Windows host grant');
      assert.equal(await js("document.querySelectorAll('[data-approval-panel] [role=option]').length"), 2, 'only allow once and deny');
      await screenshot('windows-host-approval');
      await click('[data-approval-panel] [role=option]:first-child');
    };
    for (let i = 0; i < 2; i++) {
      const turn = await sendUI(first, 'COMMAND');
      await approve();
      await ended(first, turn);
      assert.equal(executions.length, i + 1);
      assert.ok(executions[i].ok && executions[i].execution === 'host', JSON.stringify(executions[i]));
      assert.match(executions[i].stdout, /WINDOWS_COMMAND_OK/);
    }
    assert.equal((await api(`/sessions/${first}/command-approvals`)).grantCount, 0);
    check('same PowerShell host command asks twice; real output; no session grant');
    const cancelled = await sendUI(first, 'CANCEL');
    try {
      await approve();
      const pidFile = path.join(projectRoot, 'cancel.pid');
      let commandPID;
      await waitFor(() => {
        if (!fs.existsSync(pidFile)) return false;
        commandPID = Number(fs.readFileSync(pidFile, 'utf8').trim());
        return Number.isInteger(commandPID) && commandPID > 0;
      }, 'PowerShell writes its PID before cancellation', 30_000);
      await click('button[aria-label="停止"]');
      await ended(first, cancelled, 'cancelled');
      await waitFor(() => {
        try { process.kill(commandPID, 0); return false; }
        catch (error) { if (error.code === 'ESRCH') return true; throw error; }
      }, 'cancelled PowerShell exits');
    } catch (error) {
      // Session deletion waits for any failed test command to stop before
      // Electron quits and the outer runner removes the disposable home.
      await api(`/sessions/${first}`, 'DELETE');
      throw error;
    }
    check('Stop UI cancels the running turn and its real PowerShell process');

    const local = path.join(projectRoot, '中文 preview.html');
    fs.writeFileSync(local, '<!doctype html><meta charset="utf-8"><h1>WINDOWS_LOCAL_BROWSER_OK</h1>');
    const tab = await api(`/sessions/${first}/browser/tabs`, 'POST', {});
    const url = pathToFileURL(local).href;
    await api(`/sessions/${first}/browser/tabs/${tab.id}/open`, 'POST', {url});
    await js(`(async () => {
      const {router} = await import('/src/main.tsx');
      const {queryKeys} = await import('/src/api/queryKeys.ts');
      await router.options.context.queryClient.invalidateQueries({queryKey:queryKeys.browserTabs(${JSON.stringify(first)})});
      const workspace = await import('/src/state/workspaceStore.ts');
      workspace.openWorkspaceTab(${JSON.stringify(first)}, workspace.browserWorkspaceTabKey(${JSON.stringify(tab.id)}));
    })()`);
    await waitFor(async () => {
      const guest = webContents.getAllWebContents().find(w => w.getType() === 'webview' && w.getURL() === url);
      return guest && await guest.executeJavaScript("document.querySelector('h1')?.textContent") === 'WINDOWS_LOCAL_BROWSER_OK';
    }, 'Windows file URL rendered in real webview');
    await waitFor(() => js(`Boolean(document.querySelector('[data-workspace-tab-key="browser:${tab.id}"][data-selected="true"]')) &&
      Boolean(document.querySelector('.pudding-browser-runtime-host[aria-hidden="false"] webview')) &&
      !Array.from(document.querySelectorAll('.pudding-workspace-stage')).some(el => ['opening','closing'].includes(el.dataset.transition))`), 'browser workspace visible and animation settled');
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assert.equal((await api(`/sessions/${second}/browser/tabs`)).tabs.length, 0);
    await screenshot('windows-local-browser');
    check('daemon/browser bridge loads a Chinese Windows file URL; tabs are session-scoped');
    assert.deepEqual(failures, []);
  } finally {
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
};
