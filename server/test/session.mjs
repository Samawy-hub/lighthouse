/** Signs a test in: puts a session in its database and gives the Cookie header that belongs to it. */

import { createHash } from 'node:crypto';
import { mock } from 'node:test';

const DAY = 24 * 3600_000;

// Node warns once that SQLite and the mocked timers are experimental. Let it do so now, not among the log lines a test checks.
void mock.timers;
await new Promise((resolve) => { setImmediate(resolve); });

/** The secrets of the sign-in, all invented. */
export const SIGN_IN = {
  GOOGLE_CLIENT_ID: '1234-invented.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'invented-client-secret',
  ALLOWED_EMAIL: 'lead@example.com',
  APP_ORIGIN: 'https://app.example',
};

export async function openSession(env, {
  token = 'invented-session-'.padEnd(43, 'x'), email = 'lead@example.com', expiresAt = Date.now() + 30 * DAY,
} = {}) {
  const hash = createHash('sha256').update(token).digest('base64url');
  await env.DB.prepare('INSERT INTO sessions (token_hash, email, expires_at) VALUES (?, ?, ?)').bind(hash, email, expiresAt).run();
  return `__Host-lh_session=${token}`;
}
