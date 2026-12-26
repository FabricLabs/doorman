'use strict';

const React = require('react');
const { Button, Form, Header, Input, Table, TextArea } = require('semantic-ui-react');

const { Outcome, Page, savedText, useAction } = require('./common');

/** Commands with a fixed reply, plus the ones plugins and network services add. */
function CommandsHome ({ instance, onSave }) {
  const { triggers, trigger } = instance.settings;
  const [name, setName] = React.useState('');
  const [reply, setReply] = React.useState('');
  const [editing, setEditing] = React.useState(null);
  const action = useAction();

  const reset = () => { setName(''); setReply(''); setEditing(null); };
  const submit = () => action.run('save', async () => {
    const key = name.trim().replace(new RegExp(`^\\${trigger}`), '').toLowerCase();
    if (key !== editing && Object.prototype.hasOwnProperty.call(triggers, key)) throw new Error(`"${key}" already exists. Edit it instead.`);
    const next = Object.assign({}, triggers);
    if (editing) delete next[editing];
    next[key] = reply;
    const answer = await onSave({ triggers: next });
    reset();
    return savedText(answer);
  });
  const remove = (key) => action.run(`remove-${key}`, async () => {
    const next = Object.assign({}, triggers);
    delete next[key];
    const answer = await onSave({ triggers: next });
    if (editing === key) reset();
    return savedText(answer);
  });

  const names = Object.keys(triggers).sort();
  const others = instance.status.triggers.filter((key) => !Object.prototype.hasOwnProperty.call(triggers, key));
  return (
    <Page icon="terminal" title="Commands" summary="What people can ask the bot in chat.">
      <Header as="h3">Your commands</Header>
      {!names.length && <p>None yet. Add one below.</p>}
      {names.length > 0 && (
        <Table compact>
          <Table.Body>
            {names.map((key) => (
              <Table.Row key={key}>
                <Table.Cell collapsing className="doorman-mono">{trigger}{key}</Table.Cell>
                <Table.Cell className="doorman-wrap">{triggers[key]}</Table.Cell>
                <Table.Cell collapsing>
                  <Button size="mini" type="button" disabled={!!action.busy} onClick={() => { setEditing(key); setName(key); setReply(triggers[key]); }}>Edit</Button>
                  <Button size="mini" type="button" basic negative disabled={!!action.busy} onClick={() => remove(key)}>Remove</Button>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      )}
      <Header as="h4">{editing ? `Edit ${trigger}${editing}` : 'Add a command'}</Header>
      <Form onSubmit={submit}>
        <Form.Field required>
          <label htmlFor="command-name">Command</label>
          <Input id="command-name" label={trigger} value={name} onChange={(event, data) => setName(data.value)} />
        </Form.Field>
        <Form.Field required>
          <label htmlFor="command-reply">Reply</label>
          <TextArea id="command-reply" rows={3} value={reply} onChange={(event, data) => setReply(data.value)} />
        </Form.Field>
        <Outcome action={action} />
        <Button primary type="submit" loading={action.busy === 'save'} disabled={!!action.busy || !name.trim() || !reply.trim()}>{editing ? 'Save' : 'Add'}</Button>
        {editing && <Button type="button" onClick={reset}>Cancel</Button>}
      </Form>
      {(others.length > 0 || instance.commands.length > 0) && (
        <>
          <Header as="h3">Built in and from plugins</Header>
          <Table compact>
            <Table.Body>
              {instance.commands.map((command) => (
                <Table.Row key={`/${command.name}`}>
                  <Table.Cell collapsing className="doorman-mono">/{command.name}{command.options.map((option) => (option.required ? ` <${option.name}>` : ` [${option.name}]`)).join('')}</Table.Cell>
                  <Table.Cell>{command.description}</Table.Cell>
                </Table.Row>
              ))}
              {others.map((key) => {
                const slash = instance.commands.find((command) => command.name === key);
                return (
                  <Table.Row key={key}>
                    <Table.Cell collapsing className="doorman-mono">{trigger}{key}</Table.Cell>
                    <Table.Cell>{key === 'help' ? 'List the commands' : (slash ? slash.description : '')}</Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table>
        </>
      )}
    </Page>
  );
}

module.exports = CommandsHome;
