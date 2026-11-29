const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

module.exports = function createSmokeMCPClient(home) {
  const child = spawn(process.env.PUDDING_DAEMON_BIN,
    ['mcp', '--home', home], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  async function request(method, params) {
    const id = ++seq;
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    for (;;) {
      const line = await lines.next();
      assert.ok(!line.done, 'MCP connection closed unexpectedly');
      const reply = JSON.parse(line.value);
      if (reply.id !== id) continue;
      assert.ok(!reply.error, 'MCP protocol error');
      return reply.result;
    }
  }
  async function call(name, args) {
    const reply = await request('tools/call', { name, arguments: args });
    assert.ok(!reply.isError, name + ': ' + (reply.isError ? reply.content[0].text : ''));
    return JSON.parse(reply.content[0].text);
  }
  return { request, call, close() { child.stdin.end(); child.kill(); } };
};
