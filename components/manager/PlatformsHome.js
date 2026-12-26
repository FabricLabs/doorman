'use strict';

const React = require('react');
const { Button, Checkbox, Form, Header, Icon, Message, Segment } = require('semantic-ui-react');

const { Field, Outcome, Page, StateLabel, savedText, useAction } = require('./common');

/** Settings and tokens of one platform, saved together. */
function PlatformForm ({ platform, instance, onSave }) {
  const saved = instance.settings.platforms[platform.id];
  const [values, setValues] = React.useState(saved);
  const [secrets, setSecrets] = React.useState({});
  const action = useAction();
  const secretName = (field) => `${platform.id}.${field.name}`;

  const submit = () => action.run('save', async () => {
    const change = Object.fromEntries(Object.entries(secrets).filter(([, value]) => value !== undefined));
    const answer = await onSave({ platforms: { [platform.id]: values } }, change);
    setValues(answer.instance.settings.platforms[platform.id]);
    setSecrets({});
    return savedText(answer);
  });

  return (
    <Segment data-testid={`platform-${platform.id}`}>
      <div className="doorman-page-head">
        <Header as="h3">
          <Icon name={platform.icon} aria-hidden="true" />
          <Header.Content>
            {platform.name}
            <Header.Subheader>{platform.description}</Header.Subheader>
          </Header.Content>
        </Header>
        <StateLabel state={platform.state} />
      </div>
      {platform.error && <Message negative size="small">{platform.error}</Message>}
      <Form onSubmit={submit}>
        <Form.Field>
          <Checkbox
            toggle
            id={`${platform.id}-enable`}
            label={`Use ${platform.name}`}
            checked={values.enable}
            onChange={(event, data) => setValues(Object.assign({}, values, { enable: data.checked }))}
          />
        </Form.Field>
        {values.enable && platform.fields.map((field) => (
          <Field
            key={field.name}
            prefix={platform.id}
            field={field}
            value={field.type === 'secret' ? secrets[secretName(field)] : values[field.name]}
            isSet={instance.secrets[secretName(field)]}
            onChange={(value) => (field.type === 'secret'
              ? setSecrets(Object.assign({}, secrets, { [secretName(field)]: value }))
              : setValues(Object.assign({}, values, { [field.name]: value })))}
          />
        ))}
        {values.enable && platform.help && <p><a href={platform.help} target="_blank" rel="noopener noreferrer">{platform.helpLabel}</a></p>}
        <Outcome action={action} />
        <Button primary type="submit" loading={!!action.busy} disabled={!!action.busy}>Save</Button>
      </Form>
    </Segment>
  );
}

function PlatformsHome ({ instance, onSave }) {
  return (
    <Page icon="plug" title="Platforms" summary="Where the bot chats.">
      <p>
        {{
          true: 'Tokens are encrypted by this computer and are not shown again.',
          false: 'Tokens are kept in a file only your user account can read, and are not shown again.'
        }[instance.secretsSealed] || 'Tokens stay on this computer and are not shown again.'}
      </p>
      {instance.platforms.map((platform) => <PlatformForm key={platform.id} platform={platform} instance={instance} onSave={onSave} />)}
    </Page>
  );
}

module.exports = PlatformsHome;
