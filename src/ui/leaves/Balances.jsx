import React from 'react';
import { openPerson } from '../route.js';
import Photo from '../parts/Photo.jsx';
import { formatDateMonth, formatDays } from '../parts/format.js';

function Balance({ row, person, month, homeKnown }) {
  const { annual, booked, sick, home, loses } = row;
  const used = annual.used - booked;
  const part = (days) => `${annual.total > 0 ? (Math.max(0, days) / annual.total) * 100 : 0}%`;
  return (
    <div className="bl">
      <button type="button" className="wh" data-open={person.id} onClick={() => openPerson(person.id)}>
        <Photo person={person} size={32} />
        <span>
          <b>{person.name}</b>{' '}
          <span className="sm mut">
            {used} used{booked > 0 ? `, ${booked} booked` : ''}
            {sick.used > 0 ? `, ${sick.used} of them sick` : ''}
            {' · '}
            {homeKnown ? home.used : '?'} of {home.total} at home in {month}
          </span>
        </span>
      </button>
      <div>
        <div className="rw2 sm">
          <span>
            <b>{annual.left}</b> <span className="mut">of {annual.total} left</span>
          </span>
          {loses > 0 ? <b className="warn">{loses} lost on 31 Dec</b> : null}
        </div>
        <div
          className="bb"
          role="img"
          aria-label={`${formatDays(used)} used, ${booked} booked`}
          title={`${used} used, ${booked} booked`}
        >
          <i style={{ width: part(annual.left - loses) }} />
          {loses > 0 ? <i style={{ width: part(loses) }} /> : null}
        </div>
      </div>
    </div>
  );
}

export default function Balances({ balances, byId, today, homeKnown }) {
  return (
    <div className="pn pjs" id="bal">
      <div className="ph2">
        <h2 tabIndex={-1}>Leave days left in {today.slice(0, 4)}</h2>
      </div>
      {balances.map((row) => (
        <Balance
          key={row.user}
          row={row}
          person={byId.get(row.user)}
          month={formatDateMonth(today).split(' ')[1]}
          homeKnown={homeKnown}
        />
      ))}
    </div>
  );
}
