const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');

// Private Core ↔ main-process bridge. Never expose this capability to renderers.
class PluginCredentialBridge {
  constructor({ home, safeStorage }) {
    this.file = path.join(home, 'run', 'plugin-credentials.json');
    this.safeStorage = safeStorage;
    this.prefix = `pudding-plugin-credentials-v1:${crypto.createHash('sha256').update(path.resolve(home)).digest('hex')}:`;
  }
  async start() {
    if (this.server) return;
    this.token = crypto.randomBytes(32).toString('hex');
    this.server = http.createServer((req, res) => { void this.handle(req, res); });
    this.server.requestTimeout = 30000;
    const temporary = `${this.file}.${crypto.randomUUID()}.tmp`;
    try {
      await new Promise((resolve, reject) => {
        this.server.once('error', reject);
        this.server.listen(0, '127.0.0.1', resolve);
      });
      const document = { url: `http://127.0.0.1:${this.server.address().port}`, token: this.token };
      await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      await fs.writeFile(temporary, JSON.stringify(document), { mode: 0o600 });
      await fs.rename(temporary, this.file);
    } catch (error) {
      await this.stop();
      throw error;
    } finally { await fs.rm(temporary, { force: true }); }
  }
  async stop() {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    try {
      const current = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (current.token === this.token) await fs.rm(this.file, { force: true });
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    this.token = '';
  }
  async handle(req, res) {
    const reply = (status, value) => {
      if (res.destroyed) return;
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'POST' || req.headers.origin || req.headers.authorization !== `Bearer ${this.token}`) {
      reply(403, { error: 'credential_bridge_forbidden' }); return;
    }
    if (!['/seal', '/open'].includes(req.url)) { reply(404, { error: 'not_found' }); return; }
    try {
      if (!this.safeStorage.isEncryptionAvailable() || this.safeStorage.getSelectedStorageBackend?.() === 'basic_text') {
        throw new Error('unavailable');
      }
      const chunks = []; let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4 * 1024 * 1024) { reply(413, { error: 'credential_too_large' }); return; }
        chunks.push(chunk);
      }
      const { data } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (typeof data !== 'string') { reply(400, { error: 'invalid_credential_request' }); return; }
      if (req.url === '/seal') {
        const encrypted = await this.safeStorage.encryptStringAsync(this.prefix + data);
        reply(200, { data: encrypted.toString('base64') });
      } else {
        const decrypted = await this.safeStorage.decryptStringAsync(Buffer.from(data, 'base64'));
        if (!decrypted.result.startsWith(this.prefix)) throw new Error('wrong purpose');
        reply(200, { data: decrypted.result.slice(this.prefix.length) });
      }
    } catch {
      // Native errors can contain credential material. Never log or echo them.
      reply(503, { error: 'credential_storage_unavailable' });
    }
  }
}
module.exports = { PluginCredentialBridge };
