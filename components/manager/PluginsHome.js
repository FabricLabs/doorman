'use strict';

const React = require('react');
const { Button, Checkbox, Message, Table } = require('semantic-ui-react');

const { Outcome, Page, savedText, useAction } = require('./common');

function PluginsHome ({ instance, onSave, onReload }) {
  const action = useAction();
  const { settings } = instance;
  const folder = `${instance.home}/plugins`;
  const desktop = typeof window !== 'undefined' ? window.doormanDesktop : null;
  const save = (key, change) => action.run(key, async () => savedText(await onSave(change)));
  const files = instance.plugins.concat(settings.plugins
    .filter((name) => !instance.plugins.some((plugin) => plugin.name === name))
    .map((name) => ({ name, missing: true })));

  return (
    <Page
      icon="puzzle piece"
      title="Plugins"
      summary="Extra behavior for the bot."
      actions={(
        <>
          {desktop && <Button size="small" onClick={() => desktop.openPluginsFolder()}>Open folder</Button>}
          <Button size="small" onClick={onReload}>Refresh</Button>
        </>
      )}
    >
      <Outcome action={action} />
      <Table>
        <Table.Body>
          <Table.Row>
            <Table.Cell collapsing><Checkbox toggle aria-label="Scripts" checked={settings.scripts.enable} disabled={!!action.busy} onChange={(event, data) => save('scripts', { scripts: { enable: data.checked } })} /></Table.Cell>
            <Table.Cell collapsing><strong>Scripts</strong></Table.Cell>
            <Table.Cell>Conversations the bot holds in direct messages, one question at a time.</Table.Cell>
          </Table.Row>
          <Table.Row>
            <Table.Cell collapsing><Checkbox toggle aria-label="Campaigns" checked={settings.campaigns.enable} disabled={!!action.busy} onChange={(event, data) => save('campaigns', { campaigns: { enable: data.checked } })} /></Table.Cell>
            <Table.Cell collapsing><strong>Campaigns</strong></Table.Cell>
            <Table.Cell>One direct message to many members. Each is previewed before you send it.</Table.Cell>
          </Table.Row>
          {files.map((plugin) => (
            <Table.Row key={plugin.name}>
              <Table.Cell collapsing>
                <Checkbox
                  toggle
                  aria-label={plugin.name}
                  checked={settings.plugins.includes(plugin.name)}
                  disabled={!!action.busy}
                  onChange={(event, data) => save(plugin.name, {
                    plugins: data.checked ? settings.plugins.concat(plugin.name) : settings.plugins.filter((name) => name !== plugin.name)
                  })}
                />
              </Table.Cell>
              <Table.Cell collapsing><strong>{plugin.name}</strong></Table.Cell>
              <Table.Cell>{plugin.missing ? 'The file is gone.' : 'From your plugins folder.'}</Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
      <Message>
        <p>To add a plugin, put its <code>.js</code> file in <code>{folder}</code>, then refresh. A plugin runs with full access to your account on this computer, so add only code you trust.</p>
      </Message>
    </Page>
  );
}

module.exports = PluginsHome;
