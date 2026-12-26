'use strict';

const React = require('react');
const { Button, Checkbox, Form, Header, Icon, Input, Label, Message, Segment, TextArea } = require('semantic-ui-react');

/** Loads on mount and whenever `keys` change; `reload` loads again. */
function useLoad (load, keys) {
  const [state, setState] = React.useState({ data: null, error: null, loading: true });
  const latest = React.useRef(0);
  const reload = React.useCallback(() => {
    const turn = ++latest.current;
    setState((previous) => Object.assign({}, previous, { loading: true }));
    return load().then(
      (data) => { if (turn === latest.current) setState({ data, error: null, loading: false }); },
      (error) => { if (turn === latest.current) setState((previous) => ({ data: previous.data, error: error.message, loading: false })); }
    );
  }, keys);
  React.useEffect(() => {
    reload();
    return () => { latest.current++; };
  }, [reload]);
  return Object.assign({ reload }, state);
}

/** Runs one action at a time and keeps its outcome for {@link Outcome}. */
function useAction () {
  const [state, setState] = React.useState({ busy: null, error: null, done: null });
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const run = async (name, job) => {
    setState({ busy: name, error: null, done: null });
    try {
      const done = await job();
      if (mounted.current) setState({ busy: null, error: null, done: typeof done === 'string' ? done : null });
      return true;
    } catch (error) {
      if (mounted.current) setState({ busy: null, error: error.message, done: null });
      return false;
    }
  };
  return Object.assign({ run }, state);
}

function Outcome ({ action }) {
  if (action.error) return <Message negative role="alert">{action.error}</Message>;
  if (action.done) return <Message positive role="status">{action.done}</Message>;
  return null;
}

/** What to tell the operator after settings were saved. */
function savedText (answer) {
  return ['Saved.'].concat(answer.restarted && answer.instance.phase === 'running' ? 'The bot restarted to apply it.' : [], answer.notes).join(' ');
}

function Page ({ icon, title, summary, actions, children, loading }) {
  return (
    <Segment loading={!!loading} className="doorman-page">
      <div className="doorman-page-head">
        <Header as="h2">
          <Icon name={icon} aria-hidden="true" />
          <Header.Content>
            {title}
            {summary && <Header.Subheader>{summary}</Header.Subheader>}
          </Header.Content>
        </Header>
        {actions && <div>{actions}</div>}
      </div>
      {children}
    </Segment>
  );
}

/**
 * One input for a catalog field (`{ name, type, label, help, placeholder, required }`). Secrets are
 * write-only: `isSet` says one is saved, and leaving the input empty keeps it.
 */
function Field ({ prefix, field, value, isSet, onChange }) {
  const id = `${prefix}-${field.name}`;
  if (field.type === 'boolean') {
    return (
      <Form.Field>
        <Checkbox id={id} label={field.label} checked={value === true} onChange={(event, data) => onChange(data.checked)} />
        {field.help && <div className="doorman-help">{field.help}</div>}
      </Form.Field>
    );
  }
  let input;
  if (field.type === 'list') {
    input = <TextArea id={id} rows={4} className="doorman-mono" value={(value || []).join('\n')} onChange={(event, data) => onChange(data.value.split('\n'))} />;
  } else if (field.type === 'secret') {
    input = (
      <Input
        id={id}
        type="password"
        autoComplete="off"
        placeholder={isSet && value !== null ? 'Saved. Leave empty to keep it.' : (value === null ? 'Will be removed when you save.' : '')}
        value={value || ''}
        onChange={(event, data) => onChange(data.value || undefined)}
        action={isSet && value !== null ? { type: 'button', content: 'Remove', onClick: () => onChange(null) } : undefined}
      />
    );
  } else {
    input = (
      <Input
        id={id}
        type={field.type === 'number' ? 'number' : 'text'}
        placeholder={field.placeholder}
        value={value == null ? '' : value}
        onChange={(event, data) => onChange(field.type === 'number' && data.value !== '' ? Number(data.value) : data.value)}
      />
    );
  }
  return (
    <Form.Field required={field.required}>
      <label htmlFor={id}>{field.label}</label>
      {input}
      {field.help && <div className="doorman-help">{field.help}</div>}
    </Form.Field>
  );
}

const STATES = {
  connected: { color: 'green', text: 'Connected' },
  connecting: { color: 'yellow', text: 'Connecting' },
  failed: { color: 'red', text: 'Not connected' },
  stopped: { color: null, text: 'Bot is stopped' },
  off: { color: null, text: 'Off' }
};

function StateLabel ({ state }) {
  const { color, text } = STATES[state] || STATES.off;
  return <Label color={color || undefined} basic={!color} size="small">{text}</Label>;
}

function NeedsBot ({ instance, onLifecycle }) {
  return (
    <Message info>
      <p>Start the bot to use this page.</p>
      <Button size="small" primary disabled={instance.phase !== 'stopped'} onClick={() => onLifecycle('start')}>Start the bot</Button>
    </Message>
  );
}

function formatTime (value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : '';
}

module.exports = { Field, NeedsBot, Outcome, Page, StateLabel, formatTime, savedText, useAction, useLoad };
