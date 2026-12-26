'use strict';

const React = require('react');
const { Link, useNavigate, useParams } = require('react-router-dom');
const { Button, Form, Header, Input, Message, Table, TextArea } = require('semantic-ui-react');

const { NeedsBot, Outcome, Page, formatTime, useAction, useLoad } = require('./common');

const EXAMPLE = {
  id: 'welcome',
  title: 'Welcome',
  description: 'Ask a new member what they are here for.',
  start: 'hello',
  steps: {
    hello: {
      say: 'Hi! What brings you here?',
      input: { type: 'choice', options: [{ id: 'chat', label: 'Just chatting' }, { id: 'help', label: 'I need help' }] },
      saveAs: 'reason',
      next: 'more'
    },
    more: {
      say: 'Anything else we should know?',
      input: { type: 'text', optional: true, multiline: true },
      saveAs: 'notes',
      next: 'end'
    }
  },
  complete: { say: 'Thanks! We will be in touch.' },
  onComplete: [{ action: 'record' }]
};

function available (instance) {
  return instance.phase === 'running' && instance.status.plugins.some((plugin) => plugin.name === 'scripts');
}

function Unavailable ({ instance, onLifecycle }) {
  if (!instance.settings.scripts.enable) return <Message info>Scripts are off. Turn them on under <Link to="/plugins">Plugins</Link>.</Message>;
  return <NeedsBot instance={instance} onLifecycle={onLifecycle} />;
}

function ScriptsHome ({ instance, client, onLifecycle }) {
  const ready = available(instance);
  const scripts = useLoad(() => (ready ? client.scripts() : Promise.resolve({ scripts: [] })), [client, ready]);
  const rows = (scripts.data && scripts.data.scripts) || [];
  return (
    <Page
      icon="comments"
      title="Scripts"
      summary="Conversations the bot holds in direct messages."
      actions={ready && <Button as={Link} to="/scripts/new" size="small" primary>New script</Button>}
    >
      {!ready && <Unavailable instance={instance} onLifecycle={onLifecycle} />}
      {scripts.error && <Message negative>{scripts.error}</Message>}
      {ready && !scripts.loading && !rows.length && <p>No scripts yet.</p>}
      {rows.length > 0 && (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Script</Table.HeaderCell>
              <Table.HeaderCell>Steps</Table.HeaderCell>
              <Table.HeaderCell>Started</Table.HeaderCell>
              <Table.HeaderCell>Open now</Table.HeaderCell>
              <Table.HeaderCell>Completed</Table.HeaderCell>
              <Table.HeaderCell>Not delivered</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {rows.map((row) => (
              <Table.Row key={row.id}>
                <Table.Cell><Link to={`/scripts/${encodeURIComponent(row.id)}`}>{row.title}</Link></Table.Cell>
                <Table.Cell>{row.steps}</Table.Cell>
                <Table.Cell>{row.stats.started}</Table.Cell>
                <Table.Cell>{row.stats.active}</Table.Cell>
                <Table.Cell>{row.stats.completed}</Table.Cell>
                <Table.Cell>{row.stats.undelivered}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      )}
    </Page>
  );
}

function ScriptEditor ({ client, id, initial, onSaved }) {
  const [source, setSource] = React.useState(() => JSON.stringify(initial, null, 2));
  const action = useAction();
  const submit = () => action.run('save', async () => {
    let definition;
    try {
      definition = JSON.parse(source);
    } catch (error) {
      throw new Error(`This is not valid JSON: ${error.message}`);
    }
    if (!definition || typeof definition !== 'object' || !definition.id) throw new Error('A script needs an "id".');
    if (id && definition.id !== id) throw new Error(`Keep the id "${id}". To copy a script, make a new one.`);
    if (!id) {
      const existing = await client.script(definition.id).catch((error) => { if (error.status === 404) return null; throw error; });
      if (existing) throw new Error(`A script with the id "${definition.id}" already exists.`);
    }
    const answer = await client.saveScript(definition);
    onSaved(definition.id);
    return answer.changed ? 'Saved. Conversations already under way finish on the version they started with.' : 'Nothing changed.';
  });
  return (
    <Form onSubmit={submit}>
      <Form.Field>
        <label htmlFor="script-source">Script (JSON)</label>
        <TextArea id="script-source" className="doorman-mono" rows={24} spellCheck={false} value={source} onChange={(event, data) => setSource(data.value)} />
        <div className="doorman-help">Steps can wait for <code>confirm</code>, <code>choice</code>, or <code>text</code>. Keep <code>record</code> in <code>onComplete</code> to save the answers.</div>
      </Form.Field>
      <Outcome action={action} />
      <Button primary type="submit" loading={!!action.busy} disabled={!!action.busy}>Save</Button>
    </Form>
  );
}

function answerText (value) {
  if (value == null) return '';
  return Array.isArray(value) ? value.join(', ') : String(value);
}

function ScriptPage ({ instance, client, onLifecycle }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = id === 'new';
  const ready = available(instance);
  const load = (job) => (ready && !isNew ? job() : Promise.resolve(null));
  const script = useLoad(() => load(() => client.script(id)), [client, id, ready]);
  const results = useLoad(() => load(() => client.scriptResults(id)), [client, id, ready]);
  const [user, setUser] = React.useState('');
  const action = useAction();
  const rows = (results.data && results.data.results) || [];
  const platforms = instance.platforms.filter((platform) => platform.state === 'connected' && ['discord', 'matrix'].includes(platform.id));

  const begin = () => action.run('begin', async () => {
    const value = user.trim();
    await client.beginScript(id, value.includes('/users/') ? value : `discord/users/${value}`);
    script.reload();
    return 'The first message was sent.';
  });

  return (
    <Page
      icon="comments"
      title={isNew ? 'New script' : ((script.data && script.data.definition.title) || id)}
      actions={<Button as={Link} to="/scripts" size="small">All scripts</Button>}
      loading={!isNew && script.loading && !script.data}
    >
      {!ready && <Unavailable instance={instance} onLifecycle={onLifecycle} />}
      {script.error && <Message negative>{script.error}</Message>}
      {ready && isNew && <ScriptEditor key="new" client={client} initial={EXAMPLE} onSaved={(saved) => navigate(`/scripts/${encodeURIComponent(saved)}`)} />}
      {ready && !isNew && script.data && (
        <>
          <ScriptEditor key={id} client={client} id={id} initial={script.data.definition} onSaved={script.reload} />
          <Header as="h3">Start it for someone</Header>
          <Form onSubmit={begin}>
            <Form.Field>
              <label htmlFor="script-user">Discord user ID</label>
              <Input id="script-user" value={user} onChange={(event, data) => setUser(data.value)} />
              <div className="doorman-help">Sends them a direct message right away.{platforms.length ? '' : ' Discord is not connected.'} For Matrix, enter <code>matrix/users/@name:server</code>.</div>
            </Form.Field>
            <Outcome action={action} />
            <Button type="submit" loading={!!action.busy} disabled={!!action.busy || !user.trim() || !platforms.length}>Send the first message</Button>
          </Form>
          <Header as="h3">Answers</Header>
          {results.error && <Message negative>{results.error}</Message>}
          {!rows.length && !results.error && <p>Nobody has finished this script yet.</p>}
          {rows.map((row) => (
            <Table key={row.subject || row.completedBy} compact definition>
              <Table.Header fullWidth>
                <Table.Row><Table.HeaderCell colSpan="2">{row.completedByName || row.completedBy} · {formatTime(row.completedAt)}</Table.HeaderCell></Table.Row>
              </Table.Header>
              <Table.Body>
                {Object.entries(row.answers || {}).map(([name, value]) => (
                  <Table.Row key={name}>
                    <Table.Cell collapsing>{name}</Table.Cell>
                    <Table.Cell className="doorman-wrap">{answerText((row.labels && row.labels[name]) || value)}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          ))}
        </>
      )}
    </Page>
  );
}

module.exports = { ScriptPage, ScriptsHome };
