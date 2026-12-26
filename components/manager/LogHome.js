'use strict';

const React = require('react');
const { Checkbox, Message, Table } = require('semantic-ui-react');

const { Page, formatTime, useLoad } = require('./common');

/** What the bot reported since Doorman opened. Never what people wrote. */
function LogHome ({ client, logTick }) {
  const [onlyProblems, setOnlyProblems] = React.useState(false);
  const log = useLoad(() => client.logs(0), [client, logTick]);
  const entries = ((log.data && log.data.entries) || []).filter((entry) => !onlyProblems || entry.level !== 'info').reverse();
  return (
    <Page
      icon="list"
      title="Log"
      summary="What the bot reported since Doorman opened, newest first. Messages people write are not logged here."
      actions={<Checkbox toggle label="Only problems" checked={onlyProblems} onChange={(event, data) => setOnlyProblems(data.checked)} />}
    >
      {log.error && <Message negative>{log.error}</Message>}
      {log.data && !entries.length && <p>Nothing to show.</p>}
      <Table basic="very" compact>
        <Table.Body>
          {entries.map((entry) => (
            <Table.Row key={entry.id} negative={entry.level === 'error'} warning={entry.level === 'warning'}>
              <Table.Cell collapsing verticalAlign="top">{formatTime(entry.at)}</Table.Cell>
              <Table.Cell className="doorman-wrap">{entry.text}</Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
    </Page>
  );
}

module.exports = LogHome;
