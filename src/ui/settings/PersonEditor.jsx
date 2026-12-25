import React from 'react';
import { TickIcon } from '../parts/Icons.jsx';
import { Reason, useTyped } from './fields.jsx';
import { FORMS, missingOf } from './person.js';

const DAYS = [
  ['annual', 'Annual', 'days a year'],
  ['sick', 'Sick', 'days a year'],
  ['home', 'Home', 'days a month'],
];

function DaysField({ id, label, unit, value, save }) {
  const { field, reason } = useTyped(String(value), (text) => save(text.trim() === '' ? null : Number(text)));
  return (
    <div className="pp-field">
      <label htmlFor={id}>{label}</label>
      <div className="pp-days-in">
        <input
          {...field}
          className="nm"
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          aria-describedby={reason ? `${id}-why` : `${id}-unit`}
        />
        <span className="pp-in-unit" aria-hidden="true">
          {unit}
        </span>
      </div>
      <span className="pp-unit" id={`${id}-unit`} hidden={Boolean(reason)}>
        {unit}
      </span>
      <Reason id={`${id}-why`}>{reason}</Reason>
    </div>
  );
}

function ArabicName({ id, value, save }) {
  const { field, reason } = useTyped(value, (text) => save(text.trim()));
  return (
    <div className="pp-field">
      <label htmlFor={id}>Arabic name</label>
      <input
        {...field}
        className="nm"
        id={id}
        type="text"
        dir="rtl"
        lang="ar"
        placeholder="الاسم"
        autoComplete="off"
        aria-describedby={reason ? `${id}-why` : undefined}
      />
      <Reason id={`${id}-why`}>{reason}</Reason>
    </div>
  );
}

/** `save(patch)` gives the reason it is refused, or ''. `sign` is 'saving', 'saved' or ''. */
export default function PersonEditor({ member, person, isLast, isBack, sign, save, onRemove, onDone }) {
  const { id, name } = member;
  const missing = missingOf(person);

  return (
    <div
      className="pp-ed"
      id={`pp-ed-${id}`}
      role="region"
      aria-label={`${name} settings`}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onDone();
      }}
    >
      <div className="pp-days">
        {DAYS.map(([key, label, unit]) => (
          <DaysField
            key={key}
            id={`pp-${key}-${id}`}
            label={label}
            unit={unit}
            value={person[key]}
            save={(value) => save({ [key]: value })}
          />
        ))}
      </div>
      <div className="pp-msg">
        <ArabicName id={`pp-name-${id}`} value={person.nameAr} save={(nameAr) => save({ nameAr })} />
        <div className="pp-field">
          <span className="pp-lbl" id={`pp-form-${id}`}>
            Form
          </span>
          <div className="sgm pp-sgm" role="group" aria-labelledby={`pp-form-${id}`}>
            {FORMS.map(([form, word]) => (
              <button key={form} type="button" data-form={form} aria-pressed={person.form === form} onClick={() => save({ form })}>
                {word}
              </button>
            ))}
          </div>
        </div>
        {missing ? (
          <p className="pp-hint warn">
            Automatic messages stay off until {missing} {missing.includes(' and ') ? 'are' : 'is'} set.
          </p>
        ) : isBack ? (
          <p className="pp-hint">Back in team with saved numbers kept.</p>
        ) : null}
      </div>
      <div className="pp-foot">
        <div>
          <button
            type="button"
            className="pp-rem"
            disabled={isLast}
            aria-describedby={isLast ? `pp-last-${id}` : undefined}
            onClick={onRemove}
          >
            Remove from team
          </button>
          {isLast ? (
            <p className="pp-last" id={`pp-last-${id}`}>
              At least one person must stay
            </p>
          ) : null}
        </div>
        {/* The note at the top of the page says it to a screen reader. */}
        <span className="pp-saved">
          {sign === 'saving' ? 'Saving…' : null}
          {sign === 'saved' ? (
            <>
              <TickIcon />
              Saved
            </>
          ) : null}
        </span>
        <button type="button" className="bt" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}
