import React from 'react';
import { navigate } from './route.js';

function isPlainLeftClick(event) {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export default function Header({ screen, mode, onModeChange, leaveCount = 0, live = null }) {
  const onLinkClick = (path) => (event) => {
    if (!isPlainLeftClick(event)) return;
    event.preventDefault();
    navigate(path);
  };

  const waiting = Number.isInteger(leaveCount) && leaveCount > 0 ? leaveCount : 0;

  return (
    <header>
      <div className="in">
        <h1>Lighthouse</h1>
        <nav className="tabs" aria-label="Screens">
          <a
            href="/"
            aria-current={screen === 'today' ? 'page' : undefined}
            onClick={onLinkClick('/')}
          >
            Today
          </a>
          <a
            href="/week"
            aria-current={screen === 'week' ? 'page' : undefined}
            onClick={onLinkClick('/week')}
          >
            Week
          </a>
          <a
            href="/leaves"
            aria-current={screen === 'leaves' ? 'page' : undefined}
            aria-label={
              waiting ? `Leaves, ${waiting} ${waiting === 1 ? 'request' : 'requests'} waiting` : undefined
            }
            onClick={onLinkClick('/leaves')}
          >
            Leaves
            {waiting ? <em className="bdg">{waiting}</em> : null}
          </a>
        </nav>

        <div className="live">
          {live?.text ? (
            <>
              <span
                className="dot"
                aria-hidden="true"
                style={{ '--c': `var(--${live.tone || 'off'})` }}
              />
              <span className="lvl" id="lvt">
                {live.text}
              </span>
              <span className="ws" id="lvs" aria-hidden="true">
                {live.short || live.text}
              </span>
            </>
          ) : null}
        </div>

        <div className="sg" role="group" aria-label="Appearance">
          <button
            type="button"
            data-mode="light"
            aria-label="Light"
            aria-pressed={mode === 'light'}
            onClick={() => onModeChange('light')}
          >
            <svg aria-hidden="true" className="ic" viewBox="0 0 20 20">
              <circle cx="10" cy="10" r="3.4" />
              <path d="M10 2v1.6M10 16.400v1.6M2 10h1.600M16.400 10h1.600M4.300 4.300l1.200 1.200M14.500 14.500l1.200 1.200M4.300 15.700l1.200-1.200M14.500 5.500l1.200-1.200" />
            </svg>
          </button>
          <button
            type="button"
            data-mode="dark"
            aria-label="Dark"
            aria-pressed={mode === 'dark'}
            onClick={() => onModeChange('dark')}
          >
            <svg aria-hidden="true" className="ic" viewBox="0 0 20 20">
              <path d="M16.500 12A7 7 0 0 1 8 3.500 7 7 0 1 0 16.500 12z" />
            </svg>
          </button>
        </div>

        <a
          id="gear"
          href="/settings"
          aria-label="Settings"
          title="Settings"
          aria-current={screen === 'settings' ? 'page' : undefined}
          onClick={onLinkClick('/settings')}
        >
          <svg aria-hidden="true" className="ic" style={{ width: 19, height: 19 }} viewBox="0 0 20 20">
            <path d="M3 6h8M15 6h2M3 14h2M9 14h8" />
            <circle cx="13" cy="6" r="2" />
            <circle cx="7" cy="14" r="2" />
          </svg>
        </a>
      </div>
    </header>
  );
}
