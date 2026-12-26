'use strict';

// Stands in for `isomorphic-ws` in the browser bundle: version 5 has only an ES default export,
// and Hub's Bridge requires it as CommonJS.
module.exports = globalThis.WebSocket;
