'use strict';

const TOKEN_KEY = 'doorman.adminToken';

/**
 * Admin token: from the desktop app when the page runs in it, else what the operator entered in
 * this browser.
 * @returns {Promise<string>}
 */
async function readAdminToken () {
  if (window.doormanDesktop) return window.doormanDesktop.adminToken().catch(() => '');
  try { return window.localStorage.getItem(TOKEN_KEY) || ''; } catch (_) { return ''; }
}

function saveAdminToken (token) {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch (_) { /* private window: the token lasts until the page closes */ }
}

/**
 * Requests to the manager and the bot's own routes. Each resolves to the JSON body or throws an
 * Error with `status` and the server's message.
 * @param {string} token
 * @returns {Object}
 */
function createManagerClient (token) {
  async function request (method, path, body) {
    let response;
    try {
      response = await fetch(path, {
        method,
        headers: Object.assign({ Accept: 'application/json', Authorization: `Bearer ${token}` }, body ? { 'Content-Type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (_) {
      throw Object.assign(new Error('Doorman is not answering. Is it still running?'), { status: 0 });
    }
    const answer = await response.json().catch(() => null);
    if (!response.ok || !answer) {
      throw Object.assign(new Error((answer && answer.error) || `Doorman answered ${response.status}.`), { status: response.status, body: answer });
    }
    return answer;
  }

  const manager = (method, path, body) => request(method, `/services/manager${path}`, body);
  const scripts = (method, path, body) => request(method, `/services/doorman/scripts${path}`, body);
  const campaigns = (method, path, body) => request(method, `/services/doorman/campaigns${path}`, body);
  const id = encodeURIComponent;

  return {
    instance: () => manager('GET', '/instance'),
    save: (settings, secrets) => manager('PUT', '/settings', { settings, secrets }),
    lifecycle: (action) => manager('POST', `/${action}`),
    logs: (after) => manager('GET', `/logs?after=${after || 0}`),
    discordServers: () => manager('GET', '/discord/servers'),
    discover: (origin) => manager('POST', '/network/discover', { origin }),
    testService: (service, values) => manager('POST', `/network/${id(service)}/test`, values),
    sensemakerAgents: () => manager('GET', '/network/sensemaker/agents'),
    report: () => request('GET', '/services/doorman/report'),
    scripts: () => scripts('GET', ''),
    script: (name) => scripts('GET', `/${id(name)}`),
    saveScript: (definition) => scripts('PUT', `/${id(definition.id)}`, definition),
    scriptResults: (name) => scripts('GET', `/${id(name)}/results`),
    beginScript: (name, user) => manager('POST', `/scripts/${id(name)}/begin`, { user }),
    campaigns: () => campaigns('GET', ''),
    campaign: (name) => campaigns('GET', `/${id(name)}`),
    createCampaign: (draft) => campaigns('POST', '', draft),
    campaignAction: (name, action, body) => campaigns('POST', `/${id(name)}/${action}`, body || {})
  };
}

/** Is this page served by a managed Doorman (rather than the read-only console)? */
async function probeManager () {
  try {
    const response = await fetch('/services/manager', { headers: { Accept: 'application/json' } });
    const body = response.ok ? await response.json() : null;
    return body && body.service === 'doorman-manager' ? body : null;
  } catch (_) {
    return null;
  }
}

module.exports = { createManagerClient, probeManager, readAdminToken, saveAdminToken };
