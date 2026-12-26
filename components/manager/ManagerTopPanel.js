'use strict';

const React = require('react');
const { Link, useLocation } = require('react-router-dom');
const { Button, Icon, Label, Segment } = require('semantic-ui-react');

const NAV = [
  { to: '/', text: 'Home', icon: 'home' },
  { to: '/platforms', text: 'Platforms', icon: 'plug' },
  { to: '/commands', text: 'Commands', icon: 'terminal' },
  { to: '/scripts', text: 'Scripts', icon: 'comments' },
  { to: '/campaigns', text: 'Campaigns', icon: 'bullhorn' },
  { to: '/network', text: 'Network', icon: 'sitemap' },
  { to: '/plugins', text: 'Plugins', icon: 'puzzle piece' },
  { to: '/settings', text: 'Settings', icon: 'cog' },
  { to: '/log', text: 'Log', icon: 'list' }
];

const PHASES = {
  running: { color: 'green', text: 'Running' },
  starting: { color: 'yellow', text: 'Starting' },
  stopping: { color: 'yellow', text: 'Stopping' },
  stopped: { color: 'grey', text: 'Stopped' }
};

/** Name, navigation, and the bot's start / stop controls; stays at the top like Hub's TopPanel. */
function ManagerTopPanel ({ instance, busy, onLifecycle }) {
  const { pathname } = useLocation();
  const phase = PHASES[instance.phase] || PHASES.stopped;
  const stopped = instance.phase === 'stopped';
  const active = (to) => (to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`));
  return (
    <Segment className="doorman-top-panel">
      <div className="doorman-top-row">
        <strong className="doorman-name">{instance.settings.name}</strong>
        <Label color={phase.color} size="small" data-testid="bot-phase">{phase.text}</Label>
        <span className="doorman-spacer" />
        {stopped
          ? <Button size="small" primary loading={busy} disabled={busy} onClick={() => onLifecycle('start')}><Icon name="play" />Start</Button>
          : (
            <Button.Group size="small">
              <Button disabled={busy || instance.phase !== 'running'} onClick={() => onLifecycle('restart')}><Icon name="redo" />Restart</Button>
              <Button disabled={busy || instance.phase !== 'running'} onClick={() => onLifecycle('stop')}><Icon name="stop" />Stop</Button>
            </Button.Group>
          )}
      </div>
      <nav aria-label="Pages">
        {NAV.map((item) => (
          <Button
            key={item.to}
            as={Link}
            to={item.to}
            size="small"
            basic={!active(item.to)}
            primary={active(item.to)}
            aria-current={active(item.to) ? 'page' : undefined}
          >
            <Icon name={item.icon} aria-hidden="true" />{item.text}
          </Button>
        ))}
      </nav>
    </Segment>
  );
}

module.exports = ManagerTopPanel;
