/** What stands on the screen when the page itself breaks. A saved copy may be why, so it is dropped and the page loads again, once an hour at most. */

import React from 'react';
import { drop } from '../data/device.js';

const FLAG = 'lh-broke';
const LONGEST_DROP = 3000;
const DROP_AGAIN_AFTER = 60 * 60_000; // an installed app keeps its window, and this note, for days

/** True once an hour in this window. Where nothing can be noted down it never is, or the page could go round for ever. */
function isFirstTime() {
  try {
    const now = Date.now();
    const last = sessionStorage.getItem(FLAG);
    if (last !== null && Math.abs(now - Number(last)) < DROP_AGAIN_AFTER) return false;
    sessionStorage.setItem(FLAG, String(now));
    return true;
  } catch {
    return false;
  }
}

async function dropAndReload() {
  const limit = new Promise((resolve) => { setTimeout(resolve, LONGEST_DROP); });
  await Promise.race([drop().catch(() => {}), limit]);
  window.location.reload();
}

export default class ErrorBoundary extends React.Component {
  state = { isBroken: false, isAgain: false };

  isLeaving = false;

  static getDerivedStateFromError() {
    return { isBroken: true };
  }

  componentDidCatch() {
    if (this.isLeaving) return; // more than one part may break at once
    if (isFirstTime()) {
      this.isLeaving = true;
      dropAndReload();
    } else {
      this.setState({ isAgain: true });
    }
  }

  render() {
    if (!this.state.isBroken) return this.props.children;
    if (!this.state.isAgain) return null;
    return (
      <main className="in" id="broken">
        <section className="hero dn">
          <div role="alert">
            <h2>Lighthouse can&apos;t show this page</h2>
            <p>Something in it broke, twice. Nothing changed in ClickUp because of that. Try again, now or after the next update.</p>
            <div className="ln">
              <button type="button" className="bt" onClick={dropAndReload}>
                Reload
              </button>
            </div>
          </div>
        </section>
      </main>
    );
  }
}