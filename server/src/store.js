/** All the SQL of the store. */

// SQLite takes the other columns from the row that holds the MAX.
const LATEST = 'SELECT task_id, list_key, action, MAX(first_seen) AS first_seen, exact FROM action_history GROUP BY task_id';

const JOB_OK = `INSERT INTO jobs (name, last_ok, last_error) VALUES (?, ?, NULL)
  ON CONFLICT (name) DO UPDATE SET last_ok = excluded.last_ok, last_error = NULL`;

/** The newest row of every task ever seen. */
export async function latestActions(db) {
  return (await db.prepare(LATEST).all()).results;
}

/** The newest row of every service, without those whose status says that they do not wait for us. */
export async function waitingActions(db) {
  return (await db.prepare(`SELECT list_key, action FROM (${LATEST}) WHERE (list_key, task_id) NOT IN (
    SELECT list_key, value FROM idle_services, json_each(task_ids))`).all()).results;
}

/** What a run needs to choose its job. `saved` is null before settings were first saved. */
export async function readRunState(db) {
  const [jobs, counts, settings, trials] = await db.batch([
    db.prepare('SELECT name, last_ok, last_error FROM jobs'),
    db.prepare('SELECT list_key, status, count, day FROM counts'),
    db.prepare('SELECT body FROM settings WHERE id = 1'),
    db.prepare('SELECT rule, day FROM rule_trials'),
  ]);
  const [row] = settings.results;
  return { jobs: jobs.results, counts: counts.results, saved: row ? JSON.parse(row.body) : null, trials: trials.results };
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
 * `changes` is [{task_id, action}], `falseGaps` is [{task_id, first_seen}] of NULL rows to remove, `idle` is [task_id].
 * Each goes as one JSON value: the free plan allows 50 queries a run.
 */
export async function saveActions(db, { job, listKey, now, exact, changes, falseGaps, idle }) {
  await db.batch([
    db.prepare(`DELETE FROM action_history WHERE action IS NULL AND (task_id, first_seen) IN (
      SELECT json_extract(value, '$.task_id'), json_extract(value, '$.first_seen') FROM json_each(?))`)
      .bind(JSON.stringify(falseGaps)),
    db.prepare(`INSERT INTO action_history (task_id, list_key, action, first_seen, exact)
      SELECT json_extract(value, '$.task_id'), ?, json_extract(value, '$.action'), ?, ? FROM json_each(?)`)
      .bind(listKey, now, exact, JSON.stringify(changes)),
    db.prepare(`INSERT INTO idle_services (list_key, task_ids) VALUES (?, ?)
      ON CONFLICT (list_key) DO UPDATE SET task_ids = excluded.task_ids`).bind(listKey, JSON.stringify(idle)),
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
 * `today` picks the skips and the checks; `writesFrom` (ms) is the oldest write listed. The error of a write stays here.
 */
export async function readStore(db, { today, writesFrom }) {
  const [settings, actions, counts, jobs, dismissed, skips, trials, checks, writes, logged] = (await db.batch([
    db.prepare('SELECT body, version FROM settings WHERE id = 1'),
    db.prepare(LATEST),
    db.prepare('SELECT list_key, status, count, day FROM counts'),
    db.prepare('SELECT name, last_ok, last_error FROM jobs'),
    db.prepare('SELECT user_id AS user, day FROM dismissed_days'),
    db.prepare('SELECT user_id AS user, day, rule FROM skips WHERE day = ?').bind(today),
    db.prepare('SELECT rule, day FROM rule_trials'),
    db.prepare('SELECT rule, day, user_id AS user FROM rule_checks WHERE day = ?').bind(today),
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
    checks,
    writes: writes.map((write) => ({ ...write, trial: write.trial === 1 })),
    loggedLeaveIds: logged.map((write) => write.task_id),
  };
}

/** The saved settings, or null before they were first saved. */
export async function readSettings(db) {
  const body = await db.prepare('SELECT body FROM settings WHERE id = 1').first('body');
  return body === null ? null : JSON.parse(body);
}

/** `saved` is null and `version` 0 before settings were first saved. `trials` is [{rule, day}]. */
export async function readSettingsRow(db) {
  const [settings, trials] = await db.batch([
    db.prepare('SELECT body, version FROM settings WHERE id = 1'),
    db.prepare('SELECT rule, day FROM rule_trials'),
  ]);
  const [row] = settings.results;
  return { saved: row ? JSON.parse(row.body) : null, version: row?.version ?? 0, trials: trials.results };
}

const IS_VERSION = '? = COALESCE((SELECT version FROM settings WHERE id = 1), 0)';

/**
 * The next version, or null when `version` is not the saved one. One statement, so of two saves at once one wins.
 * `started` is [{rule, day}] of the rules whose trial starts: each gets its trial day, and begins `today` anew. These statements
 * come before the save, while the version can still tell whether it will win.
 */
export async function saveSettings(db, settings, version, { started, today }) {
  const save = db.prepare(`INSERT INTO settings (id, body, version)
    SELECT 1, ?, ? + 1 WHERE ${IS_VERSION}
    ON CONFLICT (id) DO UPDATE SET body = excluded.body, version = excluded.version RETURNING version`)
    .bind(JSON.stringify(settings), version, version);
  const list = JSON.stringify(started);
  const trials = started.length ? [
    db.prepare(`INSERT INTO rule_trials (rule, day)
      SELECT json_extract(value, '$.rule'), json_extract(value, '$.day') FROM json_each(?) WHERE ${IS_VERSION}
      ON CONFLICT (rule) DO UPDATE SET day = excluded.day`).bind(list, version),
    db.prepare(`DELETE FROM rule_checks WHERE day = ? AND rule IN (SELECT json_extract(value, '$.rule') FROM json_each(?))
      AND ${IS_VERSION}`).bind(today, list, version),
    db.prepare(`DELETE FROM jobs WHERE name IN (SELECT 'rule:' || json_extract(value, '$.rule') FROM json_each(?))
      AND ${IS_VERSION}`).bind(list, version),
  ] : [];
  const { results } = (await db.batch([...trials, save])).at(-1);
  return results[0]?.version ?? null;
}

/** Whether a message that counts was saved for the person since a time. The reminder is the owner's own, and never counts. */
const HAS_MESSAGE = `EXISTS (SELECT 1 FROM writes WHERE kind = 'message' AND user_id = ? AND rule IS NOT 'reminder'
  AND trial = 0 AND state <> 'failed' AND created_at >= ?)`;

const FOUND = 'kind, user_id AS user, task_id AS taskId, trial, state, error AS code, created_at AS at, press_id AS press';

/**
 * Saves a write as pending. Null when its ID is new, else the row that has it: {kind, user, taskId, trial, state, code, at, press}.
 * `press` is the page's own ID of a rule's message, null for the rest.
 * The ID of a rule is the same all day, so its row is taken over, as if new, when it failed: that message did not go. Not by
 * the press that failed: it has been told so. The scheduled runs have no press.
 * With `aloneSince` (ms) it is not saved, and gives {isTaken: true}, when a message that counts was saved for this person
 * since then. One statement, so of two different messages, or two second tries, at once only one is saved.
 */
export async function claimWrite(db, { id, kind, user, taskId, rule, trial, day, now, aloneSince = null, press = null }) {
  const { results } = await db.prepare(`INSERT INTO writes (id, kind, user_id, task_id, rule, trial, state, day, created_at, press_id)
    SELECT ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ? WHERE ? IS NULL OR NOT ${HAS_MESSAGE}
    ON CONFLICT (id) DO UPDATE SET state = 'pending', error = NULL, day = excluded.day, created_at = excluded.created_at, done_at = NULL,
        press_id = excluded.press_id
      WHERE writes.state = 'failed' AND writes.rule = excluded.rule
        AND (excluded.press_id IS NULL OR writes.press_id IS NOT excluded.press_id)
    RETURNING id`)
    .bind(id, kind, user, taskId, rule, trial ? 1 : 0, day, now, press, aloneSince, user, aloneSince).all();
  if (results.length) return null;
  // A row that failed and was not taken over: say so only when another message is the reason.
  const found = await db.prepare(`SELECT ${FOUND},
      state = 'failed' AND rule IS NOT NULL AND ? IS NOT NULL AND ${HAS_MESSAGE} AS isBlocked
    FROM writes WHERE id = ?`).bind(aloneSince, user, aloneSince, id).first();
  if (!found || found.isBlocked) return { isTaken: true };
  const { isBlocked, ...row } = found;
  return row;
}

/** The write of this press that has one of these two IDs, as claimWrite gives a row, or null. */
export async function findPress(db, press, [id, otherId]) {
  return db.prepare(`SELECT ${FOUND} FROM writes WHERE press_id = ? AND id IN (?, ?)`).bind(press, id, otherId).first();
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

// The standing rules

/**
 * What decides whether a rule may write to these people, in one statement: a run has 50. `writes` holds their messages
 * since `writesFrom` (ms), and those of rules from any time. `version` is that of the settings, 0 before they were first saved.
 */
export async function readRuleState(db, { users, today, writesFrom }) {
  const list = JSON.stringify(users);
  const row = await db.prepare(`SELECT
      (SELECT body FROM settings WHERE id = 1) AS saved,
      COALESCE((SELECT version FROM settings WHERE id = 1), 0) AS version,
      (SELECT json_group_array(json_object('rule', rule, 'day', day)) FROM rule_trials) AS trials,
      (SELECT json_group_array(json_object('id', id, 'kind', kind, 'user', user_id, 'rule', rule, 'trial', trial, 'state', state,
        'at', created_at)) FROM writes WHERE kind = 'message' AND user_id IN (SELECT value FROM json_each(?))
        AND (rule IS NOT NULL OR created_at >= ?)) AS writes,
      (SELECT json_group_array(json_object('user', user_id, 'day', day, 'rule', rule)) FROM skips WHERE day = ?) AS skips,
      (SELECT json_group_array(json_object('user', user_id, 'day', day)) FROM dismissed_days
        WHERE user_id IN (SELECT value FROM json_each(?))) AS dismissed`).bind(list, writesFrom, today, list).first();
  return Object.fromEntries(Object.entries(row).map(([name, text]) => [name, JSON.parse(text)])); // JSON.parse(null) is null
}

/**
 * The trial days before `today`: {rule, day, lastOk, wasSent}. `lastOk` (ms) is when the server last finished the rule, and
 * `wasSent` is 1 when a trial message of that day or later reached the owner, or may have: a row stays pending when its end
 * could not be saved.
 */
export async function pastTrials(db, today) {
  return (await db.prepare(`SELECT rule, day, (SELECT last_ok FROM jobs WHERE name = 'rule:' || trials.rule) AS lastOk,
      EXISTS (SELECT 1 FROM writes WHERE kind = 'message' AND trial = 1 AND state <> 'failed'
        AND writes.rule = trials.rule AND writes.day >= trials.day) AS wasSent
    FROM rule_trials AS trials WHERE day < ?`).bind(today).all()).results;
}

/** Not when a save has given the rule another day since `from` was read. */
export async function moveTrial(db, { rule, from, to }) {
  await db.prepare('UPDATE rule_trials SET day = ? WHERE rule = ? AND day = ?').bind(to, rule, from).run();
}

/** The users this rule has decided about that day. */
export async function readChecked(db, rule, day) {
  const { results } = await db.prepare('SELECT user_id FROM rule_checks WHERE rule = ? AND day = ?').bind(rule, day).all();
  return results.map((row) => row.user_id);
}

// A save that restarts a rule clears its checks and its job row. A run that began before the save must not put them back, so
// both statements mark nothing unless `version`, which the run began with, is still the saved one.

export async function saveCheck(db, { rule, day, user, version }) {
  await db.prepare(`INSERT OR IGNORE INTO rule_checks (rule, day, user_id) SELECT ?, ?, ? WHERE ${IS_VERSION}`)
    .bind(rule, day, user, version).run();
}

/** Marks the rule finished for the day, and forgets the checks from before `keepFrom`. */
export async function finishRule(db, { job, now, keepFrom, version }) {
  await db.batch([
    db.prepare(`INSERT INTO jobs (name, last_ok, last_error) SELECT ?, ?, NULL WHERE ${IS_VERSION}
      ON CONFLICT (name) DO UPDATE SET last_ok = excluded.last_ok, last_error = NULL`).bind(job, now, version),
    db.prepare('DELETE FROM rule_checks WHERE day < ?').bind(keepFrom),
  ]);
}

export async function saveSkip(db, { user, day, rule }) {
  await db.prepare('INSERT OR IGNORE INTO skips (user_id, day, rule) VALUES (?, ?, ?)').bind(user, day, rule).run();
}
