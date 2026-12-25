/** The standing rules: one switch for all of them, and each one's own switch, time and way of sending. */

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { readStore } from '../../data/sources.js';
import { RULES } from '../../rules/standing.js';
import { cairoDay } from '../../rules/time.js';
import { clockFromMinutes, formatDayShort } from '../parts/format.js';
import { PAGE_RULES, RULE_NAMES } from '../parts/writing.js';
import { useModel } from '../useModel.js';
import { Box, NumberField, Reason, reasonOf, Row, Switch } from './fields.jsx';
import { saver } from './saver.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TIMES = Array.from({ length: 18 }, (_, i) => 600 + i * 15); // 10:00 to 14:15, so that the 45 minutes fit before 15:00

const WHAT = {
  seen: () => 'Asks who has no hours and no leave today',
  unexplained: () => 'Asks who had no hours and no leave on the last working day',
  behind: (rule) => `On ${DAYS[rule.weekday]}, writes to who is further behind than this`,
  stuck: () => 'Asks about a book on the day it becomes stuck',
  reminder: () => 'Tells you which leave requests and services wait for you',
};

/** The server gives a rule its first day when it is switched on, which the next store answer brings. */
function firstDay(rule, s, trials, today) {
  if (!s.rules[rule].on) return null;
  const day = trials?.find((row) => row.rule === rule)?.day;
  if (!s.rules.on || !day) return 'First day: to you only';
  return day < today ? `First day was ${formatDayShort(day)}` : `First day: to you only, ${formatDayShort(day)}`;
}

function Rule({ name, s, trials, today, save }) {
  const rule = s.rules[name];
  const [reason, setReason] = useState('');
  const edit = (patch) => setReason(save(name, patch));
  const saveOver = (hours) => (hours >= 1 && hours <= 168 ? save(name, { over: Math.round(hours * 60) }) : 'Between 1 and 168 hours');
  const first = firstDay(name, s, trials, today);
  const times = [...new Set([...TIMES, rule.at])].sort((a, b) => a - b);

  return (
    <div className="fr rl">
      <div className="lbl">
        <b>{RULE_NAMES[name]}</b>
        <span>{WHAT[name](rule)}</span>
        {rule.mode === 'auto' && PAGE_RULES.includes(name) ? <span className="hint">Only while this page is open</span> : null}
        {first ? <span className="hint">{first}</span> : null}
      </div>
      <div className="ct">
        <Switch on={rule.on} label={RULE_NAMES[name]} onClick={() => edit({ on: !rule.on })} />
      </div>
      <div className="ct">
        <select
          className="nm"
          aria-label={`${RULE_NAMES[name]}, time`}
          value={rule.at}
          onChange={(event) => edit({ at: Number(event.target.value) })}
        >
          {times.map((minutes) => (
            <option key={minutes} value={minutes}>
              {clockFromMinutes(minutes)}
            </option>
          ))}
        </select>
        {rule.mode ? (
          <select
            className="nm"
            aria-label={`${RULE_NAMES[name]}, way of sending`}
            value={rule.mode}
            onChange={(event) => edit({ mode: event.target.value })}
          >
            <option value="auto">By itself</option>
            <option value="prepared">Ready for you to send</option>
          </select>
        ) : null}
        {name === 'behind' ? (
          <NumberField
            id="n-over"
            value={rule.over / 60}
            label="Behind by more than, in hours"
            min={1}
            max={168}
            step={0.5}
            save={saveOver}
            after={<span className="mut">hours behind</span>}
          />
        ) : null}
        <Reason>{reason}</Reason>
      </div>
    </div>
  );
}

export default function Rules() {
  const { now, data } = useModel();
  const saved = useSyncExternalStore(saver.subscribe, saver.snapshot);
  const mustRead = useRef(false);
  const { store } = data;
  const s = saved.draft ?? store.settings;

  const change = (patch) => {
    mustRead.current = true;
    return reasonOf(saver.change((old) => ({ ...old, rules: { ...old.rules, ...patch(old.rules) } }), store));
  };
  const save = (name, patch) => change((rules) => ({ [name]: { ...rules[name], ...patch } }));

  useEffect(() => {
    if (saved.state !== 'saved' || !mustRead.current) return;
    mustRead.current = false;
    readStore(); // for the first days the server just gave
  }, [saved.state]);

  return (
    <Box title="Rules" id="b-rules">
      <p className="hint top">
        A rule writes to a person once a day and twice a week at most, from 10:00 to 15:00 on working days.
      </p>
      <Row title="All rules" note={s.rules.on ? 'Each one starts with a day that goes to you only' : 'Off, so no rule writes to anybody'}>
        <Switch on={s.rules.on} label="All rules" onClick={() => change((rules) => ({ on: !rules.on }))} />
      </Row>
      {RULES.map((name) => (
        <Rule key={name} name={name} s={s} trials={store.trials} today={cairoDay(now)} save={save} />
      ))}
    </Box>
  );
}
