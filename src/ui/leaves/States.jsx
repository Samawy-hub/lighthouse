import React from 'react';
import { navigate } from '../route.js';
import Photo from '../parts/Photo.jsx';
import { Bar } from '../parts/Shapes.jsx';
import { formatDayLong } from '../parts/format.js';

/** First load on a device: shapes in place of content. */
export function LeavesShapes({ today, team, step }) {
  const rows = team?.length ? team : Array.from({ length: 6 }, (_, i) => ({ id: `row${i}` }));
  return (
    <>
      <section className="hero ld" aria-busy="true">
        <div className="a">
          <div>
            <p className="dim">{formatDayLong(today)}</p>
            <h2>Getting leave</h2>
          </div>
          <div role="status">
            <span className="dim">
              Reading {step.name}, {step.at} of {step.of}
            </span>
            <div className="pb" aria-hidden="true">
              <i style={{ width: `${(step.at / step.of) * 100}%` }} />
            </div>
          </div>
        </div>
        <div className="ch" aria-hidden="true">
          <Bar height={104} />
        </div>
        <div className="k" style={{ '--n': 3 }}>
          {[0, 1, 2].map((i) => (
            <div key={i}>
              <Bar width="26px" height={24} />
              <span>
                <Bar width="88px" />
              </span>
            </div>
          ))}
        </div>
      </section>
      <section className="pn" aria-busy="true">
        <div className="ph2">
          <Bar width="160px" height={14} />
        </div>
        {rows.map((p) => (
          <div className="lr" key={p.id}>
            <span className="wh">
              {p.name ? (
                <>
                  <Photo person={p} size={28} />
                  <span>{p.name}</span>
                </>
              ) : (
                <Bar width="110px" />
              )}
            </span>
            <Bar height={22} />
          </div>
        ))}
      </section>
    </>
  );
}

export function LeavesFailed({ today, offline, onRetry }) {
  return (
    <section className="hero dn">
      <div>
        <p className="dim">{formatDayLong(today)}</p>
        <h2>Leave didn&apos;t load</h2>
        <p>
          {offline
            ? 'Lighthouse got no answer. Check your internet connection, or try again in a minute.'
            : "ClickUp didn't answer. Try again in a minute."}
        </p>
        <div className="ln">
          <button type="button" className="bt" onClick={onRetry}>
            Try again
          </button>
          <a className="bt gh" href="https://app.clickup.com/" target="_blank" rel="noopener noreferrer">
            Open ClickUp
          </a>
        </div>
      </div>
    </section>
  );
}

export function NobodyChosen() {
  const open = (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate('/settings');
  };
  return (
    <div className="nil pn">
      <b>Nobody is chosen yet</b>
      <p>Choose who to watch in Settings to see their leave.</p>
      <a href="/settings" className="bt go" onClick={open}>
        Open Settings
      </a>
    </div>
  );
}
