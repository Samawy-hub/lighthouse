import React, { useState } from 'react';
import { wipe } from '../../data/device.js';
import Panel from '../parts/Panel.jsx';
import { Box, Reason, Row } from './fields.jsx';

export default function Account() {
  const [isAsking, setAsking] = useState(false);
  const [hasFailed, setFailed] = useState(false);
  const close = () => {
    setAsking(false);
    setFailed(false);
  };
  const signOut = async () => {
    window.stop(); // an answer still on its way would be stored again
    try {
      await wipe();
    } catch {
      setFailed(true);
      return;
    }
    window.location.assign('/cdn-cgi/access/logout');
  };

  return (
    <Box title="Account">
      <Row title="This device" note="Only your email can open Lighthouse">
        <button type="button" className="bt" onClick={() => setAsking(true)}>
          Sign out
        </button>
      </Row>
      <Panel open={isAsking} onClose={close} labelledBy="soh">
        <h2 id="soh">Sign out?</h2>
        <p className="mut">
          Everything Lighthouse keeps on this device is removed. Settings stay on the server.
        </p>
        <Reason>{hasFailed ? "The data on this device couldn't be removed, so you are still signed in. Try again." : ''}</Reason>
        <div className="ln out">
          <button type="button" className="bt" onClick={close}>
            Cancel
          </button>
          <button type="button" className="bt go" onClick={signOut}>
            Sign out
          </button>
        </div>
      </Panel>
    </Box>
  );
}
