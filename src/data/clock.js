/**
 * The server's time. A device clock can be wrong, and the times of ClickUp and of the server are compared with now.
 * Waits stay on the device's own clock.
 */

const OFF_MS = 1000; // less is only the way of the answer
const LONGEST_MS = 21_000; // api.js gives a request up after 20 s

export function createClock(deviceNow = () => Date.now()) {
  let offset = 0;
  const listeners = new Set();
  return {
    now: () => deviceNow() + offset,
    /** How far the server is ahead of the device. `subscribe` tells when that changes. */
    offset: () => offset,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /**
     * `serverNow` is the time in an answer to a question that went at `askedAt`, by the device's clock. It was right at
     * some moment since then, so a slow answer does not move the time. When the question seems to have taken less than
     * nothing, or longer than one can, the device's clock was moved meanwhile, and only the moment of the answer counts.
     */
    hear(serverNow, askedAt = deviceNow()) {
      if (!Number.isFinite(serverNow)) return;
      const took = deviceNow() - askedAt;
      const least = serverNow - deviceNow();
      const most = took >= 0 && took <= LONGEST_MS ? least + took : least;
      if (offset >= least - OFF_MS && offset <= most + OFF_MS) return;
      offset = least;
      listeners.forEach((listener) => listener());
    },
  };
}

/**
 * The device's time for waits. When its clock is put back, this one goes on from where it was, so that no moment kept
 * from before is suddenly far away.
 */
export function neverBack(deviceNow) {
  let last = -Infinity;
  let ahead = 0;
  return () => {
    ahead = Math.max(ahead, last - deviceNow());
    last = deviceNow() + ahead;
    return last;
  };
}

/** The one clock of this page. */
export const clock = createClock();

/** The one time of this page for what came before what: a result, and the start of a read. */
export const pageNow = neverBack(() => Date.now());
