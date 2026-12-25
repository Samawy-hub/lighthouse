import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useModel } from '../useModel.js';
import { WarnIcon } from './Icons.jsx';
import { formatClock } from './format.js';
import './notes.css';

const SOURCE_COPY = {
  services: ["Services didn't load.", "Stuck books don't include them."],
  books: ["Books didn't load.", 'Stuck books and book counts are not known.'],
  projects: ["Projects didn't load.", 'Service due dates may be missing.'],
  leave: ["Leave didn't load.", 'Leave requests and balances are not known.'],
  home: ["Work-from-home days didn't load.", ''],
  today: ["Today's hours didn't load.", ''],
  older: ["Earlier hours didn't load.", ''],
  timers: ["Running timers didn't load.", ''],
  members: ["People didn't load.", ''],
};

function latestTimestamp(entries, allEntries) {
  const fromFailed = entries
    .map(([, s]) => s?.at)
    .filter((t) => typeof t === 'number' && Number.isFinite(t));
  if (fromFailed.length > 0) return Math.max(...fromFailed);
  const fromAll = allEntries
    .map(([, s]) => s?.at)
    .filter((t) => typeof t === 'number' && Number.isFinite(t));
  return fromAll.length > 0 ? Math.max(...fromAll) : null;
}

export function pickTrouble(status, signedOut) {
  const allEntries = Object.entries(status || {});
  const failed = allEntries.filter(([, s]) => s?.state === 'failed');
  const codes = new Set(failed.map(([, s]) => s?.code).filter(Boolean));
  const lastAt = latestTimestamp(failed, allEntries);

  // Strict worst-first priority; one note at a time for the whole page.
  if (signedOut || codes.has('signed_out')) {
    return { kind: 'signed_out', pageWide: true, lastAt };
  }
  if (codes.has('key_refused')) {
    return { kind: 'key_refused', pageWide: true, lastAt };
  }
  if (codes.has('not_set_up')) {
    return { kind: 'not_set_up', pageWide: true, lastAt };
  }
  if (codes.has('refused')) {
    return { kind: 'refused', pageWide: true, lastAt };
  }
  if (failed.length === 0) {
    return null;
  }

  const anyOk = allEntries.some(([, s]) => s?.state === 'ok');
  const isSingleSource =
    failed.length === 1 &&
    failed[0][0] !== 'store' &&
    anyOk &&
    !codes.has('slow_down');

  if (isSingleSource) {
    const [sourceKey, sourceStatus] = failed[0];
    return {
      kind: 'single',
      sourceKey,
      code: sourceStatus?.code || 'clickup_down',
      pageWide: false,
      lastAt: typeof sourceStatus?.at === 'number' ? sourceStatus.at : null,
    };
  }

  if (codes.has('offline')) {
    return { kind: 'offline', pageWide: true, lastAt };
  }
  if (codes.has('clickup_down')) {
    return { kind: 'clickup_down', pageWide: true, lastAt };
  }
  if (codes.has('slow_down')) {
    return { kind: 'slow_down', pageWide: true, lastAt };
  }

  return { kind: 'clickup_down', pageWide: true, lastAt };
}

export default function Notes() {
  const { status, signedOut, retry } = useModel();
  const [trying, setTrying] = useState(false);
  const lastTroubleRef = useRef(null);

  const trouble = useMemo(() => pickTrouble(status, signedOut), [status, signedOut]);
  const anyLoading = useMemo(
    () => Object.values(status || {}).some((s) => s?.state === 'loading'),
    [status],
  );

  // Remember the last trouble briefly while a retry is in flight so "Trying…" stays visible.
  if (trouble) {
    lastTroubleRef.current = trouble;
  } else if (!trying || !anyLoading) {
    lastTroubleRef.current = null;
  }

  useEffect(() => {
    if (!trying) return;
    if (!anyLoading || trouble) {
      setTrying(false);
    }
  }, [trying, anyLoading, trouble]);

  // Mark document as stale when whole-page trouble leaves old cached data on screen.
  const pageStale = Boolean(trouble && trouble.pageWide && trouble.lastAt != null);
  const staleTimeLabel = pageStale ? formatClock(trouble.lastAt) : '';

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const root = document.documentElement;
    if (pageStale) {
      root.dataset.stale = '1';
      root.dataset.staleAt = staleTimeLabel;
    } else {
      delete root.dataset.stale;
      delete root.dataset.staleAt;
    }
    return () => {
      delete root.dataset.stale;
      delete root.dataset.staleAt;
    };
  }, [pageStale, staleTimeLabel]);

  const active = trouble || (trying && anyLoading ? lastTroubleRef.current : null);
  if (!active) return null;

  const handleRetry = () => {
    setTrying(true);
    retry();
  };

  if (active.kind === 'signed_out') {
    const isFirstVisit = active.lastAt == null; // nothing was ever loaded on this device
    return (
      <section className="nb">
        <WarnIcon />
        <div>
          <b role="status">{isFirstVisit ? 'Sign in to Lighthouse' : 'Your session ended'}</b>
          <p>{isFirstVisit ? 'Use your Google account to continue.' : 'Sign in again to keep updating Lighthouse.'}</p>
        </div>
        {/* A plain link in the same window: an installed iPhone app loses its cookies in any other. */}
        <a className="bt" href="/api/login">
          {isFirstVisit ? 'Sign in' : 'Sign in again'}
        </a>
      </section>
    );
  }

  if (active.kind === 'key_refused') {
    return (
      <section className="nb red">
        <WarnIcon />
        <div>
          <b role="status">Lighthouse needs a new ClickUp key</b>
          <p>
            {active.lastAt != null
              ? `ClickUp stopped accepting the key at ${formatClock(active.lastAt)}, and nothing has updated since.`
              : 'ClickUp refused the key, so nothing can update until it is replaced.'}
          </p>
          <ol>
            <li>
              In ClickUp, open <b>Settings</b>, then <b>Apps</b>, and make a new key in ClickUp.
            </li>
            <li>Save it as the server&apos;s secret.</li>
          </ol>
        </div>
        <a className="bt" href="https://app.clickup.com" target="_blank" rel="noopener noreferrer">
          Open ClickUp
        </a>
      </section>
    );
  }

  if (active.kind === 'not_set_up') {
    return (
      <section className="nb red">
        <WarnIcon />
        <div>
          <b role="status">Lighthouse isn&apos;t set up yet</b>
          <p>The server is missing part of its configuration, so it can&apos;t read ClickUp yet.</p>
        </div>
      </section>
    );
  }

  if (active.kind === 'refused') {
    return (
      <section className="nb red">
        <WarnIcon />
        <div>
          <b role="status">Access was refused</b>
          <p>This account is not allowed to open Lighthouse.</p>
        </div>
        <a className="bt" href="/api/login">
          Sign in again
        </a>
      </section>
    );
  }

  if (active.kind === 'single') {
    const [head, tail] = SOURCE_COPY[active.sourceKey] || [
      `${active.sourceKey} didn't load.`,
      '',
    ];
    const timeNote = active.lastAt != null ? ` Showing data from ${formatClock(active.lastAt)}.` : '';
    return (
      <section className="nb">
        <WarnIcon />
        <div role="status">
          <b>{head}</b>{' '}
          {tail || timeNote ? (
            <span className="mut">
              {tail}
              {timeNote}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          className="bt"
          data-try="1"
          disabled={trying}
          onClick={handleRetry}
        >
          {trying ? 'Trying…' : 'Try again'}
        </button>
      </section>
    );
  }

  if (active.kind === 'offline') {
    return (
      <section className="nb">
        <WarnIcon />
        <div>
          <b role="status">Can&apos;t reach the server</b>
          <p>
            {active.lastAt != null
              ? `This is how things stood at ${formatClock(active.lastAt)}. Check your internet connection.`
              : "Lighthouse can't reach the server. Check your internet connection and try again."}
          </p>
        </div>
        <button
          type="button"
          className="bt"
          data-try="1"
          disabled={trying}
          onClick={handleRetry}
        >
          {trying ? 'Trying…' : 'Try again'}
        </button>
      </section>
    );
  }

  if (active.kind === 'slow_down') {
    return (
      <section className="nb">
        <WarnIcon />
        <div>
          <b role="status">ClickUp asked us to slow down</b>
          <p>
            {active.lastAt != null ? `This is how things stood at ${formatClock(active.lastAt)}. ` : ''}
            Lighthouse will try again by itself.
          </p>
        </div>
        <button
          type="button"
          className="bt"
          data-try="1"
          disabled={trying}
          onClick={handleRetry}
        >
          {trying ? 'Trying…' : 'Try now'}
        </button>
      </section>
    );
  }

  // clickup_down
  return (
    <section className="nb">
      <WarnIcon />
      <div>
        <b role="status">ClickUp isn&apos;t answering</b>
        <p>
          {active.lastAt != null
            ? `This is how things stood at ${formatClock(active.lastAt)}.`
            : "ClickUp isn't answering right now. Try again in a minute."}
        </p>
      </div>
      <button
        type="button"
        className="bt"
        data-try="1"
        disabled={trying}
        onClick={handleRetry}
      >
        {trying ? 'Trying…' : 'Try now'}
      </button>
    </section>
  );
}
