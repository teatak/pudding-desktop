const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async function ({ api, js, waitFor, click, input, check, screenshot, window }) {
  const requests = [], failures = [];
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = ''; for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta, finish_reason) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
      const latest = body.messages.findLastIndex(message => message.role === 'user');
      const resetting = JSON.stringify(body.messages[latest]?.content).includes('恢复默认');
      const results = body.messages.slice(latest + 1).filter(message => message.role === 'tool');
      requests.push(body);
      assert.ok(body.tools.some(tool => tool.function.name === 'builtin_assistant_rename'));
      if (!results.length) {
        send({ tool_calls: [{ index: 0, id: resetting ? 'reset-name' : 'rename', type: 'function', function: {
          name: 'builtin_assistant_rename', arguments: JSON.stringify({ name: resetting ? '' : '小白' }),
        } }] }, 'tool_calls');
      } else {
        const result = JSON.parse(results.at(-1).content);
        assert.equal(result.name, resetting ? '' : '小白');
        const system = body.messages.filter(message => ['system', 'developer'].includes(message.role)).map(message => message.content).join('\n');
        assert.ok(system.includes(resetting ? 'Your Chinese name is 小布' : '"name":"小白"'));
        send({ content: resetting ? '已恢复默认名字。' : '以后就叫我小白。' }, 'stop');
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'rename-fixture', displayName: 'Rename fixture', protocol: 'openai-compatible',
      baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture',
      models: [{ id: 'tools', capabilities: { tools: true }, contextWindow: 64000, limits: { maxOutputTokens: 2048 } }],
    });
    const profile = await api('/assistant/open', 'POST', { appearance: await js("import('/src/lib/assistantAppearance.ts').then(m=>m.DEFAULT_ASSISTANT_APPEARANCE)"), locale: 'zh-CN', provider: 'rename-fixture', model: 'tools' });
    const sid = profile.assistant.sessionID;
    await api('/assistant', 'PUT', { expectedRevision: profile.assistant.revision, name: '', userName: '杨',
      appearance: { ...profile.assistant.appearance, palette: 'violet', headwear: 'hat', eyewear: 'goggles' }, communicationPreference: '简短回答',
    });
    const before = await api('/assistant');
    await js(`import('/src/main.tsx').then(async ({router})=>{await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});await router.options.context.queryClient.invalidateQueries({queryKey:['assistant'],exact:true});})`);
    await click('[data-rail-assistant]');
    await waitFor(() => js(`!!document.querySelector('[data-assistant-page] textarea')`), 'assistant ready');
    await input('[data-assistant-page] textarea', '/');
    await waitFor(() => js(`document.querySelectorAll('[role=listbox] [role=option]').length===2`), 'assistant slash commands');
    const assistantCommands = await js(`Array.from(document.querySelectorAll('[role=listbox] [role=option]')).map(el=>el.textContent)`);
    assert.ok(assistantCommands.every(text => !/开始新对话|重命名对话/.test(text)));
    await screenshot('assistant-slash-commands');
    const originalSession = await api(`/sessions/${sid}`);
    await js(`(() => {
      window.__assistantCommandWrites = [];
      window.__assistantCommandFetch = window.fetch;
      window.fetch = (...args) => {
        const method = args[1]?.method || args[0]?.method || 'GET';
        if (method !== 'GET') window.__assistantCommandWrites.push({method, url:String(args[0])});
        return window.__assistantCommandFetch(...args);
      };
    })()`);
    for (const command of ['/rename', '/rename 不应保存', '/clear']) {
      await input('[data-assistant-page] textarea', command);
      await waitFor(() => js(`!document.querySelector('[data-assistant-page] button[type=submit]').disabled`), 'command can show feedback');
      await click('[data-assistant-page] button[type=submit]');
      await waitFor(() => js(`document.body.innerText.includes('助手对话不支持此命令')`), 'unsupported assistant command feedback');
      assert.equal(await js(`document.querySelector('[data-assistant-page] textarea').value`), command);
      assert.equal((await api(`/sessions/${sid}`)).title, originalSession.title);
      assert.deepEqual(await api('/assistant'), before);
    }
    assert.deepEqual(await js(`window.__assistantCommandWrites`), []);
    await js(`window.fetch=window.__assistantCommandFetch; delete window.__assistantCommandFetch; delete window.__assistantCommandWrites;`);
    assert.equal(requests.length, 0, 'blocked commands never reach the model');
    check('assistant hides new-chat/rename commands; typed commands keep the draft and explain the available rename path without writes or navigation');
    const send = async (text, expected) => {
      await input('[data-assistant-page] textarea', text);
      await waitFor(() => js(`!document.querySelector('[data-assistant-page] button[type=submit]').disabled`), 'send enabled');
      await click('[data-assistant-page] button[type=submit]');
      await waitFor(async () => { assert.deepEqual(failures, []); return (await api('/assistant')).assistant.name === expected; }, 'name saved by tool');
      await waitFor(async () => !(await api(`/sessions/${sid}`)).running, 'turn completed');
      await waitFor(() => js(`document.querySelector('[data-assistant-title]').textContent===${JSON.stringify(expected || '小布')}`), 'toolbar updated through SSE');
      assert.equal(await js(`document.querySelector('[data-rail-assistant]').textContent.trim()`), expected || '小布');
    };
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('light'))`);
    await send('以后叫你小白', '小白');
    await waitFor(() => js(`document.body.innerText.includes('修改助手名称')`), 'localized tool label');
    assert.equal(await js(`document.body.innerText.includes('获得 3 项信息')`), false);
    assert.equal(requests.length, 2);
    const after = await api('/assistant');
    assert.deepEqual(after.assistant.appearance, before.assistant.appearance);
    assert.deepEqual(after.memories, before.memories);
    assert.equal(after.assistant.userName, before.assistant.userName);
    assert.equal(after.assistant.sessionID, sid);
    await screenshot('assistant-renamed-light');
    check('a real daemon tool call saves the name, refreshes the next model step and updates sidebar and toolbar through SSE');
    await click('[data-assistant-profile-trigger]');
    await waitFor(() => js(`!!document.querySelector('[name=assistantName]')`), 'profile editor');
    assert.equal(await js(`document.querySelector('[name=assistantName]').value`), '小白');
    await js(`document.querySelector('[role=dialog] [data-slot=dialog-close]').scrollIntoView({block:'center'})`);
    await click('[role=dialog] [data-slot=dialog-close]');
    await waitFor(() => js(`!document.querySelector('[role=dialog]')`), 'editor closed');
    check('profile editing reads the renamed identity while preserving appearance, user name, preference and fixed conversation');
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))`);
    await send('恢复默认名字', '');
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('en'))`);
    await waitFor(() => js(`document.querySelector('[data-assistant-title]').textContent==='Puddy'`), 'English default');
    await screenshot('assistant-default-dark');
    window.webContents.reload();
    await waitFor(() => js(`document.querySelector('[data-rail-assistant]')?.textContent.trim()==='Puddy'`), 'default name survives renderer reload');
    assert.equal((await api('/assistant')).assistant.sessionID, sid);
    assert.deepEqual(failures, []);
    check('reset restores localized 小布 / Puddy and survives reload in the same conversation');
    const ordinary = await api('/sessions', 'POST', { title: 'Ordinary command check', provider: 'rename-fixture', model: 'tools' });
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(ordinary.id)}}}))`);
    await waitFor(() => js(`!!document.querySelector('[data-session-id="${ordinary.id}"] textarea')`), 'ordinary composer');
    await input(`[data-session-id="${ordinary.id}"] textarea`, '/');
    await waitFor(() => js(`document.querySelectorAll('[role=listbox] [role=option]').length===4`), 'ordinary slash commands preserved');
    const ordinaryCommands = await js(`document.querySelector('[role=listbox]').textContent`);
    assert.ok(ordinaryCommands.includes('Rename chat') && ordinaryCommands.includes('Start a new chat'));
    check('ordinary conversations retain all slash commands');
  } finally { provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve)); }
};
