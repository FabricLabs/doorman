'use strict';

const Actor = require('@fabric/core/types/actor');

/**
 * HTML shell for the Doorman console. `scripts/build.js` writes
 * `_getHTML()` to `assets/index.html`; the React application
 * (`components/DoormanInterface.js`, bundled by webpack into
 * `assets/bundles/browser.min.js`) mounts into `#doorman`.
 *
 * A plain Actor (not `@fabric/http` `Element`, which needs a DOM) so the
 * shell renders from Node at build time.
 */
class Interface extends Actor {
  constructor (settings = {}) {
    super(settings);

    this.settings = Object.assign({
      handle: 'doorman-interface',
      title: '@fabric/doorman',
      bundle: '/bundles/browser.min.js',
      state: {}
    }, settings);

    this._state = {
      content: this.settings.state
    };

    return this;
  }

  _getHTML () {
    const title = String(this.settings.title || '@fabric/doorman').replace(/[<>&]/g, '');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <link rel="icon" href="/favicon.ico" />
  <link rel="stylesheet" type="text/css" href="/semantic.min.css" />
  <style>
    body { background: #f4f4f6; }
    #doorman { padding: 2em 0; }
    .doorman-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
    .doorman-report pre { margin: 0; white-space: pre-wrap; word-break: break-word; }
    .ui.form textarea.doorman-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.92em; }
    .doorman-top-panel { position: sticky !important; top: 0; z-index: 10; }
    .doorman-top-row, .doorman-page-head { display: flex; align-items: flex-start; gap: 0.75em; flex-wrap: wrap; margin-bottom: 1em; }
    .doorman-top-row { align-items: center; }
    .doorman-page-head { justify-content: space-between; }
    .doorman-spacer { flex: 1; }
    .doorman-name { font-size: 1.2em; overflow-wrap: anywhere; }
    .doorman-help { color: #666; font-size: 0.92em; margin-top: 0.25em; }
    .doorman-wrap { white-space: pre-wrap; overflow-wrap: anywhere; }
    .doorman-choice { margin-bottom: 1.5em; }
    .doorman-recipients { max-height: 18em; overflow: auto; margin: 1em 0; padding: 0.75em; border: 1px solid #ddd; border-radius: 4px; }
    .doorman-page h3.ui.header:not(:first-child), .doorman-section { margin-top: 1.5em; }
  </style>
</head>
<body>
  <${this.settings.handle} id="doorman">
    <div class="ui container">
      <div class="ui active centered inline loader"></div>
    </div>
  </${this.settings.handle}>
  <script src="${this.settings.bundle}"></script>
</body>
</html>
`;
  }
}

module.exports = Interface;
