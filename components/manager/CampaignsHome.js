'use strict';

const React = require('react');
const { Link, useNavigate, useParams } = require('react-router-dom');
const { Button, Dropdown, Form, Header, Input, Label, Message, Modal, Table, TextArea } = require('semantic-ui-react');

const { NeedsBot, Outcome, Page, formatTime, useAction, useLoad } = require('./common');

const COLORS = { draft: null, scheduled: 'blue', sending: 'yellow', paused: 'orange', sent: 'green', cancelled: 'grey' };

function plural (count, one, many) {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

function available (instance) {
  return instance.phase === 'running' && instance.status.plugins.some((plugin) => plugin.name === 'campaigns');
}

function Status ({ status }) {
  return <Label size="small" basic={!COLORS[status]} color={COLORS[status] || undefined}>{status.charAt(0).toUpperCase() + status.slice(1)}</Label>;
}

function Unavailable ({ instance, onLifecycle }) {
  if (!instance.settings.campaigns.enable) return <Message info>Campaigns are off. Turn them on under <Link to="/plugins">Plugins</Link>.</Message>;
  return <NeedsBot instance={instance} onLifecycle={onLifecycle} />;
}

function CampaignsHome ({ instance, client, onLifecycle }) {
  const ready = available(instance);
  const campaigns = useLoad(() => (ready ? client.campaigns() : Promise.resolve({ campaigns: [] })), [client, ready]);
  const rows = (campaigns.data && campaigns.data.campaigns) || [];
  return (
    <Page
      icon="bullhorn"
      title="Campaigns"
      summary="One direct message to many Discord members."
      actions={ready && <Button as={Link} to="/campaigns/new" size="small" primary>New campaign</Button>}
    >
      {!ready && <Unavailable instance={instance} onLifecycle={onLifecycle} />}
      {ready && !instance.settings.platforms.discord.members && (
        <Message warning>To reach people, turn on "List server members" for Discord under <Link to="/platforms">Platforms</Link>.</Message>
      )}
      {campaigns.error && <Message negative>{campaigns.error}</Message>}
      {ready && !campaigns.loading && !rows.length && <p>No campaigns yet.</p>}
      {rows.length > 0 && (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Campaign</Table.HeaderCell>
              <Table.HeaderCell>Status</Table.HeaderCell>
              <Table.HeaderCell>Sent</Table.HeaderCell>
              <Table.HeaderCell>Not delivered</Table.HeaderCell>
              <Table.HeaderCell>Opted out</Table.HeaderCell>
              <Table.HeaderCell>Created</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {rows.map((row) => (
              <Table.Row key={row.id}>
                <Table.Cell><Link to={`/campaigns/${row.id}`}>{row.title}</Link></Table.Cell>
                <Table.Cell><Status status={row.status} /></Table.Cell>
                <Table.Cell>{row.stats.sent}</Table.Cell>
                <Table.Cell>{row.stats.failed + row.stats.closed}</Table.Cell>
                <Table.Cell>{row.stats.stopped}</Table.Cell>
                <Table.Cell>{formatTime(row.createdAt)}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      )}
    </Page>
  );
}

function CampaignForm ({ client, onCreated }) {
  const [title, setTitle] = React.useState('');
  const [text, setText] = React.useState('');
  const [script, setScript] = React.useState('');
  const [filter, setFilter] = React.useState({ guilds: [], roles: [], excludeRoles: [] });
  const servers = useLoad(() => client.discordServers(), [client]);
  // Campaigns can run without scripts, whose list is then not served.
  const scripts = useLoad(() => client.scripts().catch(() => ({ scripts: [] })), [client]);
  const action = useAction();

  const guilds = (servers.data && servers.data.servers) || [];
  const chosen = filter.guilds.length ? guilds.filter((guild) => filter.guilds.includes(guild.id)) : guilds;
  const roles = chosen.flatMap((guild) => guild.roles.map((role) => ({ key: role.id, value: role.id, text: role.name, description: guilds.length > 1 ? guild.name : undefined })));
  const scriptOptions = ((scripts.data && scripts.data.scripts) || []).map((row) => ({ key: row.id, value: row.id, text: row.title }));
  const setGuilds = (value) => {
    // Roles belong to a server, so drop the ones whose server was taken out.
    const kept = new Set(guilds.filter((guild) => !value.length || value.includes(guild.id)).flatMap((guild) => guild.roles.map((role) => role.id)));
    setFilter({ guilds: value, roles: filter.roles.filter((id) => kept.has(id)), excludeRoles: filter.excludeRoles.filter((id) => kept.has(id)) });
  };

  const submit = () => action.run('save', async () => {
    const campaign = await client.createCampaign({
      title,
      content: script ? { type: 'script', text, script } : { type: 'message', text },
      filter: Object.assign({ platforms: ['discord'] }, filter)
    });
    onCreated(campaign.id);
  });

  return (
    <Form onSubmit={submit}>
      {servers.data && !servers.data.connected && <Message warning>Discord is not connected, so its servers and roles are not listed.</Message>}
      <Form.Field>
        <label htmlFor="campaign-title">Title</label>
        <Input id="campaign-title" value={title} onChange={(event, data) => setTitle(data.value)} />
        <div className="doorman-help">Only you see it.</div>
      </Form.Field>
      <Form.Field required>
        <label htmlFor="campaign-text">Message</label>
        <TextArea id="campaign-text" rows={6} maxLength={1800} value={text} onChange={(event, data) => setText(data.value)} />
      </Form.Field>
      {scriptOptions.length > 0 && (
        <Form.Field>
          <label>Start button</label>
          <Dropdown selection clearable fluid aria-label="Script the Start button opens" placeholder="None" options={scriptOptions} value={script} onChange={(event, data) => setScript(data.value)} />
          <div className="doorman-help">Adds a button that opens this script.</div>
        </Form.Field>
      )}
      <Form.Field>
        <label>Servers</label>
        <Dropdown selection multiple search fluid aria-label="Servers" placeholder="Every server the bot is in" options={guilds.map((guild) => ({ key: guild.id, value: guild.id, text: guild.name }))} value={filter.guilds} onChange={(event, data) => setGuilds(data.value)} />
      </Form.Field>
      <Form.Field>
        <label>Members with any of these roles</label>
        <Dropdown selection multiple search fluid aria-label="Members with any of these roles" placeholder="Everyone" options={roles} value={filter.roles} onChange={(event, data) => setFilter(Object.assign({}, filter, { roles: data.value }))} />
      </Form.Field>
      <Form.Field>
        <label>Except members with</label>
        <Dropdown selection multiple search fluid aria-label="Except members with" placeholder="No exceptions" options={roles} value={filter.excludeRoles} onChange={(event, data) => setFilter(Object.assign({}, filter, { excludeRoles: data.value }))} />
      </Form.Field>
      <Outcome action={action} />
      <Button primary type="submit" loading={!!action.busy} disabled={!!action.busy || !text.trim()}>Save draft</Button>
      <span className="doorman-help"> Nothing is sent until you preview it.</span>
    </Form>
  );
}

function CampaignPage ({ instance, client, onLifecycle }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = id === 'new';
  const ready = available(instance);
  const campaign = useLoad(() => (ready && !isNew ? client.campaign(id) : Promise.resolve(null)), [client, id, ready]);
  const [preview, setPreview] = React.useState(null);
  const [sendAt, setSendAt] = React.useState('');
  const [confirming, setConfirming] = React.useState(false);
  const action = useAction();
  const data = campaign.data;
  const status = data && data.status;

  React.useEffect(() => { setPreview(null); }, [id]);
  React.useEffect(() => {
    if (!['scheduled', 'sending'].includes(status)) return undefined;
    const timer = setInterval(campaign.reload, 5000);
    return () => clearInterval(timer);
  }, [status, campaign.reload]);

  const act = (name) => action.run(name, async () => { await client.campaignAction(id, name); setPreview(null); await campaign.reload(); });
  const look = () => action.run('preview', async () => { setPreview(await client.campaignAction(id, 'preview')); });
  const send = () => {
    setConfirming(false);
    return action.run('schedule', async () => {
      await client.campaignAction(id, 'schedule', { preview: preview.id, sendAt: sendAt ? new Date(sendAt).toISOString() : null });
      setPreview(null);
      await campaign.reload();
      return sendAt ? 'Scheduled.' : 'Sending. It goes out one message at a time.';
    });
  };
  const verb = sendAt ? 'Schedule' : 'Send';

  return (
    <Page
      icon="bullhorn"
      title={isNew ? 'New campaign' : ((data && data.title) || 'Campaign')}
      actions={<Button as={Link} to="/campaigns" size="small">All campaigns</Button>}
      loading={!isNew && campaign.loading && !data}
    >
      {!ready && <Unavailable instance={instance} onLifecycle={onLifecycle} />}
      {campaign.error && <Message negative>{campaign.error}</Message>}
      {ready && isNew && <CampaignForm client={client} onCreated={(created) => navigate(`/campaigns/${created}`)} />}
      {ready && !isNew && data && (
        <>
          <p><Status status={status} />{status === 'scheduled' ? ` Goes out ${formatTime(data.sendAt)}.` : ''}</p>
          <Message className="doorman-wrap">{data.content.text || `Opens the script "${data.content.script}".`}</Message>
          {status !== 'draft' && (
            <p>{plural(data.stats.sent, 'person', 'people')} reached, {data.stats.pending} waiting, {data.stats.failed + data.stats.closed} not delivered, {data.stats.stopped} opted out.</p>
          )}
          <Outcome action={action} />
          {status === 'draft' && <Button primary={!preview} loading={action.busy === 'preview'} disabled={!!action.busy} onClick={look}>{preview ? 'Preview again' : 'Preview who gets it'}</Button>}
          {['scheduled', 'sending'].includes(status) && <Button disabled={!!action.busy} onClick={() => act('pause')}>Pause</Button>}
          {status === 'paused' && <Button primary disabled={!!action.busy} onClick={() => act('resume')}>Resume</Button>}
          {['draft', 'scheduled', 'sending', 'paused'].includes(status) && <Button basic negative disabled={!!action.busy} onClick={() => act('cancel')}>Cancel campaign</Button>}
          {status === 'draft' && preview && (
            <div data-testid="campaign-preview">
              <Header as="h3">{plural(preview.reach, 'person gets', 'people get')} this message</Header>
              {preview.over && <Message warning>That is more than the limit of {preview.limit.toLocaleString()}. Make a narrower campaign, or raise the limit under <Link to="/settings">Settings</Link>.</Message>}
              {preview.optedOut > 0 && <p>{plural(preview.optedOut, 'person', 'people')} left out because they opted out.</p>}
              {preview.recipients.length > 0 && (
                <div className="doorman-recipients">
                  {preview.recipients.map((person, index) => <div key={index}>{person.name || 'Unknown name'} <span className="doorman-help">{person.sourceName}</span></div>)}
                </div>
              )}
              {preview.reach > 0 && !preview.over && (
                <Form onSubmit={() => setConfirming(true)}>
                  <Form.Field>
                    <label htmlFor="campaign-send-at">Send at</label>
                    <Input id="campaign-send-at" type="datetime-local" value={sendAt} onChange={(event, input) => setSendAt(input.value)} />
                    <div className="doorman-help">Leave empty to send now.</div>
                  </Form.Field>
                  <Button primary type="submit" loading={action.busy === 'schedule'} disabled={!!action.busy}>{verb} to {plural(preview.reach, 'person', 'people')}</Button>
                </Form>
              )}
              <Modal size="tiny" open={confirming} onClose={() => setConfirming(false)}>
                <Modal.Header>{verb} this campaign?</Modal.Header>
                <Modal.Content>
                  {plural(preview.reach, 'person gets', 'people get')} a direct message from the bot{sendAt ? ` at ${formatTime(sendAt)}` : ' now'}. Messages already sent cannot be taken back.
                </Modal.Content>
                <Modal.Actions>
                  <Button onClick={() => setConfirming(false)}>Not yet</Button>
                  <Button primary onClick={send}>{verb}</Button>
                </Modal.Actions>
              </Modal>
            </div>
          )}
        </>
      )}
    </Page>
  );
}

module.exports = { CampaignPage, CampaignsHome };
