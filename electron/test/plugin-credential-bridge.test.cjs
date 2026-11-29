const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PluginCredentialBridge } = require('../plugin-credential-bridge.cjs');

async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'pudding-plugin-vault-'));
  const key = crypto.randomBytes(32);
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keychain',
    async encryptStringAsync(value) {
      const nonce = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
    },
    async decryptStringAsync(value) {
      const cipher = crypto.createDecipheriv('aes-256-gcm', key, value.subarray(0,12));
      cipher.setAuthTag(value.subarray(12,28));
      return { result: Buffer.concat([cipher.update(value.subarray(28)),cipher.final()]).toString('utf8') };
    },
  };
  const bridge = new PluginCredentialBridge({home,safeStorage});
  t.after(async()=>{await bridge.stop();await fs.rm(home,{recursive:true,force:true});});
  await bridge.start();
  const descriptor = JSON.parse(await fs.readFile(bridge.file,'utf8'));
  const call = async (operation,data,headers={}) => {
    const response = await fetch(`${descriptor.url}/${operation}`, {method:'POST', headers:{Authorization:`Bearer ${descriptor.token}`,'Content-Type':'application/json',...headers},body:JSON.stringify({data})});
    return {status:response.status,body:await response.json()};
  };
  return {home,bridge,safeStorage,descriptor,call};
}
test('private bridge roundtrips ciphertext, restarts and removes its private descriptor',async t=>{
  const f=await fixture(t);
  const data=Buffer.from('{"sid":"private-test-sid"}').toString('base64');
  const sealed=await f.call('seal',data);assert.equal(sealed.status,200);assert.notEqual(sealed.body.data,data);
  assert.ok(!Buffer.from(sealed.body.data,'base64').includes(Buffer.from('private-test-sid')));
  const opened=await f.call('open',sealed.body.data);assert.equal(opened.status,200);assert.equal(opened.body.data,data);
  if(process.platform!=='win32')assert.equal((await fs.stat(f.bridge.file)).mode&0o777,0o600);
  await f.bridge.stop();await assert.rejects(fs.stat(f.bridge.file),{code:'ENOENT'});
  await f.bridge.start();
  const d=JSON.parse(await fs.readFile(f.bridge.file,'utf8'));assert.notEqual(d.token,f.descriptor.token);
  const response=await fetch(`${d.url}/open`,{method:'POST',headers:{Authorization:`Bearer ${d.token}`},body:JSON.stringify({data:sealed.body.data})});
  assert.equal(response.status,200);assert.equal((await response.json()).data,data);
});
test('bridge rejects renderer origins, unauthenticated calls and ciphertext from another purpose',async t=>{
  const f=await fixture(t);
  assert.equal((await f.call('seal','c2VjcmV0',{Authorization:'Bearer wrong'})).status,403);
  assert.equal((await f.call('seal','c2VjcmV0',{Origin:'http://127.0.0.1'})).status,403);
  const other=await f.safeStorage.encryptStringAsync('browser-private-secret');
  const result=await f.call('open',other.toString('base64'));assert.equal(result.status,503);assert.equal(JSON.stringify(result).includes('browser-private-secret'),false);
  const corrupt=await f.call('open',Buffer.from('corrupt').toString('base64'));assert.equal(corrupt.status,503);
});
test('unavailable or plaintext OS backends fail closed and native errors are sanitized',async t=>{
  const f=await fixture(t);
  f.safeStorage.isEncryptionAvailable=()=>false;
  assert.equal((await f.call('seal','secret')).status,503);
  f.safeStorage.isEncryptionAvailable=()=>true;f.safeStorage.getSelectedStorageBackend=()=> 'basic_text';
  assert.equal((await f.call('seal','secret')).status,503);
  f.safeStorage.getSelectedStorageBackend=()=> 'keychain';f.safeStorage.encryptStringAsync=async()=>{throw new Error('secret-native-error');};
  const result=await f.call('seal','secret');assert.equal(result.status,503);assert.deepEqual(result.body,{error:'credential_storage_unavailable'});
});
