-- The ID the page gave to the press that sent a rule's message: the write's own ID is built by the server.
ALTER TABLE writes ADD COLUMN press_id TEXT;

-- By the last read of each services list, the tasks (JSON) whose action waits for us and whose status does not: on hold, blocked, done.
CREATE TABLE idle_services (list_key TEXT PRIMARY KEY, task_ids TEXT NOT NULL);
