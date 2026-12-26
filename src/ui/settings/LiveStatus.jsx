import React from 'react';
import { Box, NumberField, reasonOf, Row } from './fields.jsx';

export default function LiveStatus({ s, change }) {
  const save = (patch) => change((old) => ({ ...old, live: { ...old.live, ...patch } }));
  const saveBreak = (breakAfter) => {
    const errors = save({ breakAfter });
    // The rules put a clash of the two on Finished.
    if (errors[0]?.path === 'live.finishedAfter') return 'Must be less than Finished';
    return reasonOf(errors);
  };
  const min = <span className="mut">min</span>;

  return (
    <Box title="Live status">
      <Row title="On break" note="Minutes after the timer stops. 0 = at once" htmlFor="n-brk">
        <NumberField id="n-brk" value={s.live.breakAfter} label="Minutes until on break" min={0} max={1439} save={saveBreak} after={min} />
      </Row>
      <Row title="Finished" note="Minutes without a timer" htmlFor="n-fin">
        <NumberField
          id="n-fin"
          value={s.live.finishedAfter}
          label="Minutes until finished"
          min={1}
          max={1440}
          save={(finishedAfter) => reasonOf(save({ finishedAfter }))}
          after={min}
        />
      </Row>
    </Box>
  );
}
