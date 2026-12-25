import React, { useState } from 'react';
import { ActionPill, StatusPill } from '../parts/Pill.jsx';
import { Box, DayWord, NumberField, Reason, reasonOf } from './fields.jsx';

function Limit({ group, title, step, days, pill, change }) {
  const [reason, setReason] = useState('');
  const save = (value) =>
    reasonOf(
      change((s) => ({ ...s, limits: { ...s.limits, [group]: { ...s.limits[group], [step]: value } } })),
    );
  return (
    <div>
      <label>
        {pill}
        <span className="ct">
          <NumberField
            id={`n-lim-${group}-${step}`.replace(/\W/g, '-')}
            value={days}
            label={`${title}, ${step}, days`}
            min={1}
            max={365}
            save={save}
            showReason={false}
            onReason={setReason}
            after={<DayWord value={days} />}
          />
        </span>
      </label>
      <Reason>{reason}</Reason>
    </div>
  );
}

function Group({ group, title, limits, pillOf, change, children }) {
  return (
    <div className="fr col">
      <b>{title}</b>
      <div className="lim">
        {Object.entries(limits).map(([step, days]) => (
          <Limit key={step} group={group} title={title} step={step} days={days} pill={pillOf(step)} change={change} />
        ))}
      </div>
      {children}
    </div>
  );
}

export default function Limits({ s, lists, statuses, change }) {
  const books = lists.filter((list) => list.kind === 'books' && s.limits[list.key]);
  const colorOf = (key, step) =>
    statuses?.[key]?.statuses?.find((one) => one.status.toLowerCase() === step)?.color ?? null;

  return (
    <Box title="When a book is stuck">
      {books.map((list) => (
        <Group
          key={list.key}
          group={list.key}
          title={list.name}
          limits={s.limits[list.key]}
          pillOf={(step) => <StatusPill name={step} color={colorOf(list.key, step)} />}
          change={change}
        />
      ))}
      <Group
        group="services"
        title="Services"
        limits={s.limits.services}
        pillOf={(step) => <ActionPill name={step} />}
        change={change}
      >
        <p className="hint">
          Counted by Current Action, in working days. A service with no action has no limit. ClickUp doesn&apos;t keep
          the day an action changed, so Lighthouse notes it from its first day.
        </p>
      </Group>
    </Box>
  );
}
