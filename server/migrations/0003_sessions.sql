-- Open sessions of the page. Times in ms. The cookie holds the token, this table only its SHA-256.
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL);
