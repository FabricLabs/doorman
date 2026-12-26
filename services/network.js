'use strict';

const Service = require('@fabric/core/types/service');
const networkServices = require('../functions/networkServices');

const MAX_REPLY = 1900;
const MAX_TRACKED_USERS = 5000;

const BUSY = 'Too many questions at once. Try again in a moment.';
const NOT_AVAILABLE = 'That did not work. Try again later.';

/** Text for chat: no Slack broadcast mentions, and short enough for every platform. */
function chatText (value) {
  const text = String(value).replace(/<!/g, '<\u200b!');
  return text.length <= MAX_REPLY ? text : `${text.slice(0, MAX_REPLY - 1).trimEnd()}…`;
}

/**
 * Network services for Doorman: puts services from the Fabric network (see
 * `@fabric/hub/functions/networkServices`) in chat. Sensemaker answers
 * `!ask <question>` and `/ask`; a Fabric Hub answers `!hub` and `/hub`.
 *
 * Only a question someone asks with the command is sent to Sensemaker, never
 * other messages or who asked. Each person waits `cooldownMs` between
 * questions, and at most `maxConcurrent` are open at once.
 */
class Network extends Service {
  static get pluginName () {
    return 'network';
  }

  /**
   * @param {Object} [settings]
   * @param {Object} [settings.sensemaker] `{ enable, origin, agent, token, timeoutMs }`
   * @param {Object} [settings.hub] `{ enable, origin }`
   * @param {number} [settings.cooldownMs=10000] Time between two questions from one person.
   * @param {number} [settings.maxConcurrent=4] Questions waiting for an answer at once.
   * @param {Function} [settings.fetch] HTTP client (tests).
   * @param {Function} [settings.now] Clock (tests).
   */
  constructor (settings = {}) {
    super(Object.assign({ name: 'network', networking: false }, settings));

    this.settings = Object.assign({
      sensemaker: {},
      hub: {},
      cooldownMs: 10000,
      maxConcurrent: 4,
      fetch: null,
      now: () => Date.now()
    }, settings);

    this.host = null;
    this.triggers = {};
    this.chatCommands = {};
    this._asked = new Map();
    this._open = 0;
    this._counts = { asked: 0, answered: 0, failed: 0 };

    if (this.settings.sensemaker && this.settings.sensemaker.enable) {
      this.triggers.ask = { name: 'ask', value: (message) => this._handleAsk(message) };
      this.chatCommands.ask = {
        description: 'Ask the assistant a question',
        options: [{ name: 'question', type: 'string', description: 'What to ask', required: true }],
        dm: true,
        handler: (invocation) => this._runCommand(invocation, () => this.ask(invocation.options.question, invocation.user))
      };
    }
    if (this.settings.hub && this.settings.hub.enable) {
      this.triggers.hub = { name: 'hub', value: () => this._quietly(() => this.hubStatus()) };
      this.chatCommands.hub = {
        description: 'Show the status of the Fabric Hub',
        dm: true,
        handler: (invocation) => this._runCommand(invocation, () => this.hubStatus())
      };
    }
    return this;
  }

  trust (host) {
    this.host = host;
    return this;
  }

  async start () {
    return this;
  }

  async stop () {
    return this;
  }

  /**
   * Ask the configured Sensemaker agent.
   * @param {string} question
   * @param {string} [user] Namespaced user id, for the cooldown only; it is never sent.
   * @returns {Promise<string>}
   */
  async ask (question, user = null) {
    const prompt = String(question || '').trim();
    if (!prompt) throw Object.assign(new Error('Ask a question after the command.'), { status: 400 });
    if (prompt.length > networkServices.MAX_PROMPT_LENGTH) {
      throw Object.assign(new Error(`Keep the question under ${networkServices.MAX_PROMPT_LENGTH} characters.`), { status: 400 });
    }
    const now = this.settings.now();
    if (user) {
      const wait = (this._asked.get(user) ?? -Infinity) + this.settings.cooldownMs - now;
      if (wait > 0) throw Object.assign(new Error(`Wait ${Math.ceil(wait / 1000)} s before asking again.`), { status: 429 });
    }
    if (this._open >= this.settings.maxConcurrent) throw Object.assign(new Error(BUSY), { status: 429 });
    if (user) {
      this._asked.delete(user);
      this._asked.set(user, now);
      if (this._asked.size > MAX_TRACKED_USERS) this._asked.delete(this._asked.keys().next().value);
    }

    const { origin, agent, token, timeoutMs } = this.settings.sensemaker;
    this._open++;
    this._counts.asked++;
    try {
      const answer = await networkServices.askSensemaker({ prompt, origin, agent, token, timeoutMs, fetch: this.settings.fetch });
      this._counts.answered++;
      return chatText(answer);
    } catch (error) {
      this._counts.failed++;
      // What went wrong is for the operator; people in chat get a plain line.
      this.emit('error', `sensemaker: ${error.message}`);
      throw Object.assign(new Error(NOT_AVAILABLE), { status: error.status || 502 });
    } finally {
      this._open--;
    }
  }

  /** @returns {Promise<string>} One line about the configured Hub. */
  async hubStatus () {
    const origin = this.settings.hub.origin || networkServices.HUB_ORIGIN;
    let status;
    try {
      status = await networkServices.hubStatus({ origin, fetch: this.settings.fetch });
    } catch (error) {
      this.emit('error', `hub: ${error.message}`);
      throw Object.assign(new Error('The Hub could not be reached.'), { status: 502 });
    }
    const { bitcoin } = status;
    const parts = [`${new URL(origin).host} is ${status.peering ? 'up' : 'up, but not taking peers'}.`];
    if (bitcoin.available) {
      const block = bitcoin.height == null ? '' : `, block ${bitcoin.height}`;
      parts.push(`Bitcoin${bitcoin.network ? ` ${bitcoin.network}` : ''}${block}.`);
    }
    return chatText(parts.join(' '));
  }

  _handleAsk (message) {
    const trigger = (this.host && this.host.config && this.host.config.trigger) || '!';
    const text = String(message.object || '');
    const prefix = trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const at = text.toLowerCase().search(new RegExp(`(^|\\s)${prefix}ask(\\s|$)`));
    const question = at < 0 ? '' : text.slice(at).trim().slice(trigger.length + 'ask'.length);
    return this._quietly(() => this.ask(question, message.actor));
  }

  async _quietly (job) {
    try {
      return await job();
    } catch (error) {
      return error.message;
    }
  }

  async _runCommand (invocation, job) {
    // Platforms drop a command that takes more than a few seconds to acknowledge.
    if (typeof invocation.defer === 'function') await invocation.defer();
    return this._quietly(job);
  }

  /**
   * Counts for the console: no questions, answers, or people.
   * @returns {Object}
   */
  report () {
    const report = {};
    if (this.triggers.ask) report.sensemaker = Object.assign({ origin: this.settings.sensemaker.origin }, this._counts);
    if (this.triggers.hub) report.hub = { origin: this.settings.hub.origin };
    return report;
  }
}

module.exports = Network;
