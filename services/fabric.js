'use strict';

const network = require('../settings/fabric');

// Dependencies
const merge = require('lodash.merge');

// Fabric Types
const Interface = require('@fabric/core/types/interface');
const Message = require('@fabric/core/types/message');
const Peer = require('@fabric/core/types/peer');

/** Longest shoutbox post Doorman sends. */
const MAX_CHAT = 1900;

class FabricService extends Interface {
  constructor (settings = {}) {
    super(settings);

    this.settings = merge({
      peers: network.peers
    }, this.settings, settings);
    // lodash.merge combines arrays by index, so a shorter list would keep default peers.
    if (Array.isArray(settings.peers)) this.settings.peers = settings.peers.slice();

    this.node = new Peer(this.settings);

    return this;
  }

  _handlePeerError (error) {
    console.error('[SERVICE:FABRIC]', 'Error from Peer:', error);
  }

  _handlePeerReady () {
    this.emit('ready', { name: 'fabric' });
  }

  /**
   * Peer emits P2P chat as `chat` (`{ text, type }` plus `{ signer }`; older
   * peers `{ actor, object, target }` or a raw string body). Normalize into
   * the Doorman adapter `message` shape.
   * @param {Object|String} msg
   * @param {Object} [meta]
   * @param {String} [meta.signer] Public key that signed the message.
   */
  _handlePeerMessage (msg, meta = null) {
    const actor = (meta && meta.signer) || (msg && msg.actor && (msg.actor.id || msg.actor)) || 'unknown';
    const object = (msg && typeof msg.text === 'string' && msg.text) || (msg && msg.object && (msg.object.content || msg.object)) || msg;
    this.emit('message', {
      actor: String(actor),
      target: (msg && msg.target && (msg.target.id || msg.target)) || 'global',
      object: typeof object === 'string' ? object : JSON.stringify(object)
    });
  }

  _handlePeerConnection (peer) {
    const id = peer && (peer.id || peer.pubkey || peer.address);
    if (!id) return;
    this.emit('presence', { user: String(id), status: 'online', channel: 'global' });
  }

  _handlePeerDisconnection (peer) {
    const id = peer && (peer.id || peer.pubkey || peer.address);
    if (!id) return;
    this.emit('presence', { user: String(id), status: 'offline', channel: 'global' });
  }

  _handlePeerWarning (warning) {
    console.warn('[SERVICE:FABRIC]', 'Warning from Peer:', warning);
  }

  /**
   * Post to the mesh shoutbox. Every Fabric peer can read it, so there is one
   * channel, `global`, whatever `channel` says.
   * @param {String} channel
   * @param {String} message
   * @returns {Promise<Object>} The signed message.
   */
  async send (channel, message) {
    const text = String(message == null ? '' : message).trim().slice(0, MAX_CHAT);
    if (!text) return null;
    const signed = Message.fromVector(['P2P_CHAT_MESSAGE', text]).signWithKey(this.node.key);
    this.node.relayFrom(null, signed);
    return signed;
  }

  async connect () {
    return this.start();
  }

  async disconnect () {
    return this.stop();
  }

  async start () {
    const self = this;

    if (!self._peerListeners) {
      self._peerListeners = [
        ['ready', this._handlePeerReady.bind(self)],
        ['error', this._handlePeerError.bind(self)],
        ['chat', this._handlePeerMessage.bind(self)],
        ['peer', this._handlePeerConnection.bind(self)],
        ['connections:close', this._handlePeerDisconnection.bind(self)],
        ['warning', this._handlePeerWarning.bind(self)]
      ];
      for (const [event, handler] of self._peerListeners) self.node.on(event, handler);
    }

    const promise = new Promise((resolve, reject) => {
      self.node.start().catch(reject).then(resolve);
    });

    return promise;
  }

  async stop () {
    const self = this;
    if (self._peerListeners) {
      for (const [event, handler] of self._peerListeners) self.node.removeListener(event, handler);
      self._peerListeners = null;
    }
    const promise = new Promise((resolve, reject) => {
      self.node.stop().catch(reject).then(resolve);
    });

    return promise;
  }
}

module.exports = FabricService;
