import { formatClock, formatNames } from '../parts/format.js';

const NAMES = {
  members: 'people',
  timers: 'timers',
  today: "today's hours",
  older: 'earlier hours',
  books: 'books',
  services: 'services',
  projects: 'projects',
  leave: 'leave',
  home: 'home days',
};

/** What Settings says about ClickUp: {text, tone, isKeyRefused}. `status` is the one of src/data/sources.js. */
export function connection(status, signedOut) {
  const sources = Object.keys(NAMES).map((name) => ({ name, ...status[name] }));
  const at = Math.max(...sources.map((source) => source.at ?? 0)) || null;
  const failed = sources.filter((source) => source.state === 'failed');

  if (signedOut) return { text: 'Signed out', tone: 'none' };
  if (failed.some((source) => source.code === 'key_refused')) return { text: 'Key refused', tone: 'none', isKeyRefused: true };
  if (sources.some((source) => source.state === 'ok')) {
    if (failed.length === 0) return { text: `Connected, read at ${formatClock(at)}`, tone: 'work' };
    const names = formatNames(failed.map((source) => NAMES[source.name]));
    return { text: `Connected, ${names} didn't load`, tone: 'break' };
  }
  if (failed.length === 0) return { text: 'Connecting', tone: 'off' };
  if (at) return { text: `Not answering since ${formatClock(at)}`, tone: 'break' };
  return { text: 'Not connected', tone: 'none' };
}
