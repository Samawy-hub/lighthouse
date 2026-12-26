import React from 'react';
import Photo from '../parts/Photo.jsx';
import Text from '../parts/Text.jsx';
import { clockFromMinutes } from '../parts/format.js';
import { segmentMinutes } from './axis.js';

const STATE_VERBS = { stopped: 'stopped the timer', break: 'went on break', finished: 'finished for today' };

export default function Feed({ team, hoursKnown, todayStart, tomorrowStart, style }) {
  const events = [];

  if (hoursKnown) {
    for (const person of team) {
      const timeline = person.timeline || [];
      timeline.forEach((seg, i) => {
        const m = segmentMinutes(seg, todayStart, tomorrowStart);
        events.push({
          time: m.a,
          person,
          kind: 'task',
          verb: i > 0 ? 'moved to' : 'started the day with',
          title: seg.task?.name || 'a task',
        });
        if (i === timeline.length - 1 && STATE_VERBS[person.state]) {
          events.push({
            time: m.b,
            person,
            kind: 'state',
            verb: STATE_VERBS[person.state],
            title: '',
          });
        }
      });
    }
  }

  events.sort((a, b) => b.time - a.time);
  const recent = events.slice(0, 6);

  return (
    <section className="fd pn" id="feed" style={style}>
      <h2>Latest activity</h2>
      <ul>
        {!hoursKnown ? (
          <li className="no">Not known yet</li>
        ) : recent.length > 0 ? (
          recent.map((ev, i) => (
            <li key={`${ev.person.id}-${ev.time}-${ev.kind}-${i}`}>
              <Photo person={ev.person} size={30} />
              <p>
                <b>{ev.person.first}</b>
                {ev.kind === 'task' ? (
                  <span className="fx">
                    <span>{ev.verb}</span>
                    <Text className="one" text={ev.title} />
                  </span>
                ) : (
                  <span className="mut">{ev.verb}</span>
                )}
              </p>
              <span className="mut">{clockFromMinutes(Math.floor(ev.time))}</span>
            </li>
          ))
        ) : (
          <li className="no">Nothing yet today. Starts, breaks and book changes show up here.</li>
        )}
      </ul>
    </section>
  );
}
