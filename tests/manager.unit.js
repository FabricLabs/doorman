'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const Doorman = require('../services/doorman');
const Manager = require('../services/manager');

describe('services/manager', function () {
  this.timeout(30000);
  const originalLog = console.log;
  const originalError = console.error;
  let home;
  let manager;

  async function boot (settings = {}) {
    manager = new Manager(Object.assign({ home, port: 0 }, settings));
    await manager.start();
    return manager;
  }

  // `fetch` cannot set Host.
  function request (method, route, { body, token = manager.token, headers = {} } = {}) {
    return new Promise((resolve, reject) => {
      const data = body ? JSON.stringify(body) : null;
      const req = http.request({
        host: '127.0.0.1',
        port: manager.port,
        method,
        path: route,
        headers: Object.assign({ Accept: 'application/json' }, token ? { Authorization: `Bearer ${token}` } : {}, data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}, headers)
      }, (res) => {
        let text = '';
        res.on('data', (chunk) => { text += chunk; });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(text); } catch (_) { /* a page */ }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      });
      req.on('error', reject);
      req.end(data);
    });
  }
  const save = (settings, secrets) => request('PUT', '/services/manager/settings', { body: { settings, secrets } });

  beforeEach(function () {
    console.log = () => {};
    console.error = () => {};
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'doorman-manager-'));
  });
  afterEach(async function () {
    if (manager) await manager.stop();
    manager = null;
    console.log = originalLog;
    console.error = originalError;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('needs the token, except for the setup probe', async function () {
    await boot();
    const probe = await request('GET', '/services/manager', { token: null });
    assert.deepStrictEqual(probe.json, { service: 'doorman-manager', name: 'Doorman', configured: false, phase: 'stopped' });
    for (const [method, route] of [['GET', 'instance'], ['PUT', 'settings'], ['POST', 'start'], ['GET', 'logs'], ['POST', 'network/hub/test']]) {
      assert.strictEqual((await request(method, `/services/manager/${route}`, { token: null })).status, 401, route);
      assert.strictEqual((await request(method, `/services/manager/${route}`, { token: 'wrong' })).status, 401, route);
    }
    assert.strictEqual((await request('GET', '/services/manager/nothing')).status, 404);
    assert.strictEqual((await request('GET', '/services/manager', { headers: { Host: 'evil.example' } })).status, 421);
    const page = await request('GET', '/platforms', { headers: { Accept: 'text/html' } });
    assert.strictEqual(page.status, 200);
    assert.ok(page.headers['content-security-policy'].includes("script-src 'self'"));
    assert.strictEqual(page.headers['access-control-allow-origin'], undefined);
  });

  it('saves, starts, answers commands, and restarts for a change', async function () {
    await boot();
    assert.strictEqual((await save({ configured: true, triggers: { rules: 'Be kind' } })).json.restarted, false);
    assert.strictEqual((await request('POST', '/services/manager/start')).json.phase, 'running');
    assert.strictEqual(await manager.doorman.parse({ actor: 'x/users/1', target: 'x/channels/1', object: '!rules' }), 'Be kind');
    const first = manager.doorman;
    assert.strictEqual((await save({ triggers: { rules: 'Be kinder' } })).json.restarted, true);
    assert.notStrictEqual(manager.doorman, first);
    assert.strictEqual((await request('POST', '/services/manager/stop')).json.phase, 'stopped');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(home, 'settings.json')).mode & 0o777, 0o600);
  });

  it('never returns a secret, and drops one whose address changes', async function () {
    await boot();
    const secret = 'sm-secret-value';
    let answer = await save({}, { 'network.sensemaker.token': secret });
    assert.strictEqual(answer.json.instance.secrets['network.sensemaker.token'], true);
    assert.ok(!answer.text.includes(secret));
    manager.log('error', `failed with ${secret}`);
    assert.ok(!(await request('GET', '/services/manager/logs')).text.includes(secret));
    assert.ok(!fs.readFileSync(path.join(home, 'settings.json'), 'utf8').includes(secret));
    answer = await save({ network: { sensemaker: { origin: 'https://other.example' } } });
    assert.strictEqual(answer.json.instance.secrets['network.sensemaker.token'], false);
    assert.strictEqual(answer.json.notes.length, 1);
  });

  it('does not send a saved token to an address being tried', async function () {
    const seen = [];
    await boot({
      fetch: async (url, options) => {
        seen.push({ url: String(url), headers: JSON.stringify(options.headers || {}) });
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      }
    });
    await save({}, { 'network.sensemaker.token': 'saved-token' });
    await request('POST', '/services/manager/network/sensemaker/test', { body: { origin: 'https://other.example' } });
    assert.ok(seen.length);
    assert.ok(seen.every((entry) => !entry.headers.includes('saved-token')));
  });

  it('refuses a platform without its token, and changes nothing', async function () {
    await boot();
    const answer = await save({ name: 'Other', platforms: { discord: { enable: true } } });
    assert.strictEqual(answer.status, 400);
    assert.strictEqual(answer.json.error, 'Discord needs: Bot token.');
    assert.strictEqual(manager.config.name, 'Doorman');
  });

  it('leaves out a broken plugin and runs the rest', async function () {
    fs.mkdirSync(path.join(home, 'plugins'));
    fs.writeFileSync(path.join(home, 'plugins', 'broken.js'), 'throw new Error("boom");');
    fs.writeFileSync(path.join(home, 'plugins', 'dice.js'), `
      module.exports = class Dice extends require('events') {
        constructor () { super(); this.triggers = { roll: { name: 'roll', value: () => '4' } }; }
        trust () { return this; } async start () { return this; } async stop () { return this; }
      };`);
    await boot();
    await save({ plugins: ['broken', 'dice', 'missing'] });
    assert.strictEqual((await request('POST', '/services/manager/start')).json.phase, 'running');
    assert.strictEqual(await manager.doorman.parse({ actor: 'x/users/1', target: 'x/channels/1', object: '!roll' }), '4');
    const { entries } = (await request('GET', '/services/manager/logs')).json;
    assert.ok(entries.some((entry) => /"broken" was left out: boom/.test(entry.text)));
    assert.ok(entries.some((entry) => /"missing" is not in/.test(entry.text)));
  });

  it('opens scripts and campaigns with the same token', async function () {
    await boot();
    await save({ campaigns: { enable: true } });
    await request('POST', '/services/manager/start');
    assert.notStrictEqual((await request('GET', '/services/doorman/campaigns', { token: null })).status, 200);
    const created = await request('POST', '/services/doorman/campaigns', { body: { content: { type: 'message', text: 'Hi' } } });
    assert.strictEqual(created.status, 200, created.text);
    const sent = await request('POST', `/services/doorman/campaigns/${created.json.id}/schedule`, { body: {} });
    assert.strictEqual(sent.status, 409, 'nothing goes out without a preview');
    const preview = await request('POST', `/services/doorman/campaigns/${created.json.id}/preview`, { body: {} });
    assert.ok(/List server members/.test(preview.json.error));
  });

  it('starts a configured bot by itself, and moves off a taken port only when asked', async function () {
    fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ configured: true }));
    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const { port } = blocker.address();
    try {
      const refused = new Manager({ home, port });
      await assert.rejects(refused.start(), /is in use/);
      await boot({ port, anyPort: true });
      assert.notStrictEqual(manager.port, port);
      assert.strictEqual(manager.phase, 'running');
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });

  it('reports damaged settings instead of replacing them', async function () {
    fs.writeFileSync(path.join(home, 'settings.json'), '{oops');
    await assert.rejects(new Manager({ home, port: 0 }).start(), /not valid JSON/);
    assert.strictEqual(fs.readFileSync(path.join(home, 'settings.json'), 'utf8'), '{oops');
  });
});

describe('Doorman adapter failures', function () {
  it('keeps the reason and clears it once ready', async function () {
    const EventEmitter = require('events');
    const doorman = new Doorman({ http: false, local: false, services: [], plugins: [], triggers: {} });
    const errors = [];
    doorman.on('error', (error) => errors.push(String(error)));
    const adapter = Object.assign(new EventEmitter(), { connect: async () => { throw new Error('bad token'); } });
    doorman.enable('fake', adapter);
    await new Promise(setImmediate);
    assert.ok(/bad token/.test(doorman._state.content.services.fake.error));
    assert.ok(!JSON.stringify(doorman.status()).includes('bad token'));
    assert.strictEqual(errors.length, 1);
    adapter.emit('ready');
    assert.strictEqual(doorman._state.content.services.fake.error, null);
  });

  it('reports a Slack message it cannot send', async function () {
    const Slack = require('../services/slack');
    const slack = new Slack({});
    const errors = [];
    slack.on('error', (...parts) => errors.push(parts.join(' ')));
    await slack.send('C1', 'hi');
    await slack.disconnect();
    assert.strictEqual(errors.length, 1);
  });
});
