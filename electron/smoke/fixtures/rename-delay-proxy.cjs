// A transparent proxy for the real TypeScript server. Delay only the second
// rename response so the smoke can save a file after coordinates are computed.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const [server, gate, ...args] = process.argv.slice(2);
const child = spawn(server, args, { stdio: ['pipe', 'pipe', 'inherit'] });
let renames = 0, delayedID;
function frames(onFrame) {
  let pending = Buffer.alloc(0);
  return data => {
    pending = Buffer.concat([pending, data]);
    while (true) {
      const end = pending.indexOf('\r\n\r\n');
      if (end < 0) return;
      const size = Number(/Content-Length:\s*(\d+)/i.exec(pending.subarray(0, end).toString())[1]);
      if (pending.length < end + 4 + size) return;
      const frame = pending.subarray(0, end + 4 + size);
      const message = JSON.parse(pending.subarray(end + 4, end + 4 + size).toString());
      pending = pending.subarray(end + 4 + size);
      onFrame(frame, message);
    }
  };
}
process.stdin.on('data', frames((frame, message) => {
  if (message.method === 'textDocument/rename' && ++renames === 2) delayedID = message.id;
  child.stdin.write(frame);
}));
child.stdout.on('data', frames((frame, message) => {
  if (delayedID !== undefined && message.id === delayedID) {
    delayedID = undefined;
    fs.writeFileSync(path.join(gate, 'computed.json'), JSON.stringify(message));
    const deadline = Date.now() + 30000;
    const timer = setInterval(() => {
      if (fs.existsSync(path.join(gate, 'release'))) {
        clearInterval(timer); process.stdout.write(frame);
      } else if (Date.now() > deadline) { clearInterval(timer); child.kill(); process.exit(1); }
    }, 25);
  } else process.stdout.write(frame);
}));
process.stdin.on('end', () => child.stdin.end());
child.on('exit', code => process.exit(code || 0));
process.on('exit', () => child.kill());
