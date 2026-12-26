import { wipe } from './device.js';

const LONGEST_WIPE = 3000;
let hasLeft = false;

/** Leaves for a new document, which cleans the device before anything there reads or writes. */
export function leave() {
  hasLeft = true;
  window.location.replace('/?signed-out');
}

function openChannel() {
  try {
    return new BroadcastChannel('lh-signed-out');
  } catch {
    return null; // this browser has none: the other tabs find out from their next 401
  }
}

// Only the tab where Sign out was pressed ever tells. One that hears it leaves without a word, so nothing goes round.
const channel = openChannel();
if (channel) channel.onmessage = leave;

export const tellOtherTabs = () => channel?.postMessage('signed-out');

window.addEventListener('pageshow', (event) => {
  if (event.persisted && hasLeft) window.location.reload();
});

/** Removes what is on the device. It also fails when the storage takes too long: then nobody knows whether it was removed. */
export async function wipeInTime() {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('The storage did not answer')), LONGEST_WIPE);
  });
  try {
    await Promise.race([wipe(), limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** After a sign-out: what the old page still wrote is removed. It never fails and never waits for long. */
export async function startClean() {
  if (!new URLSearchParams(window.location.search).has('signed-out')) return;
  await wipeInTime().catch(() => {});
  window.history.replaceState(null, '', '/');
}
