'use strict';

const React = require('react');
const { BrowserRouter, Navigate, Route, Routes } = require('react-router-dom');
const { Button, Container, Form, Header, Input, Message, Segment } = require('semantic-ui-react');

const Bridge = require('@fabric/hub/components/Bridge');

const { createManagerClient, readAdminToken, saveAdminToken } = require('../functions/managerClient');
const { parseGenericContent } = require('./DoormanInterface');
const ManagerTopPanel = require('./manager/ManagerTopPanel');
const ManagerHome = require('./manager/ManagerHome');
const PlatformsHome = require('./manager/PlatformsHome');
const CommandsHome = require('./manager/CommandsHome');
const NetworkHome = require('./manager/NetworkHome');
const PluginsHome = require('./manager/PluginsHome');
const SettingsHome = require('./manager/SettingsHome');
const LogHome = require('./manager/LogHome');
const Onboarding = require('./manager/Onboarding');
const { ScriptPage, ScriptsHome } = require('./manager/ScriptsHome');
const { CampaignPage, CampaignsHome } = require('./manager/CampaignsHome');

const REFRESH_MS = 15000;
const EVENT_DELAY_MS = 400;

function TokenPrompt ({ rejected, onToken }) {
  const [value, setValue] = React.useState('');
  return (
    <Container text>
      <Segment>
        <Header as="h2">Manage this bot</Header>
        {rejected && <Message negative role="alert">That token was not accepted.</Message>}
        <Form onSubmit={() => onToken(value.trim())}>
          <Form.Field>
            <label htmlFor="admin-token">Admin token</label>
            <Input id="admin-token" type="password" autoComplete="off" value={value} onChange={(event, data) => setValue(data.value)} />
            <div className="doorman-help">It is in the <code>admin-token</code> file in Doorman's data folder. Doorman prints the path when it starts.</div>
          </Form.Field>
          <Button primary type="submit" disabled={!value.trim()}>Continue</Button>
        </Form>
      </Segment>
    </Container>
  );
}

/**
 * Pages for managing one Doorman (`services/manager.js`): asks for the admin
 * token (the desktop app supplies it), then keeps the instance current from
 * live events on the Hub Bridge, with a slow poll behind them.
 */
function ManagerInterface () {
  const [token, setToken] = React.useState(null);
  const [rejected, setRejected] = React.useState(false);
  const [instance, setInstance] = React.useState(null);
  const [error, setError] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [logTick, setLogTick] = React.useState(0);
  const client = React.useMemo(() => (token ? createManagerClient(token) : null), [token]);
  const desktop = !!window.doormanDesktop;

  React.useEffect(() => { readAdminToken().then((saved) => setToken(saved || '')); }, []);

  const turn = React.useRef(0);
  const take = React.useCallback((next) => { turn.current++; setInstance(next); setError(null); }, []);
  const fail = React.useCallback((problem) => {
    if (problem.status === 401) {
      setRejected(true);
      setInstance(null);
      if (!desktop) saveAdminToken('');
      setToken('');
    } else {
      setError(problem.message);
    }
  }, [desktop]);
  const reload = React.useCallback(async () => {
    if (!client) return;
    const mine = ++turn.current;
    try {
      const next = await client.instance();
      // A save or a later load already brought something newer.
      if (mine === turn.current) take(next);
    } catch (problem) {
      if (mine === turn.current) fail(problem);
    }
  }, [client, fail, take]);

  React.useEffect(() => {
    if (!client) return undefined;
    reload();
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [client, reload]);

  // Many events can land at once (a busy channel); load once for a burst.
  const pending = React.useRef(null);
  const onCapture = React.useCallback((captured) => {
    if (!captured || captured.type !== 'GenericMessage') return;
    const parsed = parseGenericContent(captured.content);
    if (!parsed || parsed.type !== 'DoormanEvent' || !parsed.object) return;
    if (parsed.object.kind === 'log') setLogTick((tick) => tick + 1);
    if (pending.current) return;
    pending.current = setTimeout(() => { pending.current = null; reload(); }, EVENT_DELAY_MS);
  }, [reload]);
  React.useEffect(() => () => clearTimeout(pending.current), []);

  const onLifecycle = async (action) => {
    setBusy(true);
    try {
      take(await client.lifecycle(action));
    } catch (problem) {
      fail(problem);
    }
    setBusy(false);
  };
  const onSave = async (settings, secrets) => {
    const answer = await client.save(settings, secrets);
    take(answer.instance);
    return answer;
  };

  if (token === null) return <Container><Segment loading padded="very" /></Container>;
  if (!token) {
    if (desktop) return <Container text><Message negative>Doorman could not open this page. Quit and open it again.</Message></Container>;
    return <TokenPrompt rejected={rejected} onToken={(value) => { saveAdminToken(value); setRejected(false); setToken(value); }} />;
  }
  if (!instance) {
    return <Container>{error ? <Message negative>{error}</Message> : <Segment loading padded="very" />}</Container>;
  }

  const page = { instance, client, onLifecycle, onSave, onReload: reload };
  return (
    <BrowserRouter>
      <Container>
        <Bridge responseCapture={onCapture} />
        <ManagerTopPanel instance={instance} busy={busy} onLifecycle={onLifecycle} />
        {error && <Message negative role="alert">{error}</Message>}
        {instance.problem && <Message negative role="alert"><Message.Header>The bot did not start</Message.Header><p>{instance.problem}</p></Message>}
        {!instance.settings.configured && <Onboarding instance={instance} onSave={onSave} onLifecycle={onLifecycle} />}
        <Routes>
          <Route path="/" element={<ManagerHome {...page} />} />
          <Route path="/platforms" element={<PlatformsHome {...page} />} />
          <Route path="/commands" element={<CommandsHome {...page} />} />
          <Route path="/scripts" element={<ScriptsHome {...page} />} />
          <Route path="/scripts/:id" element={<ScriptPage {...page} />} />
          <Route path="/campaigns" element={<CampaignsHome {...page} />} />
          <Route path="/campaigns/:id" element={<CampaignPage {...page} />} />
          <Route path="/network" element={<NetworkHome {...page} />} />
          <Route path="/plugins" element={<PluginsHome {...page} />} />
          <Route path="/settings" element={<SettingsHome {...page} onSignOut={desktop ? null : () => { saveAdminToken(''); setInstance(null); setToken(''); }} />} />
          <Route path="/log" element={<LogHome {...page} logTick={logTick} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Container>
    </BrowserRouter>
  );
}

module.exports = ManagerInterface;
