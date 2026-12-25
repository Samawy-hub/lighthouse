/** Who a standing rule may write to later today, and when, so that the lead can stop it. */

import React, { useMemo } from 'react';
import { comingMessages, laterRules } from '../../model/team.js';
import { SkipButton } from '../parts/Compose.jsx';
import Photo from '../parts/Photo.jsx';
import { clockFromMinutes } from '../parts/format.js';
import { isTrialDay, RULE_NAMES, ruleTrouble } from '../parts/writing.js';
import { useModel } from '../useModel.js';

export default function Coming() {
  const { now, data, status, settings, team, books } = useModel();
  const store = data?.store;
  const all = useMemo(() => comingMessages(team, books, data, settings, now), [team, books, data, settings, now]);
  const items = all.filter(({ rule }) => ruleTrouble(rule, status, now) === null);
  const unknown = store ? laterRules(store, settings, now).filter((rule) => ruleTrouble(rule, status, now)) : [];
  if (items.length + unknown.length === 0) return null;

  const howOf = (rule) => {
    if (isTrialDay(rule, store, now)) return 'to you only today';
    return settings.rules[rule].mode === 'auto' ? 'by itself' : 'ready for you to send';
  };
  // The pressed button goes away with its line.
  const moveFocus = () => document.getElementById(items.length > 1 ? 'cmh' : 'app')?.focus({ preventScroll: true });

  return (
    <section className="pn" id="coming" aria-labelledby="cmh">
      <div className="ph2">
        <h2 id="cmh" tabIndex={-1}>
          Coming today
        </h2>
        <span className="mut">{items.length}</span>
      </div>
      <ul>
        {items.map(({ rule, user, at }) => {
          const person = team.find((one) => one.id === user);
          return (
            <li key={user}>
              <Photo person={person} size={28} />
              <div>
                <b>{person.name}</b>
                <span className="sm mut">
                  {RULE_NAMES[rule]}, {clockFromMinutes(at)} {howOf(rule)}
                </span>
              </div>
              <span className="act">
                <SkipButton person={person} rule={rule} label={`Cancel the message to ${person.name}`} onDone={moveFocus}>
                  Cancel
                </SkipButton>
              </span>
            </li>
          );
        })}
      </ul>
      {unknown.map((rule) => (
        <p className="hint rln" key={rule}>
          {RULE_NAMES[rule]}: not known. {ruleTrouble(rule, status, now)}
        </p>
      ))}
    </section>
  );
}
