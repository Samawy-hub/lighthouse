/** The words beside the live dot: how much of what is on the screen comes from the server now. */
export function headerLive(status, signedOut) {
  if (signedOut) {
    return { text: 'Signed out', short: 'Sign in', tone: 'none' };
  }
  const values = Object.values(status || {});
  if (values.some((s) => s.code === 'key_refused')) {
    return { text: 'ClickUp key needed', short: 'Key needed', tone: 'none' };
  }
  // The store is the server's own: it says nothing about ClickUp.
  const anyOk = Object.entries(status || {}).some(([name, s]) => name !== 'store' && s.state === 'ok');
  const anyLoading = values.some((s) => s.state === 'loading');
  const anyFailed = values.some((s) => s.state === 'failed');

  if (!anyOk && anyFailed) {
    return { text: 'Not connected', short: 'Offline', tone: 'none' };
  }
  if (!anyOk && anyLoading) {
    return { text: 'Connecting to ClickUp', short: 'Connecting', tone: 'off' };
  }
  if (anyFailed) {
    return { text: 'Live, some data missing', short: 'Partly live', tone: 'break' };
  }
  return { text: 'Live from ClickUp', short: 'Live', tone: 'work' };
}
