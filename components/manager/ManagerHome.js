'use strict';

const React = require('react');
const { Link } = require('react-router-dom');
const { Header, List, Message, Statistic, Table } = require('semantic-ui-react');

const { ReportView } = require('../DoormanInterface');
const { Page, StateLabel, formatTime, useLoad } = require('./common');

const COUNTS = [['message', 'Messages'], ['response', 'Replies'], ['command', 'Commands'], ['join', 'Voice joins'], ['user', 'Users seen']];

function ManagerHome ({ instance, client }) {
  const { status } = instance;
  const enabled = instance.platforms.filter((platform) => platform.state !== 'off');
  const running = instance.phase === 'running';
  const report = useLoad(() => (running ? client.report() : Promise.resolve(null)), [client, running, status.startedAt]);
  const plugins = (report.data && report.data.plugins) || {};
  // Scripts and campaigns have pages of their own.
  const reports = Object.entries(plugins).filter(([name]) => !['scripts', 'campaigns', 'network'].includes(name));
  const asked = plugins.network && plugins.network.sensemaker;
  return (
    <Page
      icon="home"
      title="Home"
      summary={status.startedAt && running ? `Running since ${formatTime(status.startedAt)}` : 'The bot is not running.'}
    >
      {!enabled.length && (
        <Message info>
          The bot has nowhere to chat yet. <Link to="/platforms">Connect a platform</Link>.
        </Message>
      )}
      {running && (
        <Statistic.Group size="tiny" widths={COUNTS.length}>
          {COUNTS.map(([kind, label]) => (
            <Statistic key={kind}>
              <Statistic.Value>{(status.counts[kind] || 0).toLocaleString()}</Statistic.Value>
              <Statistic.Label>{label}</Statistic.Label>
            </Statistic>
          ))}
        </Statistic.Group>
      )}
      {enabled.length > 0 && (
        <>
          <Header as="h3">Platforms</Header>
          <Table basic="very" compact>
            <Table.Body>
              {enabled.map((platform) => {
                const live = status.services.find((service) => service.name === platform.id);
                return (
                  <Table.Row key={platform.id}>
                    <Table.Cell collapsing><strong>{platform.name}</strong></Table.Cell>
                    <Table.Cell collapsing><StateLabel state={platform.state} /></Table.Cell>
                    <Table.Cell>{platform.error || (live ? `${(live.counts.message || 0).toLocaleString()} messages` : '')}</Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table>
        </>
      )}
      {status.commands.length + status.triggers.length > 0 && (
        <>
          <Header as="h3">Commands</Header>
          <List horizontal className="doorman-mono">
            {status.commands.map((name) => <List.Item key={`/${name}`}>/{name}</List.Item>)}
            {status.triggers.map((name) => <List.Item key={name}>{status.trigger}{name}</List.Item>)}
          </List>
        </>
      )}
      {asked && (
        <>
          <Header as="h3">Sensemaker</Header>
          <p>{asked.asked.toLocaleString()} asked, {asked.answered.toLocaleString()} answered, {asked.failed.toLocaleString()} failed since the bot started.</p>
        </>
      )}
      {reports.map(([name, value]) => (
        <div key={name} className="doorman-section">
          <Header as="h3">{name.charAt(0).toUpperCase() + name.slice(1)}</Header>
          <ReportView report={value} />
        </div>
      ))}
    </Page>
  );
}

module.exports = ManagerHome;
