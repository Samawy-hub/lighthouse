/** All the SQL of the recording. */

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
