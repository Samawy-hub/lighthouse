-- The whole store. Times are in ms, days are Cairo days (YYYY-MM-DD).

CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), body TEXT NOT NULL, version INTEGER NOT NULL);

-- One row each time a service's Current Action changed. '' = no action, NULL = no longer among the open services.
-- exact = 0 when the change may be much older than first_seen.
CREATE TABLE action_history (task_id TEXT, list_key TEXT, action TEXT, first_seen INTEGER, exact INTEGER, PRIMARY KEY (task_id, first_seen));

CREATE TABLE counts (list_key TEXT, status TEXT, count INTEGER, day TEXT, PRIMARY KEY (list_key, status));

CREATE TABLE jobs (name TEXT PRIMARY KEY, last_ok INTEGER, last_error TEXT);

CREATE TABLE dismissed_days (user_id TEXT, day TEXT, PRIMARY KEY (user_id, day));

-- rule '' = every rule
CREATE TABLE skips (user_id TEXT, day TEXT, rule TEXT, PRIMARY KEY (user_id, day, rule));

CREATE TABLE rule_trials (rule TEXT PRIMARY KEY, day TEXT);

CREATE TABLE writes (id TEXT PRIMARY KEY, kind TEXT, user_id TEXT, task_id TEXT, rule TEXT, trial INTEGER DEFAULT 0, state TEXT, error TEXT, day TEXT, created_at INTEGER, done_at INTEGER);

CREATE TABLE leave_locks (user_id TEXT, day TEXT, write_id TEXT, created_at INTEGER, PRIMARY KEY (user_id, day));
