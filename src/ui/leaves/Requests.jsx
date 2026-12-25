import React from 'react';
import Photo from '../parts/Photo.jsx';
import { CalIcon, ExtIcon, TickIcon } from '../parts/Icons.jsx';
import { formatDateRange, formatDays } from '../parts/format.js';
import LeaveTag from './LeaveTag.jsx';
import { askedText, balanceText, crowdText, missingText, othersText } from './words.js';

// Approve and Decline are visible but off until Task 21.
function OffButton({ suggested, label, children }) {
  return (
    <button
      type="button"
      className={`bt${suggested ? ' go' : ''}`}
      aria-disabled="true"
      title="Answering requests will be turned on in a later step"
      aria-label={label}
      onClick={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

function Request({ request, byId, teamSize, today }) {
  const { leave, days, othersOff, alsoAsked, crowd, alreadyLogged } = request;
  const person = byId.get(leave.user);
  const firsts = (users) => users.map((user) => byId.get(user).first);
  const crowded = crowd && !alreadyLogged ? crowdText(crowd, teamSize) : null;
  const others = othersText(firsts(othersOff.map((o) => o.user)), firsts(alsoAsked), leave.from === leave.to);
  const asked = askedText(leave.filedAt, today);

  return (
    <div className="rq">
      <Photo person={person} size={40} />
      <div>
        <b>{person.name}</b>
        <span className="ln">
          <LeaveTag leave={leave} />
          <span>
            {formatDateRange(leave.from, leave.to)}, {formatDays(days)}
          </span>
        </span>
        {alreadyLogged ? <p className="warn cnt">Already logged by you. Decline is suggested.</p> : null}
        {crowded ? <p className="warn cnt">{crowded}</p> : null}
        {crowd && !alreadyLogged && !crowded ? <p>Nobody else is off then</p> : null}
        {others ? <p>{others}</p> : null}
        <p>{balanceText(request, today.slice(0, 4))}</p>
        {asked ? <p>{asked}</p> : null}
      </div>
      <div className="act">
        <OffButton suggested={!alreadyLogged} label={`Approve ${person.first}'s leave`}>
          <TickIcon />
          Approve
        </OffButton>
        <OffButton suggested={alreadyLogged} label={`Decline ${person.first}'s leave`}>
          Decline
        </OffButton>
        {leave.url ? (
          <a
            className="bt sq"
            href={leave.url}
            target="_blank"
            rel="noopener noreferrer"
            title="Open in ClickUp"
            aria-label={`Open ${person.name}'s request in ClickUp`}
          >
            <ExtIcon />
          </a>
        ) : null}
      </div>
    </div>
  );
}

function BrokenRequest({ leave, person }) {
  const name = person ? person.name : 'Leave request';
  return (
    <div className="rq">
      {person ? (
        <Photo person={person} size={40} />
      ) : (
        <span className="cico">
          <CalIcon />
        </span>
      )}
      <div>
        <b>{name}</b>
        <span className="ln">
          <LeaveTag leave={leave} />
          {leave.from && leave.to ? <span>{formatDateRange(leave.from, leave.to)}</span> : null}
        </span>
        <p className="warn cnt">{missingText(leave)}</p>
        <p>It is not counted until this is fixed in ClickUp.</p>
      </div>
      {leave.url ? (
        <a
          className="bt"
          href={leave.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open ${person ? `${name}'s` : 'this'} request in ClickUp`}
        >
          Open in ClickUp
        </a>
      ) : null}
    </div>
  );
}

export default function Requests({ requests, broken, byId, today }) {
  const key = (leave) => `${leave.id}:${leave.user}`;
  return (
    <div className="pn" id="req">
      <div className="ph2">
        <h2 id="reqh" tabIndex={-1}>
          Waiting for approval
        </h2>
        <span className="mut">{requests.length}</span>
      </div>
      <div className="rqs">
        {requests.map((r) => (
          <Request key={key(r.leave)} request={r} byId={byId} teamSize={byId.size} today={today} />
        ))}
        {broken.map((leave) => (
          <BrokenRequest key={key(leave)} leave={leave} person={byId.get(leave.user)} />
        ))}
        {requests.length + broken.length === 0 ? (
          <div className="nil">
            <TickIcon />
            <b>No requests waiting</b>
            <p>New requests from ClickUp show up here.</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
