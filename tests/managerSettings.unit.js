'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { changeSettings, missingFields, normalizeSettings } = require('../functions/managerSettings');

describe('functions/managerSettings', function () {
  it('fills defaults and drops unknown keys', function () {
    const settings = normalizeSettings({ name: ' Bot ', surprise: true });
    assert.strictEqual(settings.name, 'Bot');
    assert.strictEqual(settings.surprise, undefined);
    assert.strictEqual(settings.configured, false);
    assert.strictEqual(settings.platforms.discord.enable, false);
    assert.strictEqual(settings.network.sensemaker.enable, false);
    assert.deepStrictEqual(normalizeSettings(settings), settings);
  });

  it('refuses bad values with a 400', function () {
    const bad = [
      { name: '' },
      { trigger: '/' },
      { trigger: 'ab' },
      { port: 80 },
      { triggers: { help: 'x' } },
      { triggers: { 'Two Words': 'x' } },
      { triggers: { empty: ' ' } },
      { plugins: ['../evil'] },
      { campaigns: { maxAudience: 0 } },
      { platforms: { discord: { guildId: 'my server' } } },
      { platforms: { fabric: { peers: ['not a peer'] } } },
      { platforms: { matrix: { authority: 'http://example.com' } } },
      { network: { sensemaker: { origin: 'http://example.com' } } }
    ];
    for (const input of bad) {
      assert.throws(() => normalizeSettings(input), (error) => error.status === 400, JSON.stringify(input));
    }
  });

  it('merges platforms and replaces the command map', function () {
    const first = normalizeSettings({ triggers: { a: '1', b: '2' }, platforms: { matrix: { user: '@a:b' } } });
    const next = changeSettings(first, { triggers: { b: '3' }, platforms: { matrix: { mirror: true } } });
    assert.deepStrictEqual(next.triggers, { b: '3' });
    assert.strictEqual(next.platforms.matrix.user, '@a:b');
    assert.strictEqual(next.platforms.matrix.mirror, true);
  });

  it('names what a platform still needs', function () {
    const settings = normalizeSettings({});
    assert.deepStrictEqual(missingFields(settings, {}, 'matrix'), ['Homeserver', 'User ID', 'Access token']);
    assert.deepStrictEqual(missingFields(settings, { 'discord.token': 'x' }, 'discord'), []);
  });
});

describe('functions/networkServices.local', function () {
  it('matches the installed Hub once it has the module', function () {
    const root = path.resolve(path.dirname(require.resolve('@fabric/hub')), '..');
    const file = path.join(root, 'functions', 'networkServices.js');
    if (!fs.existsSync(file)) return this.skip();
    const code = (name) => fs.readFileSync(name, 'utf8').replace(/^[\s\S]*?\*\/\n/, '');
    assert.strictEqual(code(require.resolve('../functions/networkServices.local')), code(file), 'copy it from Hub again, or delete the local copy');
  });
});
