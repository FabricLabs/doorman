'use strict';

// Desktop app: a window and tray icon over `scripts/manage.js`, which runs the
// bot in a child process. Follows hub.fabric.pub's `scripts/desktop.js`.

const fs = require('fs');
const path = require('path');
const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  screen,
  session,
  shell,
  Tray,
  utilityProcess
} = require('electron');

const createDesktopSecrets = require('../functions/desktopSecrets');
const hubModule = require('../functions/hubModule');
const { readJson, writePrivate } = require('../functions/managerFiles');

const { RotatingLogFile } = hubModule('desktopLogFile');
const { restorableWindowBounds } = hubModule('desktopShellStatus');
const { isTrustedIpcFrame, navigationAction } = hubModule('desktopShellPolicy');

const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const MIN_SIZE = { width: 480, height: 480 };
const STOP_TIMEOUT_MS = 20000;
const CRASH_WINDOW_MS = 5 * 60 * 1000;
const MAX_CRASHES = 5;
const PHASES = { running: 'Bot is running', starting: 'Bot is starting', stopping: 'Bot is stopping', stopped: 'Bot is stopped' };

app.setName('Doorman');
// A DOORMAN_HOME instance is a separate app: its own window state and single-instance lock.
const home = process.env.DOORMAN_HOME ? path.resolve(process.env.DOORMAN_HOME) : path.join(app.getPath('appData'), 'Doorman', 'bot');
app.setPath('userData', process.env.DOORMAN_HOME ? path.join(home, 'desktop') : path.join(app.getPath('appData'), 'Doorman'));

const windowFile = path.join(app.getPath('userData'), 'window.json');
const secrets = createDesktopSecrets(home, safeStorage);

let child = null;
let port = null;
let token = null;
let phase = 'stopped';
let window = null;
let tray = null;
let log = null;
let quitting = false;
let failure = null;
let crashes = [];

function report (text) {
  console.log(text);
  if (log) log.write(`${text}\n`);
}

function message (error) {
  return error && error.message ? error.message : String(error);
}

// ### Bot process

function startManager () {
  failure = null;
  const started = child = utilityProcess.fork(path.join(__dirname, 'manage.js'), [], {
    serviceName: 'Doorman',
    stdio: 'pipe',
    env: Object.assign({}, process.env, { DOORMAN_HOME: home })
  });
  for (const stream of [started.stdout, started.stderr]) {
    stream.on('data', (chunk) => {
      process.stdout.write(chunk);
      log.write(chunk);
    });
  }
  started.on('message', (data) => onManagerMessage(started, data));
  started.on('exit', (code) => onManagerExit(started, code));
}

async function onManagerMessage (from, data) {
  if (from !== child || !data) return;
  switch (data.type) {
    case 'secrets-load':
    case 'secrets-save': {
      const answer = { type: 'secrets-result', id: data.id };
      try {
        Object.assign(answer, data.type === 'secrets-load' ? await secrets.load() : await secrets.save(data.secrets));
      } catch (error) {
        answer.error = message(error);
      }
      if (from === child) from.postMessage(answer);
      break;
    }
    case 'ready':
      port = data.port;
      token = data.token;
      if (window) loadPages();
      break;
    case 'phase':
      phase = data.phase;
      updateTray();
      break;
    case 'failed':
      failure = data.error;
      break;
  }
}

async function onManagerExit (from, code) {
  if (from !== child) return;
  child = null;
  port = null;
  token = null;
  phase = 'stopped';
  updateTray();
  if (quitting) return;
  report(`[DESKTOP] The bot process ended (code ${code}).`);
  const now = Date.now();
  crashes = crashes.filter((at) => now - at < CRASH_WINDOW_MS).concat(now);
  if (!failure && crashes.length < MAX_CRASHES) {
    setTimeout(() => { if (!quitting && !child) startManager(); }, 1000 * crashes.length);
    return;
  }
  const { response } = await dialog.showMessageBox({
    type: 'error',
    message: failure ? 'Doorman could not start' : 'Doorman keeps stopping',
    detail: failure || 'The log says more.',
    buttons: ['Try again', 'Show log', 'Quit'],
    defaultId: 0,
    cancelId: 2
  });
  if (response === 1) shell.showItemInFolder(log.filePath);
  if (response === 0) {
    crashes = [];
    startManager();
  } else {
    app.quit();
  }
}

function stopManager () {
  const stopping = child;
  if (!stopping) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => { stopping.kill(); resolve(); }, STOP_TIMEOUT_MS);
    stopping.once('exit', () => { clearTimeout(timer); resolve(); });
    stopping.postMessage({ type: 'shutdown' });
  });
}

// ### Window

function loadPages () {
  window.loadURL(`http://127.0.0.1:${port}/`).catch((error) => report(`[DESKTOP] Page did not load: ${message(error)}`));
}

function savedBounds () {
  let saved = null;
  try { saved = readJson(windowFile); } catch (_) { /* centre a default window */ }
  return restorableWindowBounds(saved, screen.getAllDisplays().map((display) => display.workArea), MIN_SIZE);
}

function openWindow () {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  window = new BrowserWindow(Object.assign({
    title: 'Doorman',
    icon: ICON,
    width: 1180,
    height: 820,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    backgroundColor: '#f3f4f6',
    webPreferences: {
      preload: path.join(__dirname, 'desktop-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  }, savedBounds()));

  // Only this bot's pages load here; links elsewhere open in the browser.
  const guard = (event, url) => {
    const action = navigationAction(url, port);
    if (action === 'allow') return;
    event.preventDefault();
    if (action === 'external') shell.openExternal(url);
  };
  window.webContents.on('will-navigate', guard);
  window.webContents.on('will-redirect', guard);
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (navigationAction(url, port) === 'external') shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());

  window.on('close', (event) => {
    try { writePrivate(windowFile, JSON.stringify(window.getNormalBounds())); } catch (_) { /* only a convenience */ }
    // The bot keeps running; Quit stops it.
    if (!quitting && tray) {
      event.preventDefault();
      window.hide();
    }
  });
  window.on('closed', () => { window = null; });
  if (port) loadPages();
}

// ### Tray and menu

function updateTray () {
  if (!tray) return;
  const send = (action) => () => { if (child) child.postMessage({ type: 'lifecycle', action }); };
  tray.setToolTip(`Doorman: ${PHASES[phase]}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: PHASES[phase], enabled: false },
    { type: 'separator' },
    { label: 'Open Doorman', click: openWindow },
    phase === 'stopped'
      ? { label: 'Start bot', enabled: !!child, click: send('start') }
      : { label: 'Stop bot', enabled: phase === 'running', click: send('stop') },
    { label: 'Restart bot', enabled: phase === 'running', click: send('restart') },
    { type: 'separator' },
    { label: 'Show data folder', click: () => shell.openPath(home) },
    { label: 'Show log file', click: () => shell.showItemInFolder(log.filePath) },
    { type: 'separator' },
    { label: 'Quit Doorman', click: () => app.quit() }
  ]));
}

function createTray () {
  try {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 18, height: 18 }));
    tray.on('click', () => { if (process.platform !== 'darwin') openWindow(); });
    updateTray();
  } catch (error) {
    // Without a tray, closing the window quits.
    report(`[DESKTOP] No tray icon: ${message(error)}`);
  }
}

function createMenu () {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : [{ label: 'File', submenu: [{ role: 'quit' }] }]),
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' }
  ]));
}

// ### App

function handle (channel, job) {
  ipcMain.handle(channel, (event) => {
    if (!port || !isTrustedIpcFrame(event.senderFrame, port)) throw new Error('Not allowed');
    return job();
  });
}

async function main () {
  await app.whenReady();
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  log = new RotatingLogFile({ filePath: path.join(app.getPath('userData'), 'logs', 'doorman.log') });

  const allowed = (permission) => permission === 'clipboard-sanitized-write';
  session.defaultSession.setPermissionRequestHandler((contents, permission, answer) => answer(allowed(permission)));
  session.defaultSession.setPermissionCheckHandler((contents, permission) => allowed(permission));

  handle('doorman:admin-token', () => token);
  handle('doorman:open-plugins-folder', async () => {
    const folder = path.join(home, 'plugins');
    fs.mkdirSync(folder, { recursive: true });
    await shell.openPath(folder);
  });

  createMenu();
  createTray();
  openWindow();
  startManager();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', openWindow);
  app.on('activate', openWindow);
  app.on('window-all-closed', () => { if (!tray) app.quit(); });
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    if (!child) return;
    // Let the bot disconnect and close its stores first.
    event.preventDefault();
    stopManager().then(() => app.quit());
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.quit());
  main().catch((error) => {
    dialog.showErrorBox('Doorman could not start', message(error));
    app.quit();
  });
}
