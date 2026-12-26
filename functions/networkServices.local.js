'use strict';

/**
 * @fileoverview Copy of `@fabric/hub/functions/networkServices`, used until the installed Hub has
 * it (see `functions/networkServices.js`). Change it in Hub, then copy it here.
 *
 * Network services: HTTP services on the Fabric network that an application (a
 * Doorman bot, a site, another Hub) can turn on and configure. The Hub lists the ones it
 * recommends at `GET /services/network`; an application reads that list, lets its operator
 * configure each service, and calls it with the client functions here.
 *
 * Framework-free: only `fetch`, `URL`, and `AbortController`, so it runs in Node and browsers.
 * A listing never carries secrets, and a listed origin is a suggestion: applications ask their
 * operator before using one, and never send it a token saved for another origin.
 */

const SENSEMAKER_ORIGIN = 'https://sensemaker.io';
const HUB_ORIGIN = 'https://hub.fabric.pub';
const NETWORK_SERVICES_PATH = '/services/network';
const DEFAULT_TIMEOUT_MS = 45000;
const PROBE_TIMEOUT_MS = 10000;
const MAX_TIMEOUT_MS = 120000;
const MAX_PROMPT_LENGTH = 4000;
const MAX_RESPONSE_BYTES = 1024 * 1024;

/** AURA, the assistant on the public Sensemaker. */
const DEFAULT_SENSEMAKER_AGENT = '76133c0234b2f7d658506b797e0f3b761da7acc95de888b8bbdc65da52e5d73a';

/**
 * Every service this module can describe and call. `options` is what an operator configures;
 * an option of type `secret` is write-only and never listed with a value.
 */
const NETWORK_SERVICES = Object.freeze([
  Object.freeze({
    id: 'sensemaker',
    name: 'Sensemaker',
    kind: 'agent',
    description: 'Ask an AI agent and get its answer.',
    origin: SENSEMAKER_ORIGIN,
    capabilities: Object.freeze(['ask', 'agents']),
    options: Object.freeze([
      Object.freeze({ name: 'origin', type: 'url', label: 'Address', default: SENSEMAKER_ORIGIN }),
      Object.freeze({ name: 'agent', type: 'text', label: 'Agent', default: DEFAULT_SENSEMAKER_AGENT }),
      Object.freeze({ name: 'token', type: 'secret', label: 'API token', default: '' }),
      Object.freeze({ name: 'timeoutMs', type: 'number', label: 'Answer time limit (ms)', default: DEFAULT_TIMEOUT_MS, minimum: 1000, maximum: MAX_TIMEOUT_MS })
    ])
  }),
  Object.freeze({
    id: 'hub',
    name: 'Fabric Hub',
    kind: 'hub',
    description: 'Report the status of a Fabric Hub: peers and Bitcoin.',
    origin: HUB_ORIGIN,
    capabilities: Object.freeze(['status', 'discover']),
    options: Object.freeze([
      Object.freeze({ name: 'origin', type: 'url', label: 'Address', default: HUB_ORIGIN })
    ])
  })
]);

/** @private */
function fail (message, status, extra) {
  return Object.assign(new Error(message), { status }, extra || {});
}

/**
 * @param {string} id
 * @returns {Object|null}
 */
function networkService (id) {
  return NETWORK_SERVICES.find((service) => service.id === String(id || '')) || null;
}

/**
 * Hosts that may be reached over plain http: this machine and private networks.
 * @param {string} hostname
 * @returns {boolean}
 */
function isLocalHostname (hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1') return true;
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return false;
  const [a, b] = parts.map(Number);
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/**
 * Bare origin of a service address. https anywhere; http only on this machine or a private
 * network, because prompts and tokens travel over it.
 * @param {string} value
 * @returns {string}
 */
function normalizeServiceOrigin (value) {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch (_) {
    throw fail('Enter a full address, like https://sensemaker.io.', 400);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw fail('The address must start with https://.', 400);
  if (url.username || url.password) throw fail('The address must not contain a username or password.', 400);
  if (url.protocol === 'http:' && !isLocalHostname(url.hostname)) {
    throw fail('Use https:// (http:// works only on this computer or a private network).', 400);
  }
  return url.origin;
}

/**
 * Validate an operator's configuration of one service. Secrets are not accepted here: an
 * application stores them apart from its settings.
 * @param {string} id
 * @param {Object} [input]
 * @returns {Object} `{ enable, <option>: value }` with defaults filled in
 */
function normalizeNetworkServiceConfig (id, input = {}) {
  const service = networkService(id);
  if (!service) throw fail(`Unknown network service: ${id}`, 400);
  const source = input && typeof input === 'object' ? input : {};
  const out = { enable: source.enable === true };
  for (const option of service.options) {
    if (option.type === 'secret') continue;
    const given = source[option.name];
    const value = given == null || given === '' ? option.default : given;
    if (option.type === 'url') {
      out[option.name] = normalizeServiceOrigin(value);
    } else if (option.type === 'number') {
      const number = Number(value);
      if (!Number.isInteger(number) || number < option.minimum || number > option.maximum) {
        throw fail(`${option.label} must be a whole number from ${option.minimum} to ${option.maximum}.`, 400);
      }
      out[option.name] = number;
    } else {
      const text = String(value).trim();
      if (text.length > 200) throw fail(`${option.label} is too long.`, 400);
      out[option.name] = text;
    }
  }
  return out;
}

/**
 * What a Hub lists at `GET /services/network`. `overrides[id]` may set another `origin` or
 * `enable: false` to leave a service out; one with an unusable origin is left out too.
 * @param {Object} [overrides]
 * @returns {Object} `{ type, services }`
 */
function listNetworkServices (overrides = {}) {
  const services = [];
  for (const service of NETWORK_SERVICES) {
    const override = (overrides && overrides[service.id]) || {};
    if (override.enable === false) continue;
    let origin;
    try {
      origin = normalizeServiceOrigin(override.origin || service.origin);
    } catch (_) {
      continue;
    }
    services.push({
      id: service.id,
      name: service.name,
      kind: service.kind,
      description: service.description,
      origin,
      capabilities: service.capabilities.slice(),
      options: service.options.map((option) => Object.assign({}, option, option.name === 'origin' ? { default: origin } : {}))
    });
  }
  return { type: 'NetworkServices', services };
}

/** @private */
async function readLimited (response) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) throw fail('The answer was too large.', 502);
    return text;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      reader.cancel().catch(() => {});
      throw fail('The answer was too large.', 502);
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/**
 * One JSON request to a service. Redirects are refused, so a token or prompt never follows one.
 * @private
 */
async function requestJson (origin, path, opts = {}) {
  const base = normalizeServiceOrigin(origin);
  const fetchImpl = opts.fetch || globalThis.fetch;
  const headers = { Accept: 'application/json' };
  if (opts.body) headers['Content-Type'] = 'application/json';
  const token = String(opts.token || '').trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || PROBE_TIMEOUT_MS);
  try {
    const response = await fetchImpl(base + path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      redirect: 'error',
      signal: controller.signal
    });
    const text = await readLimited(response);
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (_) { body = null; }
    return { status: response.status, ok: response.ok, body };
  } catch (error) {
    if (error && error.status) throw error;
    if (controller.signal.aborted) throw fail('The service took too long to answer.', 504);
    throw fail('The service could not be reached.', 502, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

/** @private */
function answerError (name, status) {
  if (status === 401 || status === 403) return fail(`${name} refused the request. Check the API token.`, status);
  if (status === 402) return fail(`${name} asks for payment before it answers.`, status);
  if (status === 404) return fail(`${name} does not know that agent.`, status);
  if (status === 429) return fail(`${name} is busy. Try again soon.`, status);
  return fail(`${name} answered ${status}.`, 502);
}

/**
 * Ask a Sensemaker agent (`POST /v1/chat/completions`, naming the agent and no model, so the
 * agent's own prompt is used).
 * @param {Object} opts
 * @param {string} opts.prompt
 * @param {string} [opts.origin]
 * @param {string} [opts.agent]
 * @param {string} [opts.token]
 * @param {number} [opts.timeoutMs]
 * @param {Function} [opts.fetch]
 * @returns {Promise<string>}
 */
async function askSensemaker (opts = {}) {
  const prompt = String(opts.prompt || '').trim();
  if (!prompt) throw fail('Ask a question.', 400);
  if (prompt.length > MAX_PROMPT_LENGTH) throw fail(`Keep the question under ${MAX_PROMPT_LENGTH} characters.`, 400);
  const answer = await requestJson(opts.origin || SENSEMAKER_ORIGIN, '/v1/chat/completions', {
    method: 'POST',
    token: opts.token,
    timeoutMs: opts.timeoutMs || DEFAULT_TIMEOUT_MS,
    fetch: opts.fetch,
    body: { agent: opts.agent || DEFAULT_SENSEMAKER_AGENT, messages: [{ role: 'user', content: prompt }] }
  });
  if (!answer.ok) throw answerError('Sensemaker', answer.status);
  const choice = answer.body && Array.isArray(answer.body.choices) ? answer.body.choices[0] : null;
  const content = choice && choice.message ? choice.message.content : null;
  if (typeof content !== 'string' || !content.trim()) throw fail('Sensemaker sent an empty answer.', 502);
  return content.trim();
}

/**
 * Agents the token's owner can use. Sensemaker lists none without a token.
 * @param {Object} opts `{ origin, token, fetch }`
 * @returns {Promise<Array<Object>>} `[{ id, name, description }]`
 */
async function listSensemakerAgents (opts = {}) {
  const answer = await requestJson(opts.origin || SENSEMAKER_ORIGIN, '/agents', { token: opts.token, fetch: opts.fetch });
  if (!answer.ok) throw answerError('Sensemaker', answer.status);
  const rows = answer.body && Array.isArray(answer.body.agents) ? answer.body.agents : (Array.isArray(answer.body) ? answer.body : null);
  if (!rows) throw fail('This address did not answer like a Sensemaker.', 502);
  return rows.filter((row) => row && row.id != null).slice(0, 200).map((row) => ({
    id: String(row.id),
    name: String(row.name || row.id).slice(0, 100),
    description: String(row.description || '').slice(0, 300)
  }));
}

/**
 * Short status of a Hub from its public routes.
 * @param {Object} opts `{ origin, fetch }`
 * @returns {Promise<Object>} `{ peering, bitcoin: { available, network, height } }`
 */
async function hubStatus (opts = {}) {
  const origin = opts.origin || HUB_ORIGIN;
  const [peering, bitcoin] = await Promise.all([
    requestJson(origin, '/services/peering', { fetch: opts.fetch }),
    requestJson(origin, '/services/bitcoin', { fetch: opts.fetch }).catch(() => null)
  ]);
  if (!peering.ok || !peering.body || typeof peering.body !== 'object') throw fail('This address did not answer like a Fabric Hub.', 502);
  const chain = bitcoin && bitcoin.ok && bitcoin.body && typeof bitcoin.body === 'object' ? bitcoin.body : {};
  const height = Number(chain.height);
  return {
    peering: peering.body.available !== false,
    bitcoin: {
      available: chain.available === true,
      network: chain.network ? String(chain.network).slice(0, 20) : null,
      height: chain.height != null && Number.isInteger(height) ? height : null
    }
  };
}

/**
 * Services a Hub lists. Unknown ids and unusable origins are dropped; everything but the origin
 * comes from this module's own catalog, never from the answer.
 * @param {Object} opts `{ origin, fetch }`
 * @returns {Promise<Array<Object>>}
 */
async function discoverNetworkServices (opts = {}) {
  const answer = await requestJson(opts.origin || HUB_ORIGIN, NETWORK_SERVICES_PATH, { fetch: opts.fetch });
  if (!answer.ok || !answer.body || !Array.isArray(answer.body.services)) {
    throw fail('This Hub does not list network services.', 502);
  }
  const overrides = {};
  for (const service of NETWORK_SERVICES) {
    const row = answer.body.services.find((entry) => entry && entry.id === service.id);
    overrides[service.id] = row && row.origin ? { origin: String(row.origin) } : { enable: false };
  }
  return listNetworkServices(overrides).services;
}

/**
 * Check that a configured service answers, without asking an agent anything.
 * @param {string} id
 * @param {Object} opts `{ origin, token, fetch }`
 * @returns {Promise<Object>} `{ ok, message }`
 */
async function testNetworkService (id, opts = {}) {
  const service = networkService(id);
  if (!service) throw fail(`Unknown network service: ${id}`, 400);
  try {
    if (id === 'hub') {
      const status = await hubStatus(opts);
      const height = status.bitcoin.height;
      return { ok: true, message: height == null ? 'Connected.' : `Connected. Bitcoin block ${height}.` };
    }
    if (String(opts.token || '').trim()) {
      const agents = await listSensemakerAgents(opts);
      // Some instances list agents to anyone, so this does not prove that the token works.
      return { ok: true, message: `Connected. ${agents.length} ${agents.length === 1 ? 'agent' : 'agents'} listed.` };
    }
    // Without a token the agents list answers 401 in Sensemaker's own words.
    const answer = await requestJson(opts.origin || service.origin, '/agents', { fetch: opts.fetch });
    if (answer.body && (answer.ok || answer.status === 401)) return { ok: true, message: 'Connected. No API token is set.' };
    throw fail('This address did not answer like a Sensemaker.', 502);
  } catch (error) {
    return { ok: false, message: error && error.message ? error.message : 'The service could not be reached.' };
  }
}

module.exports = {
  DEFAULT_SENSEMAKER_AGENT,
  HUB_ORIGIN,
  MAX_PROMPT_LENGTH,
  NETWORK_SERVICES,
  NETWORK_SERVICES_PATH,
  SENSEMAKER_ORIGIN,
  askSensemaker,
  discoverNetworkServices,
  hubStatus,
  isLocalHostname,
  listNetworkServices,
  listSensemakerAgents,
  networkService,
  normalizeNetworkServiceConfig,
  normalizeServiceOrigin,
  testNetworkService
};
