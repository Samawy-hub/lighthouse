import React, { useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useModel } from '../useModel.js';
import { Bar } from '../parts/Shapes.jsx';
import { goTo } from '../parts/goTo.js';
import { canOfferRetry } from '../parts/helpers.js';
import { toastPlace } from '../parts/Toast.jsx';
import Account from './Account.jsx';
import ClickUp from './ClickUp.jsx';
import LeaveAndHolidays from './LeaveAndHolidays.jsx';
import Limits from './Limits.jsx';
import LiveStatus from './LiveStatus.jsx';
import Messages from './Messages.jsx';
import People from './People.jsx';
import Rules from './Rules.jsx';
import WorkingHours from './WorkingHours.jsx';
import { reasonOf } from './fields.jsx';
import { saver } from './saver.js';
import './settings.css';

const NOTES = {
  idle: 'Changes save on their own',
  saving: 'Saving…',
  saved: 'Saved',
  conflict: 'Changed on another device',
  failed: 'Not saved',
  waiting: 'Not saved',
};

function whyFailed({ code, errors, draft }) {
  if (!draft) return errors.length ? `The server refused it: ${reasonOf(errors)}.` : 'The server refused it.';
  if (code === 'signed_out') return 'Sign in again, then try again.';
  if (code === 'offline') return 'Lighthouse got no answer. Your change is kept here until you leave the page.';
  return "The server or ClickUp didn't answer. Your change is kept here until you leave the page.";
}

function SaveTrouble({ save }) {
  if (save.state !== 'conflict' && save.state !== 'failed') return null;
  const isConflict = save.state === 'conflict';
  return createPortal(
    <div id="save-toast">
      <div>
        <b>{NOTES[save.state]}</b>
        <p>{isConflict ? 'Your last change was not saved. These are the settings of the other device.' : whyFailed(save)}</p>
      </div>
      {save.draft ? (
        <button type="button" onClick={saver.retry}>
          Try again
        </button>
      ) : null}
      <button type="button" onClick={saver.dismiss}>
        Close
      </button>
    </div>,
    toastPlace,
  );
}

function SettingsShapes() {
  const box = (rows, key) => (
    <div className="pn" key={key}>
      <div className="ph2">
        <Bar width="140px" height={14} />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div className="fr" key={i}>
          <Bar width="60%" />
          <Bar width="66px" height={24} />
        </div>
      ))}
    </div>
  );
  return (
    <>
      <div className="bar">
        <h2>Settings</h2>
      </div>
      <section className="lo" aria-busy="true">
        <div className="lc">{[4, 6].map(box)}</div>
        <div className="lc">{[6, 2, 3].map(box)}</div>
      </section>
    </>
  );
}

function SettingsFailed() {
  return (
    <section className="hero dn">
      <div>
        <h2>Settings didn&apos;t load</h2>
        <p>They can&apos;t be shown or changed until they load.</p>
      </div>
    </section>
  );
}

export default function Settings() {
  const { now, data, status, signedOut, retry } = useModel();
  const save = useSyncExternalStore(saver.subscribe, saver.snapshot);
  const { store, members, lists: statuses } = data;
  const isShown = Boolean(store);

  useEffect(() => {
    if (isShown) goTo(window.location.hash.slice(1));
  }, [isShown]);

  if (!store && status.store.state === 'loading') return <SettingsShapes />;
  if (!store) {
    return (
      <>
        <SettingsFailed />
        <section className="lo">
          <div className="lc">
            <Account />
          </div>
        </section>
      </>
    );
  }

  const s = save.draft ?? store.settings;
  const { lists } = store.config;
  const change = (edit) => saver.change(edit, store);

  return (
    <>
      <div className="bar">
        <h2>Settings</h2>
        <span className="sm mut" id="sv" role="status">
          {NOTES[save.state]}
        </span>
      </div>
      <section className="lo">
        <div className="lc">
          <WorkingHours s={s} now={now} change={change} />
          <Limits s={s} lists={lists} statuses={statuses} change={change} />
          <Messages s={s} now={now} change={change} />
          <Rules />
        </div>
        <div className="lc">
          <People
            s={s}
            members={members}
            isLoading={status.members.state === 'loading'}
            onRetry={canOfferRetry(status, signedOut) ? retry : null}
            save={save}
            change={change}
          />
          <LiveStatus s={s} change={change} />
          <LeaveAndHolidays s={s} change={change} />
          <ClickUp
            s={s}
            lists={lists}
            jobs={store.jobs}
            status={status}
            signedOut={signedOut}
            now={now}
            change={change}
          />
          <Account />
        </div>
      </section>
      <SaveTrouble save={save} />
    </>
  );
}
