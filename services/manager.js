'use strict';

const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');

const Service = require('@fabric/core/types/service');

const hubModule = require('../functions/hubModule');
const networkServices = require('../functions/networkServices');
const { discordAudience, discordServers } = require('../functions/discordAudience');
const { fileSecretStore, loadAdminToken, managerHome, readJson, writePrivate } = require('../functions/managerFiles');
const {
  PLATFORMS,
  SECRETS,
  changeSettings,
  missingFields,
  normalizeSettings
} = require('../functions/managerSettings');

const Doorman = require('./doorman');

const BASE = '/services/manager';
const PACKAGE_ROOT = path.resolve(__dirname, '..');
const MAX_LOG = 500;
const MAX_LOG_TEXT = 2000;
const MAX_SECRET = 4096;
const STOP_TIMEOUT_MS = 15000;

function errorMessage (error) {
  return error && error.message ? error.message : String(error);
}

/**
 * Can a server listen on this port? HTTPServer takes neither 0 nor a taken port gracefully.
 * @param {number} port 0 asks for any.
 * @returns {Promise<number|null>} The port, or null when it is taken.
 */
function freePort (port) {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', (error) => (error.code === 'EADDRINUSE' ? resolve(null) : reject(error)));
    probe.listen(port, '127.0.0.1', () => {
      const { port: found } = probe.address();
      probe.close(() => resolve(found));
    });
  });
}

function httpError (status, message) {
  return Object.assign(new Error(message), { status });
}

function sendJson (res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function safeEqual (a, b) {
  const digest = (value) => crypto.createHash('sha256').update(String(value)).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

/**
 * Runs one Doorman and serves the pages that manage it.
 *
 * The manager owns the HTTP server, so the bot can stop, restart, and take new
 * settings while the page stays open. Settings live in `<home>/settings.json`
 * and secrets in a store of their own (a 0600 file, or one the desktop app
 * seals with the operating system). The API under `/services/manager` needs
 * the admin token from `<home>/admin-token`, which also opens the `scripts`
 * and `campaigns` routes; it says which secrets are set, never what they are.
 */
class Manager extends Service {
  /**
   * @param {Object} [settings]
   * @param {string} [settings.home] Data directory (default {@link managerHome}).
   * @param {number} [settings.port] Overrides the saved port; 0 picks a free one.
   * @param {boolean} [settings.anyPort=false] Use a free port when the chosen one is taken.
   * @param {string} [settings.assets] Static files (default this package's `assets/`).
   * @param {Object} [settings.secrets] `{ sealed, load, save }` (default a 0600 file in `home`).
   * @param {Function} [settings.fetch] HTTP client for network services (tests).
   */
  constructor (settings = {}) {
    super(Object.assign({ name: 'manager', networking: false }, settings));
    this.settings = Object.assign({
      home: managerHome(),
      port: null,
      anyPort: false,
      assets: path.join(PACKAGE_ROOT, 'assets'),
      secrets: null,
      fetch: null
    }, settings);

    this.home = path.resolve(this.settings.home);
    this.secretStore = this.settings.secrets || fileSecretStore(this.home);
    this.config = null;
    this.secrets = {};
    this.token = null;
    this.doorman = null;
    this.http = null;
    this.phase = 'stopped';
    this.problem = null;
    this._logs = [];
    this._logId = 0;
    this._redact = hubModule('desktopLogFile').redactLogText;
    this._work = Promise.resolve();
    return this;
  }

  /** Port the page is served on, once listening. */
  get port () {
    const address = this.http && this.http.http && this.http.http.address();
    return address ? address.port : null;
  }

  // ### Lifecycle

  async start () {
    fs.mkdirSync(this.home, { recursive: true, mode: 0o700 });
    this.config = normalizeSettings(readJson(path.join(this.home, 'settings.json')) || {});
    this.token = loadAdminToken(this.home);
    try {
      this.secrets = await this.secretStore.load();
    } catch (error) {
      this.log('error', `Saved tokens could not be read, so enter them again: ${errorMessage(error)}`);
    }
    let port = this.settings.port == null ? this.config.port : this.settings.port;
    if (port && !(await freePort(port))) {
      if (!this.settings.anyPort) throw new Error(`Port ${port} is in use. Set DOORMAN_PORT to another one.`);
      this.log('warning', `Port ${port} is in use, so this page is on another one.`);
      port = 0;
    }
    await this._startServer(port || await freePort(0));
    this.emit('listening', { port: this.port });
    if (this.config.configured && this.config.autoStart) await this.startBot().catch(() => {});
    return this;
  }

  async stop () {
    await this.stopBot();
    if (this.http) await this.http.stop();
    this.http = null;
    return this;
  }

  async _startServer (port) {
    const HTTPServer = require('@fabric/http/types/server');
    const trust = hubModule('hubHttpLocalTrust');
    const policy = trust.buildContentSecurityPolicy();
    this.http = new HTTPServer({
      name: 'Doorman',
      hostname: 'localhost',
      // This page can change tokens and message people, so it is never on the network.
      interface: '127.0.0.1',
      host: '127.0.0.1',
      port,
      assets: this.settings.assets,
      cors: false,
      spaFallback: true,
      spaFallbackExclude: /^\/services(\/|$)/,
      websocket: { verifyOrigin: trust.createWebSocketOriginCheck() },
      jsonRpc: { enabled: true, requireAuth: false, paths: ['/services/rpc'] },
      resources: { Provider: {} },
      middlewares: {
        hostGuard: trust.createLoopbackHostGuard(),
        headers: (req, res, next) => {
          res.setHeader('X-Frame-Options', 'DENY');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Referrer-Policy', 'no-referrer');
          res.setHeader('Content-Security-Policy', policy);
          next();
        },
        manager: this.middleware(),
        doorman: (req, res, next) => (this._consoleMiddleware ? this._consoleMiddleware(req, res, next) : next())
      }
    });
    this.http.on('error', (error) => this.log('error', `HTTP: ${errorMessage(error)}`));
    this.http._registerMethod('GetDoormanStatus', () => this.status());
    this.http._registerMethod('GetDoormanReport', () => (this.doorman ? this.doorman.report() : { plugins: {}, services: [] }));
    // The Hub Bridge asks for this when it connects.
    this.http._registerMethod('GetNetworkStatus', () => ({ name: this.config.name, clock: 0, peers: [], documents: [], state: { status: 'READY', services: [] } }));
    await this.http.start();
  }

  /** Run lifecycle changes one after another. */
  _serial (job) {
    const run = this._work.then(job);
    this._work = run.catch(() => {});
    return run;
  }

  startBot () {
    return this._serial(() => this._startBot());
  }

  stopBot () {
    return this._serial(() => this._stopBot());
  }

  restartBot () {
    return this._serial(async () => {
      await this._stopBot();
      await this._startBot();
    });
  }

  _setPhase (phase, problem = null) {
    this.phase = phase;
    this.problem = problem;
    this.emit('phase', phase);
    this.broadcast({ kind: 'lifecycle', phase });
  }

  async _startBot () {
    if (this.doorman) return;
    this._setPhase('starting');
    let doorman = null;
    try {
      doorman = new Doorman(this._botConfig());
      doorman.on('error', (...parts) => this.log('error', parts.map(errorMessage).join(' ')));
      doorman.on('warning', (...parts) => this.log('warning', parts.map(errorMessage).join(' ')));
      doorman.on('service', (service) => this.log('info', `${this._platformName(service.name)} connected.`));
      doorman.on('console', (event) => this.broadcast(event));
      this.doorman = doorman;
      this._consoleMiddleware = doorman.middleware();
      await doorman.start();
      await this._usePlugins(doorman);
      if (doorman.plugins.campaigns) {
        const audience = discordAudience(() => this._discordClient());
        doorman.plugins.campaigns.audience('discord', async (filter, campaign) => {
          if (!this.config.platforms.discord.members) {
            throw httpError(409, 'Turn on "List server members" under Platforms, Discord first.');
          }
          return audience(filter, campaign);
        });
      }
      this._setPhase('running');
      this.log('info', 'Bot started.');
    } catch (error) {
      this.doorman = null;
      this._consoleMiddleware = null;
      if (doorman) await doorman.stop().catch(() => {});
      this._setPhase('stopped', this.clean(errorMessage(error)));
      this.log('error', `Bot did not start: ${errorMessage(error)}`);
      throw error;
    }
  }

  async _stopBot () {
    const doorman = this.doorman;
    if (!doorman) return;
    this._setPhase('stopping');
    // An adapter that hangs while disconnecting must not block the next start.
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), STOP_TIMEOUT_MS); });
    const outcome = await Promise.race([doorman.stop().catch((error) => { this.log('error', `Stopping: ${errorMessage(error)}`); }), timeout]);
    clearTimeout(timer);
    if (outcome === 'timeout') this.log('warning', 'The bot took too long to stop.');
    this.doorman = null;
    this._consoleMiddleware = null;
    this._setPhase('stopped');
    this.log('info', 'Bot stopped.');
  }

  // ### Bot configuration

  _platformName (id) {
    const platform = PLATFORMS.find((entry) => entry.id === id);
    return platform ? platform.name : id;
  }

  _store (name) {
    return path.join(this.home, 'stores', name);
  }

  _botConfig () {
    const { config, secrets } = this;
    const bot = {
      name: config.name,
      trigger: config.trigger,
      http: false,
      local: false,
      services: PLATFORMS.map((platform) => platform.id).filter((id) => config.platforms[id].enable),
      plugins: [],
      triggers: config.triggers
    };

    const discord = config.platforms.discord;
    if (discord.enable) {
      const { DEFAULT_INTENTS } = require('@fabric/discord');
      bot.discord = {
        token: secrets['discord.token'],
        guildId: discord.guildId || null,
        intents: DEFAULT_INTENTS.concat(discord.messageContent ? ['MessageContent'] : [], discord.members ? ['GuildMembers'] : []),
        partials: ['Channel'],
        replies: true,
        whispers: true,
        commands: true
      };
    }
    if (config.platforms.slack.enable) {
      bot.slack = { token: secrets['slack.token'], mirror: config.platforms.slack.mirror };
    }
    if (config.platforms.matrix.enable) {
      const { authority, user, mirror } = config.platforms.matrix;
      bot.matrix = { authority, user, mirror, token: secrets['matrix.token'] };
    }
    if (config.platforms.fabric.enable) {
      const { peers, listen, port } = config.platforms.fabric;
      bot.fabric = { peers, listen, port, listenPortAttempts: 1, key: { xprv: secrets['fabric.key'] }, peersDb: this._store('peers') };
    }

    if (config.scripts.enable) {
      bot.plugins.push(require('./scripts'));
      bot.scripts = { path: this._store('scripts'), token: this.token };
    }
    if (config.campaigns.enable) {
      bot.plugins.push(require('./campaigns'));
      bot.campaigns = {
        path: this._store('campaigns'),
        token: this.token,
        requirePreview: true,
        maxAudience: config.campaigns.maxAudience,
        staffMaxAudience: config.campaigns.maxAudience
      };
    }
    if (Object.values(config.network).some((service) => service.enable)) {
      bot.plugins.push(require('./network'));
      bot.network = {
        sensemaker: Object.assign({}, config.network.sensemaker, { token: secrets['network.sensemaker.token'] || '' }),
        hub: config.network.hub,
        fetch: this.settings.fetch
      };
    }
    return bot;
  }

  /** Turn on the operator's plugins. One that does not load is reported and left out. */
  async _usePlugins (doorman) {
    const available = this.listPlugins();
    for (const name of this.config.plugins) {
      const plugin = available.find((entry) => entry.name === name);
      if (!plugin) {
        this.log('warning', `Plugin "${name}" is not in ${path.join(this.home, 'plugins')}.`);
        continue;
      }
      try {
        // Read the file again, so a restart picks up an edit.
        delete require.cache[require.resolve(plugin.file)];
        const Handler = require(plugin.file);
        if (typeof Handler !== 'function') throw new Error('it must export a class');
        const proto = Handler.prototype || {};
        if (typeof proto.start === 'function' && typeof proto.on !== 'function') throw new Error('its class must extend EventEmitter');
        const id = (Handler.pluginName || Handler.name || name).toLowerCase();
        if (doorman.plugins[id]) throw new Error(`"${id}" is already the name of another plugin`);
        doorman.use(Handler, {});
        await doorman.started(id);
      } catch (error) {
        this.log('error', `Plugin "${name}" was left out: ${errorMessage(error)}`);
      }
    }
  }

  /** Plugin files the operator put in `<home>/plugins`. */
  listPlugins () {
    let names = [];
    try {
      names = fs.readdirSync(path.join(this.home, 'plugins'));
    } catch (error) {
      if (error.code !== 'ENOENT') this.log('error', `Plugins: ${errorMessage(error)}`);
    }
    return names.filter((name) => /^[A-Za-z0-9_-]{1,64}\.js$/.test(name)).sort()
      .map((name) => ({ name: name.slice(0, -3), file: path.join(this.home, 'plugins', name) }));
  }

  _discordClient () {
    const adapter = this.doorman && this.doorman.services.discord;
    const client = adapter && adapter.client && adapter.client.client;
    return adapter && adapter.isReady && client ? client : null;
  }

  // ### Status and log

  /** Console status without errors or settings: anyone on this computer may read it. */
  status () {
    const base = this.doorman
      ? this.doorman.status()
      : { trigger: this.config.trigger, startedAt: null, services: [], plugins: [], triggers: [], commands: [], counts: {} };
    return Object.assign(base, { name: this.config.name, phase: this.phase });
  }

  /** Hide secrets in text that is kept or shown. */
  clean (value) {
    let text = this._redact(value);
    for (const secret of Object.values(this.secrets)) {
      if (secret && secret.length >= 6) text = text.split(secret).join('[redacted]');
    }
    if (this.token) text = text.split(this.token).join('[redacted]');
    return text.slice(0, MAX_LOG_TEXT);
  }

  log (level, message) {
    const entry = { id: ++this._logId, at: new Date().toISOString(), level, text: this.clean(message) };
    this._logs.push(entry);
    if (this._logs.length > MAX_LOG) this._logs.shift();
    console[level === 'error' ? 'error' : 'log'](`[DOORMAN:MANAGER] ${entry.text}`);
    this.broadcast({ kind: 'log', level });
    return entry;
  }

  /** Tell open pages something changed. Carries no log text: the socket needs no token. */
  broadcast (object) {
    if (!this.http || !this.http.wss) return;
    try {
      const Message = require('@fabric/core/types/message');
      this.http.broadcast(Message.fromVector(['GenericMessage', JSON.stringify({ type: 'DoormanEvent', object })]));
    } catch (error) {
      console.error('[DOORMAN:MANAGER] broadcast:', errorMessage(error));
    }
  }

  /** Everything the pages show, for someone holding the admin token. */
  instance () {
    const status = this.status();
    const meta = (this.doorman && this.doorman._state.content.services) || {};
    return {
      home: this.home,
      port: this.port,
      phase: this.phase,
      problem: this.problem,
      secretsSealed: this.secretStore.sealed,
      settings: this.config,
      secrets: Object.fromEntries(SECRETS.map((name) => [name, !!this.secrets[name]])),
      platforms: PLATFORMS.map((platform) => {
        const live = status.services.find((service) => service.name === platform.id);
        const error = meta[platform.id] && meta[platform.id].error;
        let state = 'off';
        if (this.config.platforms[platform.id].enable) state = 'stopped';
        if (live) state = live.ready ? 'connected' : (error ? 'failed' : 'connecting');
        return Object.assign({}, platform, { state, error: error ? this.clean(error) : null });
      }),
      networkServices: networkServices.listNetworkServices().services,
      plugins: this.listPlugins().map((plugin) => ({ name: plugin.name, enabled: this.config.plugins.includes(plugin.name) })),
      commands: this.doorman ? this.doorman.commandDefinitions() : [],
      status
    };
  }

  // ### Changes

  /**
   * Save settings and secrets, then restart a running bot so they apply.
   * @param {Object} change
   * @param {Object} [change.settings] Partial settings.
   * @param {Object} [change.secrets] `{ '<name>': value }`; '' or null removes one.
   * @returns {Promise<Object>} `{ restarted, notes }`
   */
  async update ({ settings = {}, secrets = {} } = {}) {
    const restarted = await this._serial(async () => {
      const next = changeSettings(this.config, settings);
      const nextSecrets = Object.assign({}, this.secrets);
      const notes = [];

      for (const [name, value] of Object.entries(secrets || {})) {
        if (!SECRETS.includes(name)) throw httpError(400, `Unknown secret: ${name.slice(0, 80)}`);
        const text = String(value == null ? '' : value).trim();
        if (text.length > MAX_SECRET) throw httpError(400, 'That token is too long.');
        if (text) nextSecrets[name] = text;
        else delete nextSecrets[name];
      }

      // A token belongs to the address it was entered for: never send it to another one.
      const moved = [
        ['network.sensemaker.token', this.config.network.sensemaker.origin, next.network.sensemaker.origin, 'Sensemaker'],
        ['matrix.token', this.config.platforms.matrix.authority, next.platforms.matrix.authority, 'Matrix']
      ];
      for (const [name, before, after, label] of moved) {
        if (before === after || !this.secrets[name] || (secrets && secrets[name])) continue;
        delete nextSecrets[name];
        notes.push(`The ${label} token was removed because its address changed. Enter one for the new address.`);
      }

      for (const platform of PLATFORMS) {
        if (!next.platforms[platform.id].enable) continue;
        const missing = missingFields(next, nextSecrets, platform.id);
        if (missing.length) throw httpError(400, `${platform.name} needs: ${missing.join(', ')}.`);
      }

      if (next.platforms.fabric.enable && !nextSecrets['fabric.key']) nextSecrets['fabric.key'] = this._createFabricKey();
      if (JSON.stringify(nextSecrets) !== JSON.stringify(this.secrets)) {
        await this.secretStore.save(nextSecrets);
        this.secrets = nextSecrets;
      }
      writePrivate(path.join(this.home, 'settings.json'), `${JSON.stringify(next, null, 2)}\n`);
      if (next.port !== this.config.port) notes.push('The new port is used the next time Doorman opens.');
      this.config = next;

      const running = !!this.doorman;
      if (running) {
        await this._stopBot();
        // The settings are saved; a failed start shows as the instance's problem.
        await this._startBot().catch(() => {});
      }
      return { restarted: running, notes };
    });
    this.broadcast({ kind: 'settings' });
    return restarted;
  }

  /** This bot's own identity on the Fabric network; the operator's wallet is never used. */
  _createFabricKey () {
    const Key = require('@fabric/core/types/key');
    return new Key().xprv;
  }

  // ### HTTP

  _authorized (req) {
    const match = /^Bearer\s+(\S+)$/i.exec(String((req.headers && req.headers.authorization) || ''));
    return !!(match && this.token && safeEqual(match[1], this.token));
  }

  /**
   * The management API. `GET /services/manager` says whether setup is done;
   * everything below it needs the admin token.
   * @returns {Function} `(req, res, next)`
   */
  middleware () {
    return (req, res, next) => {
      const { pathname, searchParams } = new URL(req.originalUrl || req.url, 'http://localhost');
      if (pathname !== BASE && !pathname.startsWith(`${BASE}/`)) return next();
      const route = pathname.slice(BASE.length).replace(/\/+$/, '');
      const method = String(req.method || 'GET').toUpperCase();
      if (!route && method === 'GET') {
        return sendJson(res, 200, { service: 'doorman-manager', name: this.config.name, configured: this.config.configured, phase: this.phase });
      }
      if (!this._authorized(req)) return sendJson(res, 401, { error: 'Enter the admin token to manage this bot.' });
      Promise.resolve().then(() => this._handle(method, route, req.body || {}, searchParams)).then((body) => {
        if (body === undefined) return sendJson(res, 404, { error: 'Not found' });
        sendJson(res, 200, body);
      }).catch((error) => {
        if (!error.status) this.log('error', `${method} ${route}: ${errorMessage(error)}`);
        sendJson(res, error.status || 500, { error: error.status ? this.clean(errorMessage(error)) : 'Something went wrong. The log says more.' });
      });
    };
  }

  async _handle (method, route, body, query) {
    const key = `${method} ${route}`;
    switch (key) {
      case 'GET /instance': return this.instance();
      case 'PUT /settings': return Object.assign(await this.update(body), { instance: this.instance() });
      case 'POST /start': await this.startBot().catch((error) => { throw httpError(409, errorMessage(error)); }); return this.instance();
      case 'POST /stop': await this.stopBot(); return this.instance();
      case 'POST /restart': await this.restartBot().catch((error) => { throw httpError(409, errorMessage(error)); }); return this.instance();
      case 'GET /logs': {
        const after = Number(query.get('after')) || 0;
        return { entries: this._logs.filter((entry) => entry.id > after) };
      }
      case 'GET /discord/servers': return { connected: !!this._discordClient(), servers: discordServers(this._discordClient()) };
      case 'POST /network/discover': return this._discover(body);
      case 'GET /network/sensemaker/agents': return {
        agents: await networkServices.listSensemakerAgents({
          origin: this.config.network.sensemaker.origin,
          token: this.secrets['network.sensemaker.token'],
          fetch: this.settings.fetch || undefined
        })
      };
    }
    let match = /^POST \/network\/([a-z]+)\/test$/.exec(key);
    if (match) return this._testNetworkService(match[1], body);
    match = /^POST \/scripts\/([a-z0-9_.-]+)\/begin$/.exec(key);
    if (match) return this._beginScript(match[1], body);
    return undefined;
  }

  async _discover (body) {
    const origin = networkServices.normalizeServiceOrigin(body.origin || this.config.network.hub.origin);
    return { origin, services: await networkServices.discoverNetworkServices({ origin, fetch: this.settings.fetch || undefined }) };
  }

  /** Test what is in the form; the saved token goes only to the saved address. */
  async _testNetworkService (id, body) {
    if (!networkServices.networkService(id)) return undefined;
    const saved = this.config.network[id];
    const origin = networkServices.normalizeServiceOrigin(body.origin || saved.origin);
    const token = body.token || (origin === saved.origin ? this.secrets[`network.${id}.token`] : '') || '';
    return networkServices.testNetworkService(id, { origin, token, fetch: this.settings.fetch || undefined });
  }

  async _beginScript (id, body) {
    const scripts = this.doorman && this.doorman.plugins.scripts;
    if (!scripts) throw httpError(409, 'Start the bot with scripts turned on first.');
    const user = String(body.user || '').trim();
    if (!/^[a-z0-9_-]+\/users\/[^/\s]+$/.test(user)) throw httpError(400, 'Enter who to message, like discord/users/123456789012345678.');
    try {
      return await scripts.begin(id, { user, name: body.name || null });
    } catch (error) {
      throw error.status ? error : httpError(502, `Could not message them: ${errorMessage(error)}`);
    }
  }
}

module.exports = Manager;
