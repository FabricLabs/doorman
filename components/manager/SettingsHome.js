'use strict';

const React = require('react');
const { Button, Form, Header } = require('semantic-ui-react');

const { Field, Outcome, Page, savedText, useAction } = require('./common');

const FIELDS = [
  { name: 'name', type: 'text', label: 'Name', required: true },
  { name: 'trigger', type: 'text', label: 'Command prefix', required: true, help: 'One symbol people type before a command, like ! in !help.' },
  { name: 'autoStart', type: 'boolean', label: 'Start the bot when Doorman opens' }
];

function SettingsHome ({ instance, onSave, onSignOut }) {
  const { settings } = instance;
  const [values, setValues] = React.useState({
    name: settings.name,
    trigger: settings.trigger,
    autoStart: settings.autoStart,
    port: settings.port,
    maxAudience: settings.campaigns.maxAudience
  });
  const action = useAction();
  const field = (entry) => (
    <Field key={entry.name} prefix="settings" field={entry} value={values[entry.name]} onChange={(value) => setValues(Object.assign({}, values, { [entry.name]: value }))} />
  );
  const submit = () => action.run('save', async () => {
    const { maxAudience, ...rest } = values;
    return savedText(await onSave(Object.assign(rest, { campaigns: { maxAudience } })));
  });
  return (
    <Page icon="cog" title="Settings">
      <Form onSubmit={submit}>
        {FIELDS.map(field)}
        {field({ name: 'maxAudience', type: 'number', label: 'Most people one campaign may reach' })}
        {field({ name: 'port', type: 'number', label: 'Port of this page', help: 'Used the next time Doorman opens.' })}
        <Outcome action={action} />
        <Button primary type="submit" loading={!!action.busy} disabled={!!action.busy}>Save</Button>
      </Form>
      {window.doormanDesktop && <p className="doorman-help">Closing the window keeps the bot running. Quit from the tray or menu bar icon to stop it.</p>}
      <Header as="h3">Data</Header>
      <p>Settings, scripts, and campaigns are in <code>{instance.home}</code>.</p>
      {onSignOut && <Button size="small" onClick={onSignOut}>Forget the admin token in this browser</Button>}
    </Page>
  );
}

module.exports = SettingsHome;
