const crypto = require('node:crypto');

// Per-fixture encryption for Node-only tests. No access to the user's keychain.
function createTestSafeStorage() {
  const key = crypto.randomBytes(32);
  return {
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
}

module.exports = { createTestSafeStorage };
