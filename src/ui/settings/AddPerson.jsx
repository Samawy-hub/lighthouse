import React, { useEffect, useRef, useState } from 'react';
import { FindIcon } from '../parts/Icons.jsx';
import Panel from '../parts/Panel.jsx';
import Photo from '../parts/Photo.jsx';
import Text from '../parts/Text.jsx';

function Choice({ members, people, searchRef, onAdd, onClose }) {
  const [typed, setTyped] = useState('');
  const others = members
    .filter(({ id }) => !people[id]?.show)
    .sort((a, b) => a.name.localeCompare(b.name));
  const query = typed.trim().toLowerCase();
  const found = others.filter(({ name }) => name.toLowerCase().includes(query));

  let list;
  if (others.length === 0) {
    list = (
      <div className="pp-none">
        <b>Everyone is in the team</b>
        <p>All {members.length} people from ClickUp are already listed.</p>
      </div>
    );
  } else if (found.length === 0) {
    list = (
      <div className="pp-none">
        <b>
          Nobody found for “<Text text={typed.trim()} />”
        </b>
        <p>Try another name or clear the search to see all {others.length} people.</p>
        <button
          type="button"
          className="lk"
          onClick={() => {
            setTyped('');
            searchRef.current.focus();
          }}
        >
          Clear search
        </button>
      </div>
    );
  } else {
    list = (
      <ul className="pp-choice">
        {found.map((member) => (
          <li key={member.id}>
            <Photo person={member} size={32} />
            <div>
              <Text as="b" text={member.name} />
              {people[member.id] ? <span className="mut">Saved numbers kept</span> : null}
            </div>
            <button type="button" className="bt" aria-label={`Add ${member.name} to team`} onClick={() => onAdd(member.id)}>
              Add
            </button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <>
      <div className="pp-add-head">
        <div>
          <h2 id="pp-add-h">Add to team</h2>
          <span className="mut sm" role="status">
            {found.length === others.length ? '' : `${found.length} of `}
            {others.length} in ClickUp
          </span>
          <button type="button" className="bt" data-close="1" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="sr">
          <FindIcon />
          <input
            ref={searchRef}
            type="search"
            placeholder="Search ClickUp people"
            aria-label="Search ClickUp people"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
      </div>
      {list}
    </>
  );
}

/** The people of ClickUp who are not in the team. */
export default function AddPerson({ isOpen, onClose, ...choice }) {
  const searchRef = useRef(null);
  // After Panel's own effect, which opens the window.
  useEffect(() => {
    if (isOpen) searchRef.current.focus();
  }, [isOpen]);
  return (
    <Panel open={isOpen} onClose={onClose} id="pp-add" labelledBy="pp-add-h">
      <Choice {...choice} searchRef={searchRef} onClose={onClose} />
    </Panel>
  );
}
