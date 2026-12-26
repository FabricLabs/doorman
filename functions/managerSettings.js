'use strict';

/**
 * @fileoverview What an operator can configure on a managed Doorman (`services/manager.js`):
 * the platform catalog the UI draws its forms from, defaults, and validation. Secrets are named
 * here but never part of the settings object.
 */

const networkServices = require('./networkServices');
const fabricDefaults = require('../settings/fabric');

const DEFAULT_PORT = 4445;
const COMMAND_NAME = /^[a-z0-9_-]{1,32}$/;
const PLUGIN_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const SNOWFLAKE = /^\d{15,22}$/;
const PEER = /^([0-9a-fA-F]{64,66}@)?[A-Za-z0-9.\-[\]:]+:\d{1,5}$/;
const MAX_TRIGGERS = 100;
const MAX_RESPONSE = 1900;

const PLATFORMS = [
  {
    id: 'discord',
    name: 'Discord',
    icon: 'discord',
    description: 'Chat, slash commands, voice presence, and direct messages.',
    help: 'https://discord.com/developers/applications',
    helpLabel: 'Discord Developer Portal',
    fields: [
      { name: 'token', type: 'secret', label: 'Bot token', required: true },
      { name: 'guildId', type: 'text', label: 'Home server ID', help: 'Optional. Names people use on this server win over their names elsewhere.' },
      { name: 'messageContent', type: 'boolean', label: 'Read messages in servers', help: 'Needed for !commands in server channels. Turn on Message Content Intent in the Developer Portal first, or the bot cannot connect.' },
      { name: 'members', type: 'boolean', label: 'List server members', help: 'Needed to send campaigns. Turn on Server Members Intent in the Developer Portal first, or the bot cannot connect.' }
    ]
  },
  {
    id: 'slack',
    name: 'Slack',
    icon: 'slack',
    description: 'Chat in the channels the bot is invited to.',
    help: 'https://api.slack.com/apps',
    helpLabel: 'Slack apps',
    fields: [
      { name: 'token', type: 'secret', label: 'Bot token', required: true, help: 'From a Slack app that may use the RTM API.' },
      { name: 'mirror', type: 'boolean', label: 'Load all users and channels when connecting' }
    ]
  },
  {
    id: 'matrix',
    name: 'Matrix',
    icon: 'hashtag',
    description: 'Chat in the rooms the account has joined.',
    fields: [
      { name: 'authority', type: 'url', label: 'Homeserver', required: true, placeholder: 'https://matrix.org' },
      { name: 'user', type: 'text', label: 'User ID', required: true, placeholder: '@doorman:matrix.org' },
      { name: 'token', type: 'secret', label: 'Access token', required: true },
      { name: 'mirror', type: 'boolean', label: 'Load all users and rooms when connecting' }
    ]
  },
  {
    id: 'fabric',
    name: 'Fabric',
    icon: 'sitemap',
    description: 'The public Fabric chat. Every peer can read it.',
    fields: [
      { name: 'peers', type: 'list', label: 'Peers', help: 'One per line, as host:port or pubkey@host:port.' },
      { name: 'listen', type: 'boolean', label: 'Accept connections from other peers' },
      { name: 'port', type: 'number', label: 'Listening port', help: 'A Hub on this computer uses 7777.' }
    ]
  }
];

const DEFAULTS = {
  version: 1,
  configured: false,
  name: 'Doorman',
  trigger: '!',
  autoStart: true,
  port: DEFAULT_PORT,
  platforms: {
    discord: { enable: false, guildId: '', messageContent: false, members: false },
    slack: { enable: false, mirror: false },
    matrix: { enable: false, authority: '', user: '', mirror: false },
    fabric: { enable: false, peers: fabricDefaults.peers.slice(), listen: false, port: 7787 }
  },
  plugins: [],
  triggers: {},
  scripts: { enable: true },
  campaigns: { enable: false, maxAudience: 500 },
  network: {}
};

/** Names of every secret, as `<section>.<field>`. `fabric.key` is generated, never entered. */
const SECRETS = PLATFORMS
  .flatMap((platform) => platform.fields.filter((field) => field.type === 'secret').map((field) => `${platform.id}.${field.name}`))
  .concat(networkServices.NETWORK_SERVICES.flatMap((service) => service.options
    .filter((option) => option.type === 'secret')
    .map((option) => `network.${service.id}.${option.name}`)));

function fail (message) {
  throw Object.assign(new Error(message), { status: 400 });
}

function plain (value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function text (value, label, max = 200) {
  const out = String(value == null ? '' : value).trim();
  if (out.length > max) fail(`${label} is too long.`);
  return out;
}

function port (value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1024 || number > 65535) fail(`${label} must be a number from 1024 to 65535.`);
  return number;
}

function normalizeField (platform, field, value) {
  const label = `${platform.name}: ${field.label}`;
  switch (field.type) {
    case 'boolean': return value === true;
    case 'number': return port(value, label);
    case 'url': return text(value, label) ? networkServices.normalizeServiceOrigin(value) : '';
    case 'list': {
      if (!Array.isArray(value)) fail(`${label} must be a list.`);
      const list = [...new Set(value.map((entry) => String(entry).trim()).filter(Boolean))];
      if (list.length > 50) fail(`${label} takes at most 50 entries.`);
      for (const entry of list) if (!PEER.test(entry)) fail(`Not a peer address: ${entry.slice(0, 80)}`);
      return list;
    }
    default: return text(value, label);
  }
}

function normalizeTriggers (value) {
  const entries = Object.entries(plain(value));
  if (entries.length > MAX_TRIGGERS) fail(`At most ${MAX_TRIGGERS} commands.`);
  const out = {};
  for (const [rawName, rawValue] of entries) {
    const name = rawName.trim();
    if (!COMMAND_NAME.test(name)) fail(`"${name.slice(0, 40)}" is not a command name. Use lowercase letters, digits, "-" and "_".`);
    if (name === 'help') fail('"help" is built in. Choose another name.');
    const response = text(rawValue, `The reply to "${name}"`, MAX_RESPONSE);
    if (!response) fail(`Write a reply for "${name}".`);
    // A normal assignment to `__proto__` would not create an entry.
    Object.defineProperty(out, name, { value: response, enumerable: true, configurable: true, writable: true });
  }
  return out;
}

/**
 * Validate settings and fill in defaults. Unknown keys are dropped.
 * @param {Object} [input]
 * @returns {Object}
 */
function normalizeSettings (input = {}) {
  const source = Object.assign({}, DEFAULTS, plain(input));
  const name = text(source.name, 'Name', 80);
  if (!name) fail('Give the bot a name.');
  const trigger = String(source.trigger || '');
  if (!/^[!-.:-@[-`{-~]$/.test(trigger)) fail('The command prefix must be one symbol, like "!".');

  const platforms = {};
  for (const platform of PLATFORMS) {
    const given = Object.assign({}, DEFAULTS.platforms[platform.id], plain(plain(source.platforms)[platform.id]));
    const out = platforms[platform.id] = { enable: given.enable === true };
    for (const field of platform.fields) {
      if (field.type !== 'secret') out[field.name] = normalizeField(platform, field, given[field.name]);
    }
  }
  if (platforms.discord.guildId && !SNOWFLAKE.test(platforms.discord.guildId)) fail('The home server ID is a long number. Copy it from Discord with Developer Mode on.');

  const plugins = Array.isArray(source.plugins) ? [...new Set(source.plugins.map(String))] : fail('Plugins must be a list.');
  for (const plugin of plugins) if (!PLUGIN_NAME.test(plugin)) fail(`Not a plugin name: ${plugin.slice(0, 80)}`);

  const maxAudience = Number(plain(source.campaigns).maxAudience === undefined ? DEFAULTS.campaigns.maxAudience : source.campaigns.maxAudience);
  if (!Number.isInteger(maxAudience) || maxAudience < 1 || maxAudience > 10000) fail('The most people a campaign may reach must be from 1 to 10000.');

  const network = {};
  for (const service of networkServices.NETWORK_SERVICES) {
    network[service.id] = networkServices.normalizeNetworkServiceConfig(service.id, plain(source.network)[service.id]);
  }

  return {
    version: 1,
    configured: source.configured === true,
    name,
    trigger,
    autoStart: source.autoStart !== false,
    port: port(source.port, 'Port'),
    platforms,
    plugins,
    triggers: normalizeTriggers(source.triggers),
    scripts: { enable: plain(source.scripts).enable !== false },
    campaigns: { enable: plain(source.campaigns).enable === true, maxAudience },
    network
  };
}

/**
 * Apply a change: objects merge one level at a time; lists and the command
 * map (`triggers`) replace what was there.
 * @param {Object} current Normalized settings.
 * @param {Object} change
 * @returns {Object} Normalized settings.
 */
function changeSettings (current, change) {
  const patch = plain(change);
  const next = Object.assign({}, current, patch);
  for (const section of ['platforms', 'network']) {
    if (!patch[section]) continue;
    next[section] = Object.assign({}, current[section]);
    for (const [id, value] of Object.entries(plain(patch[section]))) {
      next[section][id] = Object.assign({}, current[section][id], plain(value));
    }
  }
  for (const section of ['scripts', 'campaigns']) {
    if (patch[section]) next[section] = Object.assign({}, current[section], plain(patch[section]));
  }
  return normalizeSettings(next);
}

/**
 * What an enabled platform still lacks.
 * @param {Object} settings Normalized settings.
 * @param {Object} secrets
 * @param {string} id
 * @returns {string[]} Field labels.
 */
function missingFields (settings, secrets, id) {
  const platform = PLATFORMS.find((entry) => entry.id === id);
  return platform.fields.filter((field) => {
    if (!field.required) return false;
    return field.type === 'secret' ? !secrets[`${id}.${field.name}`] : !settings.platforms[id][field.name];
  }).map((field) => field.label);
}

module.exports = {
  DEFAULTS,
  DEFAULT_PORT,
  PLATFORMS,
  SECRETS,
  changeSettings,
  missingFields,
  normalizeSettings
};
