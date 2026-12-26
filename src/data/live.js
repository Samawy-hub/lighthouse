/**
 * The one question about what moves all the time: GET /api/live, asked again when the server says so.
 * Here is when to ask and which answer counts. What an answer means is in sources.js.
 */

const MINUTE_MS = 60_000;
const AFTER_FAILURE_MS = [6000, 12_000, 24_000, 48_000, MINUTE_MS];
const ASK_AGAIN_MS = 6000; // when an answer does not say
const LEAST_WAIT_MS = 1000;
const MOST_WAIT_MS = 5 * MINUTE_MS; // the server waits no longer than this for ClickUp
const TOGETHER_MS = 1000; // a page that comes back is told so by several events at once

/**
 * `now` never goes back. `readsUntil()` is until when questions may go: 0 = none now, Infinity = as long as the page is open.
 * `onAsk` runs before each question, and what it gives comes back with the answer. `onAnswer` puts an answer on the page. When it throws, the answer counts as a failure and its version is not kept.
 */
export function createLive({ ask, now, setTimer, clearTimer, readsUntil, onAsk, onAnswer, onError }) {
  let version = null; // of the last answer that is on the page
  let isForgotten = false; // forget() came after the question went
  let number = 0; // of the last question: only its answer counts
  let isAsking = false;
  let timer = null;
  let failures = 0;
  let holdUntil = 0; // after "slow down"
  let calledAt = null; // when askNow last sent one

  const canAsk = () => now() < readsUntil();

  function clear() {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  function wait(ms) {
    clear();
    if (now() + ms >= readsUntil()) return;
    timer = setTimer(() => {
      timer = null;
      send();
    }, ms);
  }

  function waitAfter(error) {
    if (error?.code === 'slow_down') {
      const ms = (error.retryAfter > 0 ? error.retryAfter : 60) * 1000;
      holdUntil = now() + ms;
      return ms;
    }
    failures += 1;
    return AFTER_FAILURE_MS[Math.min(failures, AFTER_FAILURE_MS.length) - 1];
  }

  async function send() {
    clear();
    if (!canAsk()) return;
    if (now() < holdUntil) {
      wait(holdUntil - now());
      return;
    }
    const noted = onAsk();
    number += 1;
    const own = number;
    isAsking = true;
    isForgotten = false;
    let ms;
    try {
      const answer = await ask(version);
      if (own !== number) return;
      onAnswer(answer, noted);
      version = isForgotten ? null : answer.version;
      failures = 0;
      const wanted = Number.isFinite(answer.askAgainIn) ? answer.askAgainIn : ASK_AGAIN_MS;
      ms = Math.min(MOST_WAIT_MS, Math.max(LEAST_WAIT_MS, wanted));
    } catch (error) {
      if (own !== number) return;
      calledAt = null; // an event that comes now must not be taken for the one that failed
      ms = waitAfter(error);
      onError(typeof error?.code === 'string' ? error.code : 'clickup_down');
    }
    isAsking = false;
    wait(ms);
  }

  return {
    /**
     * Asks at once. A question that is under way may hang on a dead connection, so it no longer counts.
     * False when one was sent like this a moment ago; `isForced` sends another one.
     */
    askNow({ isForced = false } = {}) {
      const isTogether = calledAt !== null && Math.abs(now() - calledAt) < TOGETHER_MS && (isAsking || timer !== null);
      if (isTogether && !isForced) return false;
      calledAt = now();
      send();
      return true;
    },
    /** The page no longer has a part it was given, so the next answer must hold everything. */
    forget() {
      version = null;
      isForgotten = true;
    },
    /** No new question. The answer to the one under way still counts. */
    pause: clear,
    stop() {
      clear();
      number += 1;
      isAsking = false;
    },
    /** Someone asked to try again: what went wrong before no longer counts. */
    reset() {
      failures = 0;
      holdUntil = 0;
    },
  };
}
