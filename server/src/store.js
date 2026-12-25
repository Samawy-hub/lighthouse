/** All the SQL of the store. */

// SQLite takes the other columns from the row that holds the MAX.
const LATEST = 'SELECT task_id, list_key, action, MAX(first_seen) AS first_seen, exact FROM action_history GROUP BY task_id';

const JOB_OK = `INSERT INTO jobs (name, last_ok, last_error) VALUES (?, ?, NULL)
  ON CONFLICT (name) DO UPDATE SET last_ok = excluded.last_ok, last_error = NULL`;

/** The newest row of every task ever seen. */
export async function latestActions(db) {
  return (await db.prepare(LATEST).all()).results;
}

export async function readJobsAndCounts(db) {
  const [jobs, counts] = await db.batch([
    db.prepare('SELECT name, last_ok, last_error FROM jobs'),
    db.prepare('SELECT list_key, status, count, day FROM counts'),
  ]);
  return { jobs: jobs.results, counts: counts.results };
}

/**
 * `lastOk` is null before the first good read. `latest` leaves out tasks whose newest row is in another list.
 * `previous` is the action before a NULL row.
 */
export async function readRecorded(db, job, listKey) {
  const [jobs, latest] = await db.batch([
    db.prepare('SELECT last_ok FROM jobs WHERE name = ?').bind(job),
    db.prepare(`SELECT task_id, action, first_seen, CASE WHEN action IS NULL THEN (
        SELECT older.action FROM action_history AS older
        WHERE older.task_id = latest.task_id AND older.first_seen < latest.first_seen
        ORDER BY older.first_seen DESC LIMIT 1) END AS previous
      FROM (${LATEST}) AS latest WHERE list_key = ?`).bind(listKey),
  ]);
  return { lastOk: jobs.results[0]?.last_ok ?? null, latest: latest.results };
}

/**
 * `changes` is [{task_id, action}], `falseGaps` is [{task_id, first_seen}] of NULL rows to remove.
 * Each goes as one JSON value: the free plan allows 50 queries a run.
 */
export async function saveActions(db, { job, listKey, now, exact, changes, falseGaps }) {
  await db.batch([
    db.prepare(`DELETE FROM action_history WHERE action IS NULL AND (task_id, first_seen) IN (
      SELECT json_extract(value, '$.task_id'), json_extract(value, '$.first_seen') FROM json_each(?))`)
      .bind(JSON.stringify(falseGaps)),
    db.prepare(`INSERT INTO action_history (task_id, list_key, action, first_seen, exact)
      SELECT json_extract(value, '$.task_id'), ?, json_extract(value, '$.action'), ?, ? FROM json_each(?)`)
      .bind(listKey, now, exact, JSON.stringify(changes)),
    db.prepare(JOB_OK).bind(job, now),
  ]);
}

export async function saveCount(db, { job, listKey, status, count, day, now }) {
  await db.batch([
    db.prepare(`INSERT INTO counts (list_key, status, count, day) VALUES (?, ?, ?, ?)
      ON CONFLICT (list_key, status) DO UPDATE SET count = excluded.count, day = excluded.day`)
      .bind(listKey, status, count, day),
    db.prepare(JOB_OK).bind(job, now),
  ]);
}

export async function saveFailure(db, job, code) {
  await db.prepare(`INSERT INTO jobs (name, last_ok, last_error) VALUES (?, NULL, ?)
    ON CONFLICT (name) DO UPDATE SET last_error = excluded.last_error`).bind(job, code).run();
}

/**
 * What the page needs, in one trip. `saved` is null and `version` 0 before settings were first saved.
 * `today` picks the skips; `writesFrom` (ms) is the oldest write listed. The error of a write stays here.
 */
export async function readStore(db, { today, writesFrom }) {
  const [settings, actions, counts, jobs, dismissed, skips, trials, writes, logged] = (await db.batch([
    db.prepare('SELECT body, version FROM settings WHERE id = 1'),
    db.prepare(LATEST),
    db.prepare('SELECT list_key, status, count, day FROM counts'),
    db.prepare('SELECT name, last_ok, last_error FROM jobs'),
    db.prepare('SELECT user_id AS user, day FROM dismissed_days'),
    db.prepare('SELECT user_id AS user, day, rule FROM skips WHERE day = ?').bind(today),
    db.prepare('SELECT rule, day FROM rule_trials'),
    db.prepare(`SELECT id, kind, user_id AS user, task_id AS taskId, rule, trial, state, created_at AS at
      FROM writes WHERE created_at >= ? ORDER BY created_at`).bind(writesFrom),
    db.prepare("SELECT task_id FROM writes WHERE kind = 'leave_log' AND state = 'sent' ORDER BY created_at"),
  ])).map(({ results }) => results);
  return {
    saved: settings.length ? JSON.parse(settings[0].body) : null,
    version: settings[0]?.version ?? 0,
    actions,
    counts,
    jobs,
    dismissed,
    skips,
    trials,
    writes: writes.map((write) => ({ ...write, trial: write.trial === 1 })),
    loggedLeaveIds: logged.map((write) => write.task_id),
  };
}

/** The saved settings, or null before they were first saved. */
export async function readSettings(db) {
  const body = await db.prepare('SELECT body FROM settings WHERE id = 1').first('body');
  return body === null ? null : JSON.parse(body);
}

/** `saved` is null and `version` 0 before settings were first saved. */
export async function readSettingsRow(db) {
  const row = await db.prepare('SELECT body, version FROM settings WHERE id = 1').first();
  return { saved: row ? JSON.parse(row.body) : null, version: row?.version ?? 0 };
}

/** The next version, or null when `version` is not the saved one. One statement, so of two saves at once one wins. */
export async function saveSettings(db, settings, version) {
  const { results } = await db.prepare(`INSERT INTO settings (id, body, version)
    SELECT 1, ?, ? + 1 WHERE ? = COALESCE((SELECT version FROM settings WHERE id = 1), 0)
    ON CONFLICT (id) DO UPDATE SET body = excluded.body, version = excluded.version RETURNING version`)
    .bind(JSON.stringify(settings), version, version).all();
  return results[0]?.version ?? null;
}

/** Saves a write as pending. Null when its ID is new, else the row that has it: {kind, user, taskId, state, code, at}. */
export async function claimWrite(db, { id, kind, user, taskId, rule, trial, day, now }) {
  const { results } = await db.prepare(`INSERT INTO writes (id, kind, user_id, task_id, rule, trial, state, day, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?) ON CONFLICT (id) DO NOTHING RETURNING id`)
    .bind(id, kind, user, taskId, rule, trial ? 1 : 0, day, now).all();
  if (results.length) return null;
  return db.prepare(`SELECT kind, user_id AS user, task_id AS taskId, state, error AS code, created_at AS at
    FROM writes WHERE id = ?`).bind(id).first();
}

/** `skipDay` also skips every rule for the person that day. `unlock` is the ID of a leave log whose days are free again. */
export async function finishWrite(db, { id, state, code, user, taskId, skipDay, unlock, now }) {
  const statements = [
    db.prepare('UPDATE writes SET state = ?, error = ?, user_id = ?, task_id = ?, done_at = ? WHERE id = ?')
      .bind(state, code, user, taskId, now, id),
  ];
  if (skipDay) statements.push(db.prepare("INSERT OR IGNORE INTO skips (user_id, day, rule) VALUES (?, ?, '')").bind(user, skipDay));
  if (unlock) statements.push(db.prepare('DELETE FROM leave_locks WHERE write_id = ?').bind(unlock));
  await db.batch(statements);
}

/** The ID of the write that logged this leave request, or null. */
export async function findLeaveLog(db, taskId) {
  return db.prepare("SELECT id FROM writes WHERE kind = 'leave_log' AND state = 'sent' AND task_id = ?").bind(taskId).first('id');
}

/** True while an answer claimed before `id`, and after `since`, still runs for the same request. Rows get rowids in order. */
export async function isBeingAnswered(db, { id, taskId, since }) {
  const row = await db.prepare(`SELECT id FROM writes WHERE kind = 'leave_answer' AND state = 'pending' AND task_id = ?
    AND created_at > ? AND rowid < (SELECT rowid FROM writes WHERE id = ?)`).bind(taskId, since, id).first();
  return row !== null;
}

/** Holds all the days for one leave log, or none. Gives the days another log holds. Locks from `since` or before are over. */
export async function lockDays(db, { id, user, days, now, since }) {
  const list = JSON.stringify(days);
  try {
    await db.batch([
      db.prepare('DELETE FROM leave_locks WHERE created_at <= ?').bind(since),
      db.prepare('INSERT INTO leave_locks (user_id, day, write_id, created_at) SELECT ?, value, ?, ? FROM json_each(?)')
        .bind(user, id, now, list),
    ]);
    return [];
  } catch (error) {
    const { results } = await db.prepare(`SELECT day FROM leave_locks WHERE user_id = ? AND created_at > ?
      AND day IN (SELECT value FROM json_each(?)) ORDER BY day`).bind(user, since, list).all();
    if (!results.length) throw error; // no conflict: the store itself failed
    return results.map(({ day }) => day);
  }
}

export async function dismissDay(db, user, day) {
  await db.prepare('INSERT OR IGNORE INTO dismissed_days (user_id, day) VALUES (?, ?)').bind(user, day).run();
}
