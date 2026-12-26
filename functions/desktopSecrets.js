'use strict';

const fs = require('fs');
const path = require('path');

const { readJson, writePrivate } = require('./managerFiles');

/**
 * The bot's tokens, sealed with the operating system's key store through Electron `safeStorage`.
 * Where the system has none, they go to the same 0600 file `npm run manage` uses. The key store is
 * first touched when there is something to read or save, since it may ask the user.
 * @param {string} home
 * @param {Object} safeStorage Electron `safeStorage`
 * @param {string} [platform]
 * @returns {Object} `{ load, save }`, each resolving to `{ secrets, sealed }`
 */
function createDesktopSecrets (home, safeStorage, platform = process.platform) {
  const sealedFile = path.join(home, 'secrets.sealed');
  const plainFile = path.join(home, 'secrets.json');

  async function available () {
    try {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
      // Linux without a keyring "encrypts" with a fixed password.
      return platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text';
    } catch (_) {
      return false;
    }
  }

  async function save (secrets) {
    const text = JSON.stringify(secrets);
    if (!(await available())) {
      writePrivate(plainFile, text);
      return { secrets, sealed: false };
    }
    writePrivate(sealedFile, await safeStorage.encryptStringAsync(text));
    fs.rmSync(plainFile, { force: true });
    return { secrets, sealed: true };
  }

  async function load () {
    // An unsealed file is from `npm run manage`, or newer than the sealed one because the key
    // store was unavailable when it was written.
    const plain = readJson(plainFile);
    if (plain) return save(plain);
    let sealed;
    try {
      sealed = fs.readFileSync(sealedFile);
    } catch (error) {
      if (error.code === 'ENOENT') return { secrets: {}, sealed: null };
      throw error;
    }
    try {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(sealed);
      const secrets = JSON.parse(result);
      if (shouldReEncrypt) await save(secrets);
      return { secrets, sealed: true };
    } catch (_) {
      // Keep it: the key store may be readable again later, and saving would replace it.
      const kept = `${sealedFile}.unreadable-${Date.now()}`;
      fs.renameSync(sealedFile, kept);
      throw new Error(`this computer could not decrypt them. The file is kept as ${kept}`);
    }
  }

  return { load, save };
}

module.exports = createDesktopSecrets;
