import React, { useEffect, useRef, useState } from 'react';
import { dayShare } from '../../rules/hours.js';
import { cairoDay } from '../../rules/time.js';
import { clockFromMinutes, formatDays, formatDayShort, formatHM } from '../parts/format.js';
import { Box, NumberField, Reason, reasonOf, Row, Switch } from './fields.jsx';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HALF_HOURS = Array.from({ length: 49 }, (_, i) => i * 30);

function TimeSelect({ id, label, value, allowed, onChange }) {
  const times = [...new Set([...HALF_HOURS, value])].filter(allowed).sort((a, b) => a - b);
  return (
    <select className="nm" id={id} aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {times.map((minutes) => (
        <option key={minutes} value={minutes}>
          {clockFromMinutes(minutes)}
        </option>
      ))}
    </select>
  );
}

function WorkDays({ days, save }) {
  const [reason, setReason] = useState('');
  const flip = (day) => {
    const next = days.includes(day) ? days.filter((one) => one !== day) : [...days, day].sort();
    setReason(next.length === 0 ? 'At least one working day stays' : save(next));
  };
  return (
    <Row title="Working days" className="col">
      <div className="wd">
        {DAYS.map((name, day) => (
          <button type="button" key={name} aria-pressed={days.includes(day)} onClick={() => flip(day)}>
            {name}
          </button>
        ))}
      </div>
      <Reason>{reason}</Reason>
    </Row>
  );
}

/** The browser keeps the half-typed day: React only puts in another one, so the cursor stays where it is. */
function DayField({ id, label, value, save }) {
  const ref = useRef(null);
  const show = () => {
    if (ref.current.value !== value) ref.current.value = value;
  };
  useEffect(show, [value]);
  // While a year is typed the field already holds years like 0002.
  const isDay = () => ref.current.value >= '2000';
  return (
    <input
      ref={ref}
      className="nm"
      type="date"
      id={id}
      aria-label={label}
      min="2000-01-01"
      defaultValue={value}
      onChange={() => isDay() && save(ref.current.value)}
      onBlur={() => isDay() || show()}
    />
  );
}

/** Switched on without its two days it cannot be saved yet, so it waits here. */
function Ramadan({ saved, change }) {
  const [waiting, setWaiting] = useState(null);
  const [errors, setErrors] = useState([]);
  const shown = waiting ?? saved;
  const hasDays = Boolean(shown.from && shown.to);

  const edit = (base, patch) => {
    const next = { ...base, ...patch };
    const found = change((s) => ({ ...s, ramadan: next }));
    setWaiting(found.length ? next : null);
    setErrors(found);
    return found;
  };
  const flip = () => (shown.on ? edit(saved, { on: false }) : edit(shown, { on: true }));
  const saveWeekly = (weekly) => {
    const found = change((s) => ({ ...s, ramadan: { ...shown, weekly } }));
    const own = found.filter((error) => error.path === 'ramadan.weekly');
    if (own.length === 0) edit(shown, { weekly });
    return reasonOf(own);
  };

  let note = 'Off, the normal target is used';
  if (shown.on) {
    note = hasDays
      ? `A smaller target, ${formatDayShort(shown.from)} to ${formatDayShort(shown.to)} ${shown.to.slice(0, 4)}`
      : 'Choose both days to switch it on';
  }

  return (
    <>
      <Row title="Ramadan hours" note={note}>
        <Switch on={shown.on} label="Ramadan hours" onClick={flip} />
      </Row>
      {shown.on ? (
        <div className="fr col ram">
          <div className="ct">
            <DayField id="r-a" label="Ramadan starts" value={shown.from} save={(from) => edit(shown, { from })} />
            <span className="mut">to</span>
            <DayField id="r-b" label="Ramadan ends" value={shown.to} save={(to) => edit(shown, { to })} />
            <span className="ln">
              <NumberField
                id="n-ram"
                value={shown.weekly}
                label="Ramadan weekly target in hours"
                min={1}
                max={168}
                step={0.5}
                save={saveWeekly}
                after={<span className="mut">hours a week</span>}
              />
            </span>
          </div>
          <Reason>{hasDays ? reasonOf(errors) : ''}</Reason>
        </div>
      ) : null}
    </>
  );
}

export default function WorkingHours({ s, now, change }) {
  const { weekly, workDays, from, to } = s.hours;
  const save = (patch) => reasonOf(change((old) => ({ ...old, hours: { ...old.hours, ...patch } })));
  const aDay = dayShare(cairoDay(now), { hours: s.hours }); // the normal day, also during Ramadan

  return (
    <Box title="Working hours" id="b-hours">
      <Row
        title="Weekly target"
        htmlFor="n-goal"
        note={
          <span id="gd">
            {formatHM(aDay)} a day, {formatDays(workDays.length)}
          </span>
        }
      >
        <NumberField
          id="n-goal"
          value={weekly}
          label="Weekly target in hours"
          min={1}
          max={168}
          step={0.5}
          save={(value) => save({ weekly: value })}
          after={<span className="mut">hours</span>}
        />
      </Row>
      <Row title="Working day" note="The part of the day the timelines show" className="stk1">
        <TimeSelect id="t-from" label="Start" value={from} allowed={(m) => m < to} onChange={(value) => save({ from: value })} />
        <span className="mut">to</span>
        <TimeSelect id="t-to" label="End" value={to} allowed={(m) => m > from} onChange={(value) => save({ to: value })} />
      </Row>
      <WorkDays days={workDays} save={(days) => save({ workDays: days })} />
      <Ramadan saved={s.ramadan} change={change} />
    </Box>
  );
}
