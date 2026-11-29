const assert = require('node:assert/strict');
const http = require('node:http');

// Real daemon and renderer; deterministic local provider, no live credentials.
module.exports = async function ({ api, js, waitFor, click, input, check, screenshot, window }) {
  const requests = [], failures = [];
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = ''; for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      requests.push(body);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta, finish_reason) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
      const call = (args, name = 'builtin_assistant_memory') => send({ tool_calls: [{ index: 0, id: `memory-${requests.length}`, type: 'function', function: {
        name, arguments: JSON.stringify(args),
      } }] }, 'tool_calls');
      const latest = body.messages.findLastIndex(message => message.role === 'user');
      const text = JSON.stringify(body.messages[latest]?.content);
      const results = body.messages.slice(latest + 1).filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
      const system = body.messages.filter(message => ['system', 'developer'].includes(message.role)).map(message => message.content).join('\n');
      assert.ok(body.tools.some(tool => tool.function.name === 'builtin_assistant_memory'));
      if (text.includes('叫我') || text.includes('清除称呼')) {
        const name = text.includes('清除称呼') ? '' : text.includes('小林') ? '小林' : '小杨';
        assert.ok(body.tools.some(tool => tool.function.name === 'builtin_assistant_user_name'));
        if (!results.length) call({ name }, 'builtin_assistant_user_name');
        else {
          assert.equal(results.at(-1).userName, name);
          assert.equal(system.includes(`"user_name":"${name}"`), Boolean(name));
          send({ content: name ? `好的，${name}。` : '已清除称呼。' }, 'stop');
        }
      } else if (text.includes('交流偏好') || text.includes('偏好改成')) {
        const deleting = text.includes('清除');
        if (!results.length) call({ action: 'search', memory_id: 'communication_preference' });
        else if (results.length === 1) {
          assert.equal(results[0].memories.length, 1);
          const memory = results[0].memories[0];
          call({ action: deleting ? 'delete' : 'save', memory_id: memory.id, revision: memory.revision,
            ...(deleting ? {} : { content: '先给结论' }),
          });
        } else {
          assert.equal(system.includes('"communication_preference":"先给结论"'), !deleting);
          assert.equal(system.includes('"communication_preference":"回答简短"'), false);
          if (deleting) assert.equal(system.includes('"communication_preference":'), false);
          send({ content: deleting ? '已清除交流偏好。' : '以后先给结论。' }, 'stop');
        }
      } else if (text.includes('周末')) {
        assert.ok(system.includes('用户居住在杭州'));
        send({ content: '你住在杭州，可以安排西湖散步。' }, 'stop');
      } else if (text.includes('忘掉') || text.includes('搬到')) {
        const deleting = text.includes('忘掉');
        if (!results.length) call({ action: 'search', query: deleting ? '上海' : '杭州' });
        else if (results.length === 1) {
          assert.equal(results[0].memories.length, 1);
          const memory = results[0].memories[0];
          call({ action: deleting ? 'delete' : 'save', memory_id: memory.id, revision: memory.revision,
            ...(deleting ? {} : { content: '用户居住在上海' }),
          });
        } else {
          assert.equal(system.includes('用户居住在上海'), !deleting);
          assert.equal(system.includes('用户居住在杭州'), false);
          send({ content: deleting ? '已忘掉居住城市。' : '已更新居住城市。' }, 'stop');
        }
      } else {
        const preference = text.includes('简短');
        const content = preference ? '回答简短' : '用户居住在杭州';
        if (!results.length) call({ action: 'save', content, ...(preference ? { memory_id: 'communication_preference' } : {}) });
        else {
          assert.equal(results.at(-1).content, content);
          assert.ok(results.at(-1).sourceSessionID && results.at(-1).sourceTurnID);
          assert.ok(system.includes(content));
          send({ content: preference ? '好的，我会简短回答。' : '记下了，你住在杭州。' }, 'stop');
        }
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'memory-fixture', displayName: 'Memory fixture', protocol: 'openai-compatible',
      baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture',
      models: [{ id: 'tools', capabilities: { tools: true }, contextWindow: 64000, limits: { maxOutputTokens: 2048 } }],
    });
    const profile = await api('/assistant/open', 'POST', { appearance: await js("import('/src/lib/assistantAppearance.ts').then(m=>m.DEFAULT_ASSISTANT_APPEARANCE)"), locale: 'zh-CN', provider: 'memory-fixture', model: 'tools' });
    const sid = profile.assistant.sessionID;
    await js(`import('/src/main.tsx').then(async ({router})=>{await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});await router.options.context.queryClient.invalidateQueries({queryKey:['assistant'],exact:true});})`);
    await click('[data-rail-assistant]');
    await waitFor(() => js(`!!document.querySelector('[data-assistant-page] textarea')`), 'assistant ready');
    const send = async (text, expectedRequests) => {
      const start = requests.length;
      await input('[data-assistant-page] textarea', text);
      await waitFor(() => js(`!document.querySelector('[data-assistant-page] button[type=submit]').disabled`), 'send enabled');
      await click('[data-assistant-page] button[type=submit]');
      await waitFor(async () => { assert.deepEqual(failures, []); return requests.length === start + expectedRequests && !(await api(`/sessions/${sid}`)).running; }, 'memory turn completed');
    };
    await send('我居住在杭州', 2);
    const memory = (await api('/assistant')).memories[0];
    assert.equal(memory.content, '用户居住在杭州');
    assert.equal(memory.revision, 1);
    assert.equal(memory.sourceSessionID, sid);
    await waitFor(() => js(`document.body.innerText.includes('管理长期记忆')`), 'localized memory tool label');
    await send('杭州周末可以做些什么？', 1);
    check('model-initiated memory save works without a trigger phrase and relevant memory reaches the next request');
    await send('我从杭州搬到上海了', 3);
    const updated = (await api('/assistant')).memories[0];
    assert.equal(updated.id, memory.id);
    assert.equal(updated.revision, 2);
    assert.equal(updated.content, '用户居住在上海');
    await send('忘掉我的居住城市', 3);
    assert.deepEqual((await api('/assistant')).memories, []);
    check('search, update and forget use current revisions and immediately refresh the model context');
    await send('回答简短就好', 2);
    await send('偏好改成先给结论', 3);
    assert.equal((await api('/assistant')).memories[0].content, '先给结论');
    assert.equal((await api('/assistant')).memories[0].revision, 2);
    await send('清除交流偏好', 3);
    assert.deepEqual((await api('/assistant')).memories, []);
    await send('回答简短就好', 2);
    check('communication preferences can be revised and cleared through chat, with same-turn prompt refresh');
    const beforeName = await api('/assistant');
    for (const [text, name] of [['叫我小杨', '小杨'], ['改叫我小林', '小林'], ['清除称呼', '']]) {
      await send(text, 2);
      await waitFor(() => js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.getQueryData(['assistant'])?.assistant.userName===${JSON.stringify(name)})`), 'preferred name refreshed through SSE');
      const updated = await api('/assistant');
      assert.equal(updated.assistant.userName, name);
      assert.equal(updated.assistant.name, beforeName.assistant.name);
      assert.deepEqual(updated.assistant.appearance, beforeName.assistant.appearance);
      assert.deepEqual(updated.assistant.appearanceHistory, beforeName.assistant.appearanceHistory);
      assert.deepEqual(updated.memories, beforeName.memories);
    }
    await waitFor(() => js(`document.body.innerText.includes('修改用户称呼')`), 'preferred name tool label');
    check('preferred name tool saves and clears user name, rebuilds same-turn prompt and refreshes the profile without changing appearance or memory');
    await click('[data-assistant-profile-trigger]');
    await waitFor(() => js(`!!document.querySelector('[data-assistant-settings]')`), 'appearance editor');
    assert.equal(await js(`!!document.querySelector('[name=communicationPreference]')`), false, 'preferences are managed through conversation');
    assert.equal((await api('/assistant')).memories[0].content, '回答简短');
    await screenshot('assistant-memory-preference');
    await js(`document.querySelector('[role=dialog] [data-slot=dialog-close]').scrollIntoView({block:'center'})`);
    await click('[role=dialog] [data-slot=dialog-close]');
    window.webContents.reload();
    await waitFor(() => js(`!!document.querySelector('[data-rail-assistant]')`), 'renderer reloaded');
    assert.equal((await api('/assistant')).memories[0].content, '回答简短');
    assert.equal((await api('/assistant')).assistant.sessionID, sid);
    assert.deepEqual(failures, []);
    check('communication preference shares profile storage, updates without reopening the conversation and survives renderer reload');
  } finally { provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve)); }
};
