import React, { useRef, useState } from 'react';
import { formatDayShort } from '../parts/format.js';
import Text from '../parts/Text.jsx';
import { Box, DayWord, NumberField, Reason, reasonOf, Row, useTyped } from './fields.jsx';

const byDay = (a, b) => (a.day < b.day ? -1 : 1);

function FormLink({ value, save }) {
  const { field, reason } = useTyped(value, (text) => save(text.trim()));
  return (
    <div className="fr col">
      <label htmlFor="n-form">
        <b>Leave form</b>
        <span>The link messages end with, from ClickUp. Empty means no link</span>
      </label>
      <input {...field} className="nm" id="n-form" type="url" dir="ltr" placeholder="https://forms.clickup.com/" />
      <Reason>{reason}</Reason>
    </div>
  );
}

function AddHoliday({ change, dayRef }) {
  const [reason, setReason] = useState('');
  const add = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const day = form.elements.day.value;
    const name = form.elements.name.value.trim();
    if (!day || !name) return;
    const refused = reasonOf(
      change((s) => ({ ...s, holidays: [...s.holidays.filter((one) => one.day !== day), { day, name }].sort(byDay) })),
    );
    setReason(refused);
    if (refused) return;
    form.reset();
    dayRef.current.focus();
  };
  return (
    <form className="fr col" id="hf" onSubmit={add}>
      <b>Add a holiday</b>
      <div className="ct">
        <input className="nm" type="date" id="h-d" name="day" ref={dayRef} required min="2000-01-01" aria-label="Holiday date" />
        <input className="nm" id="h-n" name="name" dir="auto" required maxLength={40} placeholder="Name" aria-label="Holiday name" />
        <button type="submit" className="bt ms">
          Add
        </button>
      </div>
      <Reason>{reason}</Reason>
    </form>
  );
}

export default function LeaveAndHolidays({ s, change }) {
  const dayRef = useRef(null);
  const saveLeave = (patch) => reasonOf(change((old) => ({ ...old, leave: { ...old.leave, ...patch } })));
  const remove = (day) => {
    change((old) => ({ ...old, holidays: old.holidays.filter((one) => one.day !== day) }));
    dayRef.current.focus(); // the button goes away with its row
  };

  return (
    <Box title="Leave and holidays">
      <Row title="Days that move to next year" note="The most anyone can keep after 31 December" htmlFor="n-keep">
        <NumberField
          id="n-keep"
          value={s.leave.carryMax}
          label="Days that move to next year"
          min={0}
          max={365}
          save={(carryMax) => saveLeave({ carryMax })}
          after={<DayWord value={s.leave.carryMax} />}
        />
      </Row>
      <FormLink value={s.leave.formUrl} save={(formUrl) => saveLeave({ formUrl })} />
      <p className="hint fr">Leave types are the ones in ClickUp: Sick, Without Cause, Family Affairs, Other.</p>
      {[...s.holidays].sort(byDay).map(({ day, name }) => (
        <Row key={day} title={<Text as="b" text={name} />} note={`${formatDayShort(day)} ${day.slice(0, 4)}`}>
          <button type="button" className="bt" aria-label={`Remove ${name}`} onClick={() => remove(day)}>
            Remove
          </button>
        </Row>
      ))}
      <AddHoliday change={change} dayRef={dayRef} />
    </Box>
  );
}
