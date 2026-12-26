'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const createDesktopSecrets = require('../functions/desktopSecrets');

const keychain = (available = true) => ({
  isAsyncEncryptionAvailable: async () => available,
  getSelectedStorageBackend: () => 'basic_text',
  encryptStringAsync: async (text) => Buffer.from(Buffer.from(text).toString('base64')),
  decryptStringAsync: async (data) => ({ result: Buffer.from(String(data), 'base64').toString(), shouldReEncrypt: false })
});

describe('functions/desktopSecrets', function () {
  let home;
  beforeEach(function () { home = fs.mkdtempSync(path.join(os.tmpdir(), 'doorman-secrets-')); });
  afterEach(function () { fs.rmSync(home, { recursive: true, force: true }); });

  it('seals, and takes over an unsealed file', async function () {
    const store = createDesktopSecrets(home, keychain(), 'darwin');
    assert.deepStrictEqual(await store.load(), { secrets: {}, sealed: null });
    fs.writeFileSync(path.join(home, 'secrets.json'), '{"slack.token":"plain-token"}');
    assert.strictEqual((await store.load()).sealed, true);
    assert.ok(!fs.existsSync(path.join(home, 'secrets.json')));
    assert.ok(!fs.readFileSync(path.join(home, 'secrets.sealed'), 'utf8').includes('plain-token'));
    assert.deepStrictEqual((await store.load()).secrets, { 'slack.token': 'plain-token' });
  });

  it('uses a private file without a key store', async function () {
    for (const [storage, platform] of [[keychain(false), 'darwin'], [keychain(), 'linux']]) {
      assert.strictEqual((await createDesktopSecrets(home, storage, platform).save({ a: 'b' })).sealed, false);
      if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(home, 'secrets.json')).mode & 0o777, 0o600);
    }
  });

  it('keeps a file it cannot read', async function () {
    fs.writeFileSync(path.join(home, 'secrets.sealed'), 'sealed elsewhere');
    const storage = Object.assign(keychain(), { decryptStringAsync: async () => { throw new Error('wrong key'); } });
    await assert.rejects(createDesktopSecrets(home, storage, 'darwin').load(), /could not decrypt/);
    const kept = fs.readdirSync(home).find((name) => name.includes('unreadable'));
    assert.strictEqual(fs.readFileSync(path.join(home, kept), 'utf8'), 'sealed elsewhere');
  });
});
