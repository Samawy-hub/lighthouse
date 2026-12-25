import React, { useEffect, useRef, useState } from 'react';

const WORDS = [
  [/ when Ramadan is on$/, ''],
  ['an integer', 'a whole number'],
  ['a valid YYYY-MM-DD day', 'a day'],
  ['a string of ', ''],
  ['a string ', ''],
  ['greater than live.breakAfter', 'more than On break'],
  ['ramadan.from', 'the first day'],
];

/** The first reason of the rules, as a sentence. Empty when nothing is wrong. */
export function reasonOf(errors) {
  if (errors.length === 0) return '';
  const text = WORDS.reduce((out, [from, to]) => out.replace(from, to), errors[0].reason);
  return text[0].toUpperCase() + text.slice(1);
}

export function Reason({ children, id }) {
  return children ? (
    <p className="bad sm why" id={id} role="alert">
      {children}
    </p>
  ) : null;
}

export function Box({ title, extra = null, id, onMouseDown, children }) {
  return (
    <div className="pn" id={id} onMouseDown={onMouseDown}>
      <div className="ph2">
        <h2 tabIndex={-1}>{title}</h2>
        {extra}
      </div>
      {children}
    </div>
  );
}

export function Row({ title, note = '', htmlFor, className = '', children }) {
  const Label = htmlFor ? 'label' : 'div';
  return (
    <div className={`fr${className ? ` ${className}` : ''}`}>
      <Label htmlFor={htmlFor} className={htmlFor ? undefined : 'lbl'}>
        {typeof title === 'string' ? <b>{title}</b> : title}
        {note ? <span>{note}</span> : null}
      </Label>
      <div className="ct">{children}</div>
    </div>
  );
}

export function Switch({ on, label, onClick }) {
  return <button type="button" className="sw" role="switch" aria-checked={on} aria-label={label} onClick={onClick} />;
}

/** "day" or "days", after a number field. */
export function DayWord({ value }) {
  return (
    <span className="mut" data-u="day">
      {value === 1 ? 'day' : 'days'}
    </span>
  );
}

/**
 * Text that is being typed. It is saved when the field is left (or Enter, or an arrow of a number field).
 * `save(text)` gives the reason it is refused, or ''. Refused text stays in the field with its reason.
 */
export function useTyped(value, save) {
  const ref = useRef(null);
  const [typed, setTyped] = useState(null);
  const [reason, setReason] = useState('');

  const commit = () => {
    if (typed === null) return;
    const refused = save(typed);
    setReason(refused);
    if (!refused) setTyped(null);
  };
  const latest = useRef(commit);
  latest.current = commit;

  // React's onChange is every key; the browser's own `change` is a finished value.
  useEffect(() => {
    const field = ref.current;
    const onDone = () => latest.current();
    field.addEventListener('change', onDone);
    return () => field.removeEventListener('change', onDone);
  }, []);

  const clear = () => {
    setTyped(null);
    setReason('');
  };
  const field = {
    ref,
    value: typed ?? value,
    'aria-invalid': reason ? true : undefined,
    onChange: (event) => setTyped(event.target.value),
    onBlur: () => latest.current(),
  };
  return { field, reason, clear };
}

/** `save(number)` as in useTyped; an empty field is null, never 0. `after` stands right after the field. */
export function NumberField({ id, value, label, min, max, step = 1, save, after = null, showReason = true, onReason }) {
  const { field, reason } = useTyped(String(value), (text) => {
    const refused = save(text.trim() === '' ? null : Number(text));
    onReason?.(refused);
    return refused;
  });
  return (
    <>
      <input
        {...field}
        className="nm"
        type="number"
        id={id}
        min={min}
        max={max}
        step={step}
        aria-label={label}
        aria-describedby={reason && showReason ? `${id}-why` : undefined}
      />
      {after}
      {showReason ? <Reason id={`${id}-why`}>{reason}</Reason> : null}
    </>
  );
}
