const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, check, projectID }) => {
  let requests = 0;
  const failures = [];
  let patchArgs;
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      assert.ok(body.tools?.some(item => item.function.name === 'builtin_file_patch'));
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta, finish) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (++requests === 1) {
        send({ tool_calls: [{ index: 0, id: 'widget-patch', type: 'function', function: { name: 'builtin_file_patch', arguments: JSON.stringify(patchArgs) } }] }, 'tool_calls');
      } else {
        assert.equal(requests, 2);
        assert.ok(body.messages.some(item => item.role === 'tool' && JSON.parse(item.content).ok));
        send({ content: '小组件草稿已更新' }, 'stop');
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', {
      id: 'widget-patch-smoke', displayName: 'Widget patch smoke', protocol: 'openai-compatible',
      baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture',
      models: [{ id: 'patch', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }],
    });
    const session = await api('/sessions', 'POST', { title: '小组件源码补丁', provider: 'widget-patch-smoke', model: 'patch', projectID });
    await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'code', modeLease: 'session' });
    const widget = await api('/studio/items', 'POST', {kind:'widget',  name: 'Code mode widget', sourceSessionID: session.id });
    const opened = await api(`/studio/items/${widget.id}/draft`, 'POST', {});
    const source = 'export const marker = "before";\n';
    const draft = await api(`/studio/items/${widget.id}/draft/file`, 'PUT', { path: 'src/marker.ts', content: source, expectedDraftHash: opened.draftHash });
    patchArgs = {
      scope: 'widget', widget_id: widget.id, expectedDraftHash: draft.draftHash,
      files: [{ path: 'src/marker.ts', action: 'edit', hunks: [{
        start_line: 1, old_lines: ['export const marker = "before";'],
        new_lines: ['export const marker = "after";'],
      }] }],
    };
    await js(`(async () => { const {router} = await import('/src/main.tsx'); await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}); await router.navigate({to:'/',search:{session:${JSON.stringify(session.id)}}}); })()`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('session') === ${JSON.stringify(session.id)}`), 'widget edit session selected');
    const submitted = await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: 'widget-code-edit', text: '只修改这个小组件的源码' });
    await waitFor(async () => {
      assert.deepEqual(failures, []);
      return (await api(`/sessions/${session.id}/turns/${submitted.turnID}`)).status === 'completed';
    }, 'Code mode widget edit completes');
    assert.equal(requests, 2);
    const changed = await api(`/studio/items/${widget.id}/draft/file?path=src%2Fmarker.ts`);
    assert.equal(changed.content, 'export const marker = "after";\n');
    assert.notEqual(changed.draftHash, draft.draftHash);
    await waitFor(() => js(`document.body.textContent.includes('小组件草稿已更新')`), 'widget edit visible in transcript');
    check('Code session model patches one widget draft file through the pinned Core and renderer');
  } finally {
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
};
