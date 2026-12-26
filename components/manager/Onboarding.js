'use strict';

const React = require('react');
const { Button, Checkbox, Form, Icon, List, Modal, Step } = require('semantic-ui-react');

const { Field, Outcome, useAction } = require('./common');

const STAGES = [
  { key: 'bot', title: 'Bot', icon: 'user' },
  { key: 'platforms', title: 'Platforms', icon: 'plug' },
  { key: 'network', title: 'Network', icon: 'sitemap' },
  { key: 'review', title: 'Review', icon: 'check' }
];

/** First-time setup, in stages like Hub's: nothing is saved until the last one. */
function Onboarding ({ instance, onSave, onLifecycle }) {
  const [stage, setStage] = React.useState(0);
  const [bot, setBot] = React.useState({ name: instance.settings.name, trigger: instance.settings.trigger });
  const [platforms, setPlatforms] = React.useState(instance.settings.platforms);
  const [secrets, setSecrets] = React.useState({});
  const [network, setNetwork] = React.useState(instance.settings.network);
  const action = useAction();
  const chosen = instance.platforms.filter((platform) => platforms[platform.id].enable);
  const services = instance.networkServices.filter((service) => network[service.id].enable);

  const lacking = chosen.flatMap((platform) => platform.fields
    .filter((field) => field.required && !(field.type === 'secret' ? (secrets[`${platform.id}.${field.name}`] || instance.secrets[`${platform.id}.${field.name}`]) : platforms[platform.id][field.name]))
    .map((field) => `${platform.name}: ${field.label}`));

  const finish = (settings, given) => action.run('finish', async () => {
    await onSave(Object.assign({ configured: true }, settings), given);
    await onLifecycle('start');
  });

  return (
    <Modal open size="small" closeOnDimmerClick={false} closeOnEscape={false} data-testid="doorman-onboarding">
      <Modal.Header>Set up your bot</Modal.Header>
      <Modal.Content scrolling>
        <Step.Group size="mini" widths={STAGES.length} unstackable>
          {STAGES.map((entry, index) => (
            <Step key={entry.key} active={index === stage} completed={index < stage} disabled={index > stage}>
              <Icon name={entry.icon} />
              <Step.Content><Step.Title>{entry.title}</Step.Title></Step.Content>
            </Step>
          ))}
        </Step.Group>
        {stage === 0 && (
          <Form>
            <Field prefix="setup" field={{ name: 'name', type: 'text', label: 'Name', required: true }} value={bot.name} onChange={(name) => setBot(Object.assign({}, bot, { name }))} />
            <Field prefix="setup" field={{ name: 'trigger', type: 'text', label: 'Command prefix', required: true, help: 'One symbol people type before a command, like ! in !help.' }} value={bot.trigger} onChange={(trigger) => setBot(Object.assign({}, bot, { trigger }))} />
          </Form>
        )}
        {stage === 1 && (
          <Form>
            <p>Where should the bot chat? You can change this later.</p>
            {instance.platforms.map((platform) => (
              <div key={platform.id} className="doorman-choice">
                <Checkbox
                  toggle
                  id={`setup-${platform.id}`}
                  label={platform.name}
                  checked={platforms[platform.id].enable}
                  onChange={(event, data) => setPlatforms(Object.assign({}, platforms, { [platform.id]: Object.assign({}, platforms[platform.id], { enable: data.checked }) }))}
                />
                <div className="doorman-help">{platform.description}</div>
                {platforms[platform.id].enable && platform.fields.filter((field) => field.required || field.name === 'messageContent').map((field) => {
                  const secret = `${platform.id}.${field.name}`;
                  return (
                    <Field
                      key={field.name}
                      prefix={`setup-${platform.id}`}
                      field={field}
                      isSet={instance.secrets[secret]}
                      value={field.type === 'secret' ? secrets[secret] : platforms[platform.id][field.name]}
                      onChange={(value) => (field.type === 'secret'
                        ? setSecrets(Object.assign({}, secrets, { [secret]: value }))
                        : setPlatforms(Object.assign({}, platforms, { [platform.id]: Object.assign({}, platforms[platform.id], { [field.name]: value }) })))}
                    />
                  );
                })}
              </div>
            ))}
          </Form>
        )}
        {stage === 2 && (
          <Form>
            <p>Services on the Fabric network the bot can offer in chat.</p>
            {instance.networkServices.map((service) => (
              <div key={service.id} className="doorman-choice">
                <Checkbox
                  toggle
                  id={`setup-network-${service.id}`}
                  label={service.name}
                  checked={network[service.id].enable}
                  onChange={(event, data) => setNetwork(Object.assign({}, network, { [service.id]: Object.assign({}, network[service.id], { enable: data.checked }) }))}
                />
                <div className="doorman-help">{service.description} Uses {network[service.id].origin}.</div>
              </div>
            ))}
          </Form>
        )}
        {stage === 3 && (
          <List relaxed>
            <List.Item><strong>Name:</strong> {bot.name}</List.Item>
            <List.Item><strong>Command prefix:</strong> {bot.trigger}</List.Item>
            <List.Item><strong>Platforms:</strong> {chosen.map((platform) => platform.name).join(', ') || 'None yet'}</List.Item>
            <List.Item><strong>Network services:</strong> {services.map((service) => service.name).join(', ') || 'None'}</List.Item>
          </List>
        )}
        <Outcome action={action} />
        {stage === 1 && lacking.length > 0 && <p className="doorman-help">Still needed: {lacking.join(', ')}.</p>}
      </Modal.Content>
      <Modal.Actions>
        {stage === 0 && <Button disabled={!!action.busy} onClick={() => finish({}, {})}>Skip setup</Button>}
        {stage > 0 && <Button disabled={!!action.busy} onClick={() => setStage(stage - 1)}>Back</Button>}
        {stage < STAGES.length - 1
          ? <Button primary disabled={!bot.name.trim() || !bot.trigger.trim() || (stage === 1 && lacking.length > 0)} onClick={() => setStage(stage + 1)}>Next</Button>
          : <Button primary loading={!!action.busy} disabled={!!action.busy} onClick={() => finish(Object.assign({}, bot, { platforms, network }), secrets)}>Start the bot</Button>}
      </Modal.Actions>
    </Modal>
  );
}

module.exports = Onboarding;
