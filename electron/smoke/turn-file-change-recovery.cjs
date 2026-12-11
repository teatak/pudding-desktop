const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, check, screenshot, projectID, projectRoot, secondaryID, token }) => {
  const q = JSON.stringify;
  const before = 'before\n';
  fs.writeFileSync(path.join(projectRoot, 'replay.txt'), before);
  const plan = [
    { scope: 'project', path: 'replay.txt', content: 'after\n', expected_hash: createHash('sha256').update(before).digest('hex') },
    { scope: 'project', path: 'replay-added.txt', content: 'created\n' },
  ];
  const errors = [], results = [];
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = ''; for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta, finish_reason) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
      if (!body.tools?.some(t => t.function.name === 'builtin_file_write')) send({ content: 'File recovery' }, 'stop');
      else {
        const index = body.messages.findLastIndex(m => m.role === 'user');
        const output = body.messages.slice(index + 1).filter(m => m.role === 'tool');
        if (output.length < plan.length) send({ tool_calls: [{ index: 0, id: 'write-' + output.length, type: 'function', function: { name: 'builtin_file_write', arguments: JSON.stringify(plan[output.length]) } }] }, 'tool_calls');
        else { results.push(...output.map(m => JSON.parse(m.content))); send({ content: 'B32_DONE' }, 'stop'); }
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { errors.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'b32', displayName: 'B32', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'tools', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const session = await api('/sessions', 'POST', { title: 'B32 file recovery', provider: 'b32', model: 'tools', projectID });
    await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'code', modeLease: 'session' });
    const navigate = id => js(`import('/src/main.tsx').then(async ({router}) => {await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.navigate({to:'/',search:{session:${q(id)}}});})`);
    await navigate(session.id);
    const submitted = await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: 'b32-write', text: 'B32_WRITE' });
    const route = `/sessions/${session.id}/turns/${submitted.turnID}`;
    const getTurn = () => api(route);
    await waitFor(async () => { assert.deepEqual(errors, []); return (await getTurn()).status === 'completed'; }, 'file write completes');
    for (const result of results) assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal((await getTurn()).fileChanges.length, 2);
    const ready = label => waitFor(() => js(`Array.from(document.querySelectorAll('.pudding-conversation button')).some(e=>e.getAttribute('aria-label')===${q(label)}&&!e.disabled)`), label + ' ready');
    const press = async label => { await ready(label); await js(`Array.from(document.querySelectorAll('.pudding-conversation button')).find(e=>e.getAttribute('aria-label')===${q(label)}).click()`); };
    const disk = state => {
      assert.equal(fs.readFileSync(path.join(projectRoot, 'replay.txt'), 'utf8'), state === 'applied' ? 'after\n' : before);
      assert.equal(fs.existsSync(path.join(projectRoot, 'replay-added.txt')), state === 'applied');
    };
    // Faults wrap the real fetch: successful HTTP writes can be discarded after
    // completion, and reconciliation can independently fail without another POST.
    const fault = (action, mode) => js(`(()=>{
      window.__b32Fetch ||= window.fetch.bind(window);
      window.__b32Calls = []; window.__b32Mode = ${q(mode)};
      window.fetch = async (...args) => {
        const u = new URL(typeof args[0]==='string'?args[0]:args[0].url,location.href);
        const method = args[1]?.method || 'GET';
        if(u.pathname===${q(route + '/file-changes/' + action)} && method==='POST') {
          window.__b32Calls.push({method,body:JSON.parse(args[1].body)});
          if(window.__b32Mode==='not-sent') throw new TypeError('B32 request never sent');
          const r=await window.__b32Fetch(...args);window.__b32Calls.at(-1).status=r.status;
          throw new TypeError('B32 successful response lost');
        }
        if(u.pathname===${q(route)} && method==='GET') {
          window.__b32Calls.push({method});
          if(window.__b32Mode==='read-fails') throw new TypeError('B32 reconciliation offline');
        }
        return window.__b32Fetch(...args);
      };
    })()`);
    const restore = () => js('window.fetch=window.__b32Fetch;void 0');
    for (const [action, label, nextLabel, state] of [['undo','撤销','重做','undone'], ['redo','重做','撤销','applied']]) {
      await fault(action, 'lose-response'); await press(label); await ready(nextLabel); disk(state);
      const calls = await js('window.__b32Calls');
      assert.equal(calls.filter(c => c.method === 'POST').length, 1); assert.equal(calls[0].status, 200);
      assert.ok(calls.some(c => c.method === 'GET')); await restore();
      await screenshot('B32-lost-' + action);
      check(`${action}: lost HTTP 200 updates the real card to ${nextLabel} using authoritative GET, with one write`);
    }
    await fault('undo', 'read-fails'); await press('撤销'); await ready('核对状态'); disk('undone');
    await press('核对状态'); await ready('核对状态');
    assert.equal((await js('window.__b32Calls')).filter(c => c.method === 'POST').length, 1);
    await navigate(secondaryID); await navigate(session.id); await ready('核对状态');
    const staleUndo = (await js('window.__b32Calls')).find(c => c.method === 'POST').body;
    // Another caller advances the cycle. The retained UI attempt must only read
    // this state, never replay its old undo against a new applied state.
    const undone = await getTurn();
    await api(route + '/file-changes/redo', 'POST', { expectedRevision: undone.fileChangeRevision });
    await js("window.__b32Mode='online'"); await press('核对状态'); await ready('撤销'); disk('applied');
    assert.equal((await js('window.__b32Calls')).filter(c => c.method === 'POST').length, 1);
    await restore();
    const rejected = await js(`import('/src/api/client.ts').then(m => m.undoTurnFileChanges(${q(token)},${q(session.id)},${q(submitted.turnID)},${staleUndo.expectedRevision})).then(()=>200,error=>error.status)`);
    assert.equal(rejected, 409); disk('applied');
    await screenshot('B32-reconciled-cycle');
    check('failed reconciliation survives session navigation; checking again only reads the later cycle');
    await fault('undo', 'not-sent'); await press('撤销');
    await waitFor(() => js("window.__b32Calls.some(c=>c.method==='GET')"), 'unsent request reconciled');
    await ready('撤销'); disk('applied'); await restore();
    await press('撤销'); await ready('重做'); disk('undone');
    await press('重做'); await ready('撤销'); disk('applied');
    check('an unsent write keeps the action available; a fresh explicit undo/redo succeeds');
    fs.writeFileSync(path.join(projectRoot, 'replay.txt'), 'later saved code\n');
    await press('撤销'); await ready('撤销');
    await waitFor(() => js("!!document.querySelector('[data-sonner-toast][data-type=\"error\"]')"), 'real conflict remains visible');
    assert.equal((await getTurn()).fileChangeState, 'applied');
    assert.equal(fs.readFileSync(path.join(projectRoot, 'replay.txt'), 'utf8'), 'later saved code\n');
    assert.ok(fs.existsSync(path.join(projectRoot, 'replay-added.txt')));
    await screenshot('B32-real-conflict');
    check('real file conflict still reports an error and preserves all later files without partial undo');
  } finally { provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve)); }
};
