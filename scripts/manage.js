'use strict';

// Runs a managed Doorman and serves its pages on this computer. The desktop
// app (`npm run desktop`) starts this in a child process; `npm run manage`
// runs it in a terminal.

const fs = require('fs');

const { managerHome } = require('../functions/managerFiles');

const LIFECYCLE = ['start', 'stop', 'restart'];

/** Secrets kept by the desktop app, which seals them with the operating system. */
function portSecretStore (port) {
  let nextId = 0;
  const waiting = new Map();
  let sealed = null;
  port.on('message', ({ data }) => {
    if (!data || data.type !== 'secrets-result' || !waiting.has(data.id)) return;
    const { resolve, reject } = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) return reject(new Error(data.error));
    sealed = data.sealed;
    resolve(data.secrets);
  });
  const call = (type, extra) => new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    port.postMessage(Object.assign({ type, id }, extra));
  });
  return {
    get sealed () { return sealed; },
    load: async () => (await call('secrets-load')) || {},
    save: (secrets) => call('secrets-save', { secrets })
  };
}

async function main () {
  const home = managerHome();
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  // The HTTP server and adapters keep logs and caches relative to the working directory.
  process.chdir(home);

  const Manager = require('../services/manager');
  const desktop = process.parentPort || null;
  const port = process.env.DOORMAN_PORT ? Number(process.env.DOORMAN_PORT) : null;
  const manager = new Manager({ home, port, anyPort: !!desktop, secrets: desktop ? portSecretStore(desktop) : null });

  let stopping = null;
  const stop = () => {
    if (!stopping) stopping = manager.stop().catch((error) => console.error('[DOORMAN:MANAGER]', error)).then(() => process.exit(0));
    return stopping;
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  if (desktop) {
    desktop.on('message', ({ data }) => {
      if (data && data.type === 'shutdown') stop();
      // Failures are in the log and on the pages.
      if (data && data.type === 'lifecycle' && LIFECYCLE.includes(data.action)) manager[`${data.action}Bot`]().catch(() => {});
    });
  }

  // A platform library's stray rejection should not take the pages down with it.
  process.on('unhandledRejection', (error) => manager.log('error', `Unexpected: ${error && error.message ? error.message : error}`));

  // The desktop app opens its window only for the port this process reports, so it never loads
  // a page some other program serves.
  manager.once('listening', () => {
    if (desktop) desktop.postMessage({ type: 'ready', port: manager.port, token: manager.token });
  });
  if (desktop) manager.on('phase', (phase) => desktop.postMessage({ type: 'phase', phase }));
  await manager.start();
  if (!desktop) {
    console.log(`[DOORMAN:MANAGER] Open http://127.0.0.1:${manager.port}/`);
    console.log(`[DOORMAN:MANAGER] The admin token is in ${home}/admin-token`);
  }
}

main().catch((error) => {
  console.error('[DOORMAN:MANAGER] Could not start:', error && error.message ? error.message : error);
  if (process.parentPort) process.parentPort.postMessage({ type: 'failed', error: error && error.message ? error.message : String(error) });
  setTimeout(() => process.exit(1), 200);
});
