import React from 'react';
import { ChevIcon } from '../parts/Icons.jsx';
import Photo from '../parts/Photo.jsx';
import Text from '../parts/Text.jsx';
import { FORMS, lacksName, missingOf } from './person.js';

const DAYS = [
  ['annual', 'leave'],
  ['home', 'home'],
];
const zero = (value) => (value === 0 ? ' zero' : '');

/** The Arabic name and the form, what is missing first. */
function Sub({ person }) {
  const missing = missingOf(person);
  const parts = [
    missing ? (
      <span key="need" className="pp-need">
        <i className="dot" aria-hidden="true" />
        Needs {missing}
      </span>
    ) : null,
    lacksName(person) ? null : <Text key="name" text={person.nameAr} />,
    person.form ? <span key="form">{FORMS.find(([form]) => form === person.form)[1]}</span> : null,
  ].filter(Boolean);
  return (
    <span className="pp-sub">
      {parts.map((part, i) => (
        <React.Fragment key={part.key}>
          {i ? (
            <span className="pp-sep" aria-hidden="true">
              ·
            </span>
          ) : null}
          {part}
        </React.Fragment>
      ))}
    </span>
  );
}

/** One person of the team. `children` is the editor, while it is open. */
export default function PersonRow({ member, person, isOpen, onToggle, children }) {
  const { id, name } = member;
  return (
    <li className={`pp-item${isOpen ? ' open' : ''}`}>
      <button
        type="button"
        className="pp-row"
        id={`pp-row-${id}`}
        aria-expanded={isOpen}
        aria-controls={isOpen ? `pp-ed-${id}` : undefined}
        onClick={onToggle}
      >
        <Photo person={member} size={36} />
        <span className="pp-meta">
          <Text className="pp-name" text={name} />
          <Sub person={person} />
        </span>
        {DAYS.map(([key, word]) => (
          <span key={key} className={`pp-num${zero(person[key])}`}>
            {person[key]}
            <span className="vh"> {word}</span>
          </span>
        ))}
        <ChevIcon className="ic pp-chev" />
        <span className="pp-nums">
          {DAYS.map(([key, word]) => (
            <span key={key}>
              <b className={zero(person[key])}>{person[key]}</b> {word}
            </span>
          ))}
        </span>
      </button>
      {children}
    </li>
  );
}
