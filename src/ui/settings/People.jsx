import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { WarnIcon } from '../parts/Icons.jsx';
import { Bar } from '../parts/Shapes.jsx';
import Text from '../parts/Text.jsx';
import AddPerson from './AddPerson.jsx';
import PersonEditor from './PersonEditor.jsx';
import PersonRow from './PersonRow.jsx';
import RemovedToast from './RemovedToast.jsx';
import { Box, reasonOf } from './fields.jsx';
import { lacksName, missingOf, NEW_PERSON } from './person.js';

const SIGN_MS = 3200;
const SHAPES = [[128, 96], [184, 142], [144, 104], [114, 128], [152, 92]];

const focusHeading = () => document.querySelector('#b-people h2').focus();

function Columns() {
  return (
    <div className="pp-cols" aria-hidden="true">
      <span />
      <span>Annual</span>
      <span>Sick</span>
      <span>Home</span>
      <span />
    </div>
  );
}

function Loading() {
  return (
    <div aria-busy="true">
      <p className="vh" role="status">
        Loading people…
      </p>
      <Columns />
      {SHAPES.map(([name, sub]) => (
        <div className="pp-shape" key={name}>
          <Bar className="pp-face" width={36} height={36} />
          <div>
            <Bar width={name} height={13} />
            <Bar width={sub} height={11} />
          </div>
          <Bar width={24} height={13} />
          <Bar width={24} height={13} />
          <Bar width={18} height={13} />
        </div>
      ))}
    </div>
  );
}

function Failed({ onRetry }) {
  return (
    <div className="pp-fail">
      <h3>
        <WarnIcon />
        People didn&apos;t load
      </h3>
      <p>
        Couldn&apos;t read the workspace list from ClickUp.
        {onRetry ? ' Try again to show or change your team.' : ''}
      </p>
      {onRetry ? (
        <button type="button" className="bt" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

/** Closes nothing while a field holds a refused value: it gets the focus. What is typed is saved first. */
function canLeaveEditor() {
  flushSync(() => {
    if (document.activeElement.matches('.pp-ed input')) document.activeElement.blur();
  });
  const refused = document.querySelector('.pp-ed [aria-invalid]');
  refused?.focus();
  return !refused;
}

/** Leaving a field can bring up its reason, and the button would move away under the press. The click itself moves the focus. */
function holdStill(event) {
  if (event.target.closest('button') && document.activeElement.matches('.pp-ed input')) event.preventDefault();
}

function Team({ s, members, save, change }) {
  const [openId, setOpenId] = useState(null);
  const [backId, setBackId] = useState(null); // came back to the team just now
  const [changedId, setChangedId] = useState(null); // whose change the sign by Done is about
  const [removedId, setRemovedId] = useState(null);
  const [isAdding, setAdding] = useState(false);
  const focusNext = useRef(null); // {id, isMissing}: the row, or the first missing field

  const team = members.filter(({ id }) => s.people[id]?.show);
  const unready = team.filter(({ id }) => missingOf(s.people[id]));
  const removed = members.find(({ id }) => id === removedId && !s.people[id]?.show);
  const isLost = save.state === 'conflict' || (save.state === 'failed' && !save.draft);

  // After the effects of the window, which gives the focus back when it closes.
  useEffect(() => {
    if (!focusNext.current) return;
    const { id, isMissing } = focusNext.current;
    focusNext.current = null;
    const row = document.getElementById(`pp-row-${id}`);
    let target = row;
    if (isMissing && missingOf(s.people[id])) {
      target = lacksName(s.people[id])
        ? document.getElementById(`pp-name-${id}`)
        : document.querySelector(`#pp-ed-${CSS.escape(id)} [data-form]`);
    }
    row?.parentElement.scrollIntoView({ block: 'nearest' });
    target?.focus();
  });

  useEffect(() => {
    if (isLost) setChangedId(null);
    if (save.state !== 'saved') return undefined;
    const timer = setTimeout(() => setChangedId(null), SIGN_MS);
    return () => clearTimeout(timer);
  }, [isLost, save.state]);

  // Back by any way: a later removal on another device is not ours to undo.
  useEffect(() => {
    if (removedId && !removed) setRemovedId(null);
  }, [removedId, removed]);

  const saveOne = (id, patch) => {
    const before = { ...NEW_PERSON, ...s.people[id] };
    const reason = reasonOf(
      change((now) => ({ ...now, people: { ...now.people, [id]: { ...NEW_PERSON, ...now.people[id], ...patch } } })),
    );
    if (reason) setChangedId(null);
    else if (Object.keys(patch).some((key) => patch[key] !== before[key])) setChangedId(id);
    return reason;
  };

  const show = (id, isMissing = false) => {
    setOpenId(id);
    setBackId(null);
    focusNext.current = { id, isMissing };
  };
  const close = (id) => {
    if (!canLeaveEditor()) return;
    show(null);
    focusNext.current = { id };
  };
  const toggle = (id) => {
    if (id === openId) close(id);
    else if (canLeaveEditor()) show(id);
  };
  const finishSetup = () => {
    if (canLeaveEditor()) show(unready[0].id, true);
  };
  const add = (id) => {
    saveOne(id, { show: true });
    setAdding(false);
    setRemovedId(null);
    show(id, true);
    if (s.people[id]) setBackId(id);
  };
  const remove = (id) => {
    const at = team.findIndex((member) => member.id === id);
    saveOne(id, { show: false });
    setRemovedId(id);
    show(null);
    focusNext.current = { id: (team[at + 1] ?? team[at - 1]).id };
  };
  const undo = () => {
    saveOne(removed.id, { show: true });
    setRemovedId(null);
    focusNext.current = { id: removed.id };
  };

  return (
    <Box
      title="People"
      id="b-people"
      onMouseDown={holdStill}
      extra={
        <>
          <span className="mut sm">{team.length} in team</span>
          <button type="button" className="bt" onClick={() => setAdding(true)}>
            Add person
          </button>
        </>
      }
    >
      {unready.length ? (
        <div className="pp-banner" id="norules">
          <i className="dot" aria-hidden="true" />
          <p>
            Messages are off for{' '}
            {unready.length === 1 ? (
              <>
                <Text text={unready[0].name} /> until setup is finished.
              </>
            ) : (
              `${unready.length} people until Arabic name and form are set.`
            )}
          </p>
          <button type="button" className="lk" onClick={finishSetup}>
            Finish setup
          </button>
        </div>
      ) : null}
      {team.length === 0 || (team.length === 1 && openId === team[0].id) ? null : <Columns />}
      {team.length === 0 ? <p className="hint top">Nobody is chosen yet.</p> : null}
      <ul className="pp-list">
        {team.map((member) => {
          const { id } = member;
          const isOpen = id === openId;
          return (
            <PersonRow key={id} member={member} person={s.people[id]} isOpen={isOpen} onToggle={() => toggle(id)}>
              {isOpen ? (
                <PersonEditor
                  member={member}
                  person={s.people[id]}
                  isLast={team.length === 1}
                  isBack={backId === id}
                  sign={changedId === id ? save.state : ''}
                  save={(patch) => saveOne(id, patch)}
                  onRemove={() => remove(id)}
                  onDone={() => close(id)}
                />
              ) : null}
            </PersonRow>
          );
        })}
      </ul>
      <p className="pp-note">
        Annual and sick are days a year. Home is days a month. Removed people are hidden on every screen, and their
        numbers are kept if they come back.
      </p>
      <AddPerson isOpen={isAdding} onClose={() => setAdding(false)} members={members} people={s.people} onAdd={add} />
      {removed ? (
        <RemovedToast
          key={removed.id}
          name={removed.name}
          onUndo={undo}
          onClose={() => {
            setRemovedId(null);
            focusHeading();
          }}
          onTimeUp={() => setRemovedId(null)}
        />
      ) : null}
    </Box>
  );
}

/** `onRetry` is null when trying again can't help. */
export default function People({ s, members, isLoading, onRetry, save, change }) {
  const isRetrying = useRef(false);
  const isLoaded = Boolean(members);

  // The heading that had the focus is replaced along with the box.
  useEffect(() => {
    if (isLoaded && isRetrying.current && document.activeElement === document.body) focusHeading();
  }, [isLoaded]);

  if (isLoaded) return <Team s={s} members={members} save={save} change={change} />;
  const retry = () => {
    isRetrying.current = true;
    focusHeading(); // the button goes away
    onRetry();
  };
  return (
    <Box title="People" id="b-people">
      {isLoading ? <Loading /> : <Failed onRetry={onRetry && retry} />}
    </Box>
  );
}
