'use strict';

const path = require('path');

/**
 * Load one of `@fabric/hub`'s `functions/` modules: through the package's exports, or from its
 * directory when the installed Hub ships the file without exporting it yet. Node only.
 * @param {string} name e.g. `hubHttpLocalTrust`
 * @returns {Object}
 */
function hubModule (name) {
  try {
    return require(`@fabric/hub/functions/${name}`);
  } catch (error) {
    if (error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED' && error.code !== 'MODULE_NOT_FOUND') throw error;
    // `.` is services/hub.js; resolving it does not load it.
    const root = path.resolve(path.dirname(require.resolve('@fabric/hub')), '..');
    return require(path.join(root, 'functions', `${name}.js`));
  }
}

module.exports = hubModule;
