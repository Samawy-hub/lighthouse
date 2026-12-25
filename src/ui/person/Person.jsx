import React from 'react';
import { useModel } from '../useModel.js';
import { usePanel, closePanel } from '../route.js';
import Panel from '../parts/Panel.jsx';

// Slot for Task 15 (person drawer panel).
export default function Person() {
  const { team } = useModel();
  const panel = usePanel();
  const open = panel?.kind === 'person';
  const person = open && Array.isArray(team) ? team.find((p) => p.id === panel.id) || null : null;

  return (
    <Panel open={open} onClose={closePanel} kind="drawer" labelledBy="dlh">
      <div className="dw">
        <div className="hd">
          <div>
            <h2 id="dlh">{person ? person.name : 'Person'}</h2>
          </div>
          <button type="button" className="bt" data-close="1" onClick={closePanel}>
            Close
          </button>
        </div>
      </div>
    </Panel>
  );
}
