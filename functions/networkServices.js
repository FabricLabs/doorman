'use strict';

/** Hub's network services catalog and clients, or the local copy while the installed Hub lacks them. */
let services;
try {
  services = require('./hubModule')('networkServices');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
  services = require('./networkServices.local');
}

module.exports = services;
