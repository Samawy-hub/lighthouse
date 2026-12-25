import React from 'react';
import Photo from '../parts/Photo.jsx';
import Text from '../parts/Text.jsx';
import { CalIcon, FlagIcon, TickIcon, WarnIcon } from '../parts/Icons.jsx';
import { formatDateRange, formatDue } from '../parts/format.js';

const PRIORITIES = {
  urgent: ['Urgent', 'var(--none)'],
  high: ['High', 'light-dark(#946200,#ffcc00)'],
  normal: ['Normal', 'var(--mut)'],
  low: ['Low', 'var(--mut)'],
};

function DueBook({ leave, task, person, today }) {
  const priority = PRIORITIES[String(task.priority || '').toLowerCase()];
  return (
    <div className="rq">
      <Photo person={person} size={40} />
      <div>
        <Text className="tt" text={task.name} />
        <p className="warn">
          {person.first} is off {formatDateRange(leave.from, leave.to)}
        </p>
        <div className="mt">
          {priority ? (
            <span style={{ color: priority[1] }}>
              <FlagIcon />
              {priority[0]}
            </span>
          ) : null}
          <span className={task.due <= today ? 'bad' : 'mut'}>
            <CalIcon />
            {formatDue(task.due, today, task.listKind === 'services')}
          </span>
          {task.tags.map((tag) => (
            <Text key={tag} className="tag" text={tag} />
          ))}
        </div>
      </div>
      {task.url ? (
        <a
          className="bt"
          href={task.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open ${task.name} in ClickUp`}
        >
          Open in ClickUp
        </a>
      ) : null}
    </div>
  );
}

/** `due` is null while the books are not known; `note` then says why. */
export default function DueBooks({ due, note, byId, today }) {
  return (
    <div className="pn" id="due">
      <div className="ph2">
        <h2 tabIndex={-1}>Books due while away</h2>
        <span className="mut">{due ? due.length : '?'}</span>
      </div>
      {due === null ? (
        <div className="nil">
          <WarnIcon />
          <b>{note === 'Loading' ? 'Reading books' : "Books didn't load"}</b>
        </div>
      ) : due.length === 0 ? (
        <div className="nil">
          <TickIcon />
          <b>No books due while someone is away</b>
        </div>
      ) : (
        due.map(({ leave, task }) => (
          <DueBook
            key={`${task.id}:${leave.user}`}
            leave={leave}
            task={task}
            person={byId.get(leave.user)}
            today={today}
          />
        ))
      )}
    </div>
  );
}
