'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Where a managed Doorman keeps its settings and stores: `DOORMAN_HOME`, or `~/.fabric/doorman`.
 * The desktop app passes its own data directory.
 * @param {Object} [env]
 * @returns {string}
 */
function managerHome (env = process.env) {
  return path.resolve(env.DOORMAN_HOME || path.join(os.homedir(), '.fabric', 'doorman'));
}

/**
 * Replace a file in one step, readable only by this user.
 * @param {string} file
 * @param {string|Buffer} data
 * @returns {void}
 */
function writePrivate (file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, data, { mode: 0o600 });
  fs.renameSync(temporary, file);
}

/**
 * Parsed JSON, or null when the file does not exist. Anything else throws, so a damaged file is
 * reported instead of replaced with defaults.
 * @param {string} file
 * @returns {Object|null}
 */
function readJson (file) {
  let content;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    return JSON.parse(content);
  } catch (_) {
    throw new Error(`${file} is not valid JSON. Fix it, or move it away to start over.`);
  }
}

/**
 * The token that lets its holder manage this Doorman, created on first use.
 * @param {string} home
 * @returns {string}
 */
function loadAdminToken (home) {
  const file = path.join(home, 'admin-token');
  try {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved.length >= 32) return saved;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const token = crypto.randomBytes(32).toString('hex');
  writePrivate(file, `${token}\n`);
  return token;
}

/**
 * Secrets in a 0600 file, for running without the desktop app.
 * @param {string} home
 * @returns {Object} `{ sealed, load, save }`
 */
function fileSecretStore (home) {
  const file = path.join(home, 'secrets.json');
  return {
    sealed: false,
    load: async () => readJson(file) || {},
    save: async (secrets) => writePrivate(file, JSON.stringify(secrets, null, 2))
  };
}

module.exports = { fileSecretStore, loadAdminToken, managerHome, readJson, writePrivate };
