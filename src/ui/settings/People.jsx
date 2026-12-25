import React, { useState } from 'react';
import { formatNames } from '../parts/format.js';
import Photo from '../parts/Photo.jsx';
import { Bar } from '../parts/Shapes.jsx';
import Text from '../parts/Text.jsx';
import { withDefaults } from '../../rules/settings.js';
import { Box, NumberField, Reason, reasonOf, Switch, useTyped } from './fields.jsx';

const DAYS_OFF = [
  ['annual', 'Annual', 'annual days a year', 365],
  ['sick', 'Sick', 'sick days a year', 365],
  ['home', 'Home', 'home days a month', 31],
];

const NEW_PERSON = withDefaults({ people: { new: {} } }).people.new;

function ArabicName({ name, value, save }) {
  const { field, reason } = useTyped(value, (text) => save({ nameAr: text.trim() }));
  return (
    <>
      <label className="na">
        <span>Arabic name</span>
        <input {...field} className="nm" dir="rtl" lang="ar" placeholder="الاسم" aria-label={`${name}, Arabic name`} />
      </label>
      <Reason>{reason}</Reason>
    </>
  );
}

function Person({ member, saved, isLast, change }) {
  const [reasons, setReasons] = useState({}); // by field
  const { id, name } = member;
  const person = saved ?? NEW_PERSON;
  const save = (patch) =>
    reasonOf(change((s) => ({ ...s, people: { ...s.people, [id]: { ...NEW_PERSON, ...s.people[id], ...patch } } })));
  const explain = (field, reason) => setReasons((old) => ({ ...old, [field]: reason }));
  const flip = () =>
    explain('show', person.show && isLast ? 'At least one person stays on' : save({ show: !person.show }));

  return (
    <div className={`pr${person.show ? '' : ' no'}`}>
      <Switch on={person.show} label={`Show ${name}`} onClick={flip} />
      <span className="wh">
        <Photo person={member} size={32} />
        <Text as="b" text={name} />
        {saved ? null : <em className="bdg">New</em>}
      </span>
      {DAYS_OFF.map(([key, title, words, max]) => (
        <label key={key} className="q">
          <span>{title}</span>
          <NumberField
            id={`n-q-${id}-${key}`}
            value={person[key]}
            label={`${name}, ${words}`}
            min={0}
            max={max}
            save={(value) => save({ [key]: value })}
            showReason={false}
            onReason={(reason) => explain(key, reason && `: ${reason}`)}
          />
        </label>
      ))}
      <div className="pr2">
        <ArabicName name={name} value={person.nameAr} save={save} />
        <label>
          <span>Form</span>
          <select className="nm" aria-label={`${name}, form`} value={person.form} onChange={(e) => save({ form: e.target.value })}>
            <option value="">No form yet</option>
            <option value="f">Feminine</option>
            <option value="m">Masculine</option>
          </select>
        </label>
        {Object.entries(reasons).map(([field, reason]) => (
          <Reason key={field}>{reason}</Reason>
        ))}
      </div>
    </div>
  );
}

export default function People({ s, members, isLoading, change }) {
  if (!members) {
    return (
      <Box title="People" extra={isLoading ? null : <span className="mut">? shown</span>}>
        {isLoading ? (
          <div className="fr" aria-busy="true">
            <Bar width="60%" />
          </div>
        ) : (
          <p className="hint top">People didn&apos;t load.</p>
        )}
      </Box>
    );
  }

  const shown = members.filter((member) => s.people[member.id]?.show);
  const unready = shown.filter(({ id }) => !s.people[id].nameAr.trim() || !s.people[id].form);

  return (
    <Box title="People" extra={<span className="mut">{shown.length} shown</span>}>
      <div className="pr hdr" aria-hidden="true">
        <i />
        <i />
        {DAYS_OFF.map(([key, title]) => (
          <span key={key}>{title}</span>
        ))}
      </div>
      {members.map((member) => (
        <Person key={member.id} member={member} saved={s.people[member.id]} isLast={shown.length === 1} change={change} />
      ))}
      <p className="hint end">
        Annual and sick are days a year, home is days a month. People who are off here disappear from every screen.
      </p>
      {unready.length ? (
        <p className="hint end" id="norules">
          Rules will not write to them yet: {formatNames(unready.map((member) => member.name))}
        </p>
      ) : null}
    </Box>
  );
}
