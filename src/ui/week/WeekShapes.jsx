import React from 'react';
import { Bar } from '../parts/Shapes.jsx';
import Photo from '../parts/Photo.jsx';
import Text from '../parts/Text.jsx';
import { weekdayShort } from '../parts/format.js';

export default function WeekShapes({
  isLast,
  rangeText,
  toggleNode,
  targetNode,
  statusText,
  progress = 40,
  people = null,
  fallbackDays,
}) {
  const rows = Array.isArray(people) && people.length > 0 ? people : Array.from({ length: 6 }, (_, i) => ({ id: `sk-${i}` }));
  const hasRealPeople = Array.isArray(people) && people.length > 0;
  const cols = fallbackDays.length;

  return (
    <>
      <div className="bar">
        <h2>
          {isLast ? 'Last week' : 'This week'}
          {rangeText ? (
            <>
              {' '}
              <span>{rangeText}</span>
            </>
          ) : null}
        </h2>
        {toggleNode}
        {targetNode}
        <div className="lw">
          <div role="status">
            <span className="dim">{statusText}</span>
            <div className="pb" aria-hidden="true">
              <i style={{ width: `${Math.max(10, Math.min(100, progress))}%` }} />
            </div>
          </div>
        </div>
      </div>

      <section className="pn" aria-busy="true">
        {rows.map((person) => (
          <div key={person.id} className={`wk${isLast ? ' rd' : ''}`}>
            <span className="wh">
              {hasRealPeople ? (
                <>
                  <Photo person={person} size={36} />
                  <Text as="b" text={person.name} />
                </>
              ) : (
                <>
                  <i className="sk ph" style={{ '--z': '36px', height: '36px' }} />
                  <Bar width="110px" height={14} />
                </>
              )}
            </span>

            <div
              className="dy"
              style={cols !== 5 ? { gridTemplateColumns: `repeat(${cols},minmax(0,1fr))` } : undefined}
            >
              {fallbackDays.map((day) => (
                <div key={day}>
                  <Bar width="70%" height={12} />
                  <Bar width="100%" height={6} />
                  <small>{weekdayShort(day)}</small>
                </div>
              ))}
            </div>

            <span className="tot">
              <Bar width="64px" height={12} />
            </span>

            <span className="stt">
              <Bar width="72px" height={12} />
            </span>

            {isLast ? null : <span />}
          </div>
        ))}
      </section>
    </>
  );
}
