import React from 'react';
import { cairoDay } from '../../rules/time.js';
import { formatClock, formatDayShort } from '../parts/format.js';
import Text from '../parts/Text.jsx';
import { connection } from './connection.js';
import { Box, Row, Switch } from './fields.jsx';

const LATE_MINUTES = 3 * 60;

/** The note at the top of the page tells the trouble; this adds what to do on the server. */
function KeySteps() {
  return (
    <div className="rst">
      <ol>
        <li>
          In ClickUp, open <b>Settings</b>, then <b>Apps</b>, and make a new token. That is the key.
        </li>
        <li>
          Save it as the server&apos;s secret <b>CLICKUP_API_KEY</b>: from the project&apos;s <b>server</b> folder, run{' '}
          <code>npx wrangler@4 secret put CLICKUP_API_KEY --config wrangler.local.toml</code> and paste the key when it asks.
        </li>
        <li>Reload this page.</li>
      </ol>
    </div>
  );
}

function LastRun({ jobs, now }) {
  // A standing rule that ran says nothing about recording.
  const at = Math.max(0, ...jobs.filter((job) => !job.name.startsWith('rule:')).map((job) => job.last_ok ?? 0));
  let text = 'No good run yet';
  if (at) {
    const day = cairoDay(at);
    text = day === cairoDay(now) ? formatClock(at) : `${formatDayShort(day)}, ${formatClock(at)}`;
  }
  const isLate = !at || Math.floor((now - at) / 60_000) > LATE_MINUTES;
  return (
    <Row title="Last recording" note="The server notes changes every 10 minutes">
      <b id="lastrun" className={isLate ? 'bad' : undefined}>
        {text}
      </b>
    </Row>
  );
}

export default function ClickUp({ s, lists, jobs, status, signedOut, now, change }) {
  const link = connection(status, signedOut);
  const flip = (key) =>
    change((old) => {
      const hidden = old.hiddenLists.filter((one) => one !== key);
      return { ...old, hiddenLists: hidden.length < old.hiddenLists.length ? hidden : [...hidden, key] };
    });

  return (
    <Box
      title="ClickUp"
      id="b-cu"
      extra={
        <span className="ln sm mut" id="cus">
          <span className="dot" aria-hidden="true" style={{ '--c': `var(--${link.tone})` }} />
          {link.text}
        </span>
      }
    >
      {link.isKeyRefused ? <KeySteps /> : null}
      {lists
        .filter((list) => ['books', 'services', 'counts'].includes(list.kind))
        .map((list) => (
          <Row key={list.key} title={<Text as="b" text={list.name} />}>
            <Switch on={!s.hiddenLists.includes(list.key)} label={`Read ${list.name}`} onClick={() => flip(list.key)} />
          </Row>
        ))}
      <LastRun jobs={jobs} now={now} />
      <p className="hint foot">
        Lighthouse reads ClickUp every few seconds while it is open, and counts the long waiting lists, like the backlog,
        once a day. It does only three things there: it sends the messages you write, it answers leave requests, and it
        logs the leave you enter.
      </p>
    </Box>
  );
}
