'use strict';

// Browser entry for the Doorman console and management pages. Bundled by webpack into
// `assets/bundles/browser.min.js` and mounted into `#doorman` by
// `assets/index.html` (see `scripts/build.js`).

const React = require('react');
const { createRoot } = require('react-dom/client');

const DoormanInterface = require('../components/DoormanInterface');
const ManagerInterface = require('../components/ManagerInterface');
const { probeManager } = require('../functions/managerClient');

function mount () {
  const target = document.getElementById('doorman') || document.body.appendChild(document.createElement('div'));
  if (!target.id) target.id = 'doorman';
  // `npm run desktop` and `npm run manage` serve the pages that manage a bot;
  // `npm start` serves the read-only console.
  probeManager().then((manager) => {
    createRoot(target).render(React.createElement(manager ? ManagerInterface : DoormanInterface, {}));
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount, { once: true });
} else {
  mount();
}
