import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchAllowedPath } from '../src/allowList.js';

const TEAM = '20000001';

test('allows every path the app uses', () => {
  const paths = [
    '/user',
    `/team/${TEAM}`,
    `/team/${TEAM}/space`,
    `/team/${TEAM}/task`,
    `/team/${TEAM}/time_entries`,
    `/team/${TEAM}/time_entries/current`,
    '/space/123/folder',
    '/space/123/list',
    '/list/456',
    '/list/456/task',
    '/list/456/field',
    '/task/abc123',
    '/task/bulk_time_in_status/task_ids',
  ];
  for (const p of paths) assert.equal(matchAllowedPath(p, TEAM).ok, true, p);
});

test('refuses another workspace', () => {
  const r = matchAllowedPath('/team/99999999/time_entries', TEAM);
  assert.deepEqual([r.ok, r.status], [false, 403]);
});

test('refuses paths that are not on the list', () => {
  for (const p of [
    '/team', '/team/20000001/goal', '/task/abc/comment', '/list/1/member', '/user/../team',
    '/task/abc123/time', '/webhook', '/oauth/token', '//user', '/list/abc', '', '/team/20000001/',
  ]) {
    const r = matchAllowedPath(p, TEAM);
    assert.equal(r.ok, false, p);
    assert.equal(r.status, 404, p);
  }
});

test('refuses very long paths', () => {
  assert.equal(matchAllowedPath(`/task/${'a'.repeat(300)}`, TEAM).ok, false);
});
