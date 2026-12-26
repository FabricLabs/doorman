'use strict';

const React = require('react');
const { Button, Checkbox, Dropdown, Form, Header, Icon, Message, Segment } = require('semantic-ui-react');

const { Field, Outcome, Page, savedText, useAction } = require('./common');

const ICONS = { sensemaker: 'lightbulb outline', hub: 'sitemap' };
const COMMANDS = { sensemaker: 'ask', hub: 'hub' };

function ServiceForm ({ service, instance, client, suggestion, onSave }) {
  const saved = instance.settings.network[service.id];
  const [values, setValues] = React.useState(saved);
  const [token, setToken] = React.useState(undefined);
  const [agents, setAgents] = React.useState(null);
  const action = useAction();
  const secretName = `network.${service.id}.token`;
  const set = (change) => setValues(Object.assign({}, values, change));

  const submit = () => action.run('save', async () => {
    const answer = await onSave({ network: { [service.id]: values } }, token === undefined ? {} : { [secretName]: token });
    setValues(answer.instance.settings.network[service.id]);
    setToken(undefined);
    return savedText(answer);
  });
  const test = () => action.run('test', async () => {
    const result = await client.testService(service.id, { origin: values.origin, token: token || undefined });
    if (!result.ok) throw new Error(result.message);
    return result.message;
  });
  const loadAgents = () => action.run('agents', async () => {
    const answer = await client.sensemakerAgents();
    setAgents(answer.agents);
    return answer.agents.length ? 'Pick an agent from the list.' : 'No agents are listed.';
  });

  const command = COMMANDS[service.id];
  return (
    <Segment data-testid={`network-${service.id}`}>
      <Header as="h3">
        <Icon name={ICONS[service.id] || 'cloud'} aria-hidden="true" />
        <Header.Content>
          {service.name}
          <Header.Subheader>{service.description} In chat: <code>/{command}</code> or <code>{instance.settings.trigger}{command}</code>.</Header.Subheader>
        </Header.Content>
      </Header>
      {suggestion && suggestion !== values.origin && (
        <Message info size="small">
          <p>Your Hub suggests <strong>{suggestion}</strong> for this service.</p>
          <Button size="tiny" type="button" onClick={() => set({ origin: suggestion })}>Use this address</Button>
        </Message>
      )}
      <Form onSubmit={submit}>
        <Form.Field>
          <Checkbox toggle id={`${service.id}-enable`} label={`Use ${service.name}`} checked={values.enable} onChange={(event, data) => set({ enable: data.checked })} />
        </Form.Field>
        {values.enable && service.options.map((option) => (
          <React.Fragment key={option.name}>
            <Field
              prefix={service.id}
              field={option}
              value={option.type === 'secret' ? token : values[option.name]}
              isSet={instance.secrets[secretName]}
              onChange={(value) => (option.type === 'secret' ? setToken(value) : set({ [option.name]: value }))}
            />
            {option.name === 'agent' && agents && agents.length > 0 && (
              <Form.Field>
                <Dropdown
                  selection
                  search
                  fluid
                  aria-label="Agents"
                  placeholder="Agents"
                  options={agents.map((agent) => ({ key: agent.id, value: agent.id, text: agent.name, description: agent.description.slice(0, 80) }))}
                  value={agents.some((agent) => agent.id === values.agent) ? values.agent : ''}
                  onChange={(event, data) => set({ agent: data.value })}
                />
              </Form.Field>
            )}
          </React.Fragment>
        ))}
        {values.enable && service.id === 'sensemaker' && (
          <p className="doorman-help">Questions people ask with the command are sent to this address. Other messages, and who asked, are not.</p>
        )}
        <Outcome action={action} />
        <Button primary type="submit" loading={action.busy === 'save'} disabled={!!action.busy}>Save</Button>
        {values.enable && <Button type="button" loading={action.busy === 'test'} disabled={!!action.busy} onClick={test}>Test connection</Button>}
        {values.enable && service.id === 'sensemaker' && (
          <Button type="button" loading={action.busy === 'agents'} disabled={!!action.busy || values.origin !== saved.origin} title={values.origin !== saved.origin ? 'Save the new address first' : undefined} onClick={loadAgents}>List agents</Button>
        )}
      </Form>
    </Segment>
  );
}

/** Services from the Fabric network that the bot offers in chat. */
function NetworkHome ({ instance, client, onSave }) {
  const [suggestions, setSuggestions] = React.useState({});
  const action = useAction();
  const hub = instance.settings.network.hub.origin;
  const discover = () => action.run('discover', async () => {
    const answer = await client.discover(hub);
    setSuggestions(Object.fromEntries(answer.services.map((service) => [service.id, service.origin])));
    return `${new URL(answer.origin).host} lists ${answer.services.map((service) => service.name).join(', ') || 'no services'}.`;
  });
  return (
    <Page
      icon="sitemap"
      title="Network services"
      summary="Services on the Fabric network that the bot can use."
      actions={<Button size="small" loading={!!action.busy} disabled={!!action.busy} onClick={discover}><Icon name="search" />Ask {new URL(hub).host}</Button>}
    >
      <Outcome action={action} />
      {instance.networkServices.map((service) => (
        <ServiceForm key={service.id} service={service} instance={instance} client={client} suggestion={suggestions[service.id]} onSave={onSave} />
      ))}
    </Page>
  );
}

module.exports = NetworkHome;
