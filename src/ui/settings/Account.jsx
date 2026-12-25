import React, { useRef, useState } from 'react';
import { api } from '../../data/api.js';
import { wipe } from '../../data/device.js';
import { leave, tellOtherTabs } from '../../data/signedOut.js';
import Panel from '../parts/Panel.jsx';
import { useModel } from '../useModel.js';
import { Box, Reason, Row } from './fields.jsx';

let isSessionOver = false; // outside the component: Settings can be left and opened again

export default function Account() {
  const { signedOut } = useModel();
  const [isAsking, setAsking] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const busy = useRef(false); // two presses can come before the page is drawn again

  const ask = () => {
    setProblem('');
    setAsking(true);
  };
  const close = () => setAsking(false);

  /** Gives what went wrong, or ''. The server comes first: while the session is open, nothing on the device is removed. */
  const endAll = async () => {
    if (!isSessionOver && !signedOut) {
      try {
        await api.send('logout', {});
      } catch {
        return "Lighthouse couldn't sign you out. Check your connection and try again.";
      }
      isSessionOver = true;
    }
    tellOtherTabs();
    window.stop(); // an answer still on its way would be stored again
    try {
      await wipe();
    } catch {
      return "You are signed out, but the data on this device couldn't be removed. Try again.";
    }
    return '';
  };

  const signOut = async () => {
    if (busy.current) return;
    busy.current = true;
    setBusy(true);
    setProblem('');
    const failure = await endAll();
    if (!failure) {
      leave();
      return;
    }
    busy.current = false;
    setBusy(false);
    setProblem(failure);
  };

  return (
    <Box title="Account">
      <Row title="This device" note="Only your email can open Lighthouse">
        <button type="button" className="bt" onClick={ask}>
          Sign out
        </button>
      </Row>
      <Panel open={isAsking} onClose={close} labelledBy="soh">
        <h2 id="soh">Sign out?</h2>
        <p className="mut">
          Everything Lighthouse keeps on this device is removed. Settings stay on the server.
        </p>
        <Reason>{problem}</Reason>
        <div className="ln out">
          <button type="button" className="bt" onClick={close}>
            Cancel
          </button>
          <button type="button" className="bt go" aria-disabled={isBusy || undefined} onClick={signOut}>
            Sign out
          </button>
        </div>
      </Panel>
    </Box>
  );
}
