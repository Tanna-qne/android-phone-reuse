CREATE TABLE IF NOT EXISTS tasks(
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, created INTEGER NOT NULL,
 lease TEXT, until_ms INTEGER, result TEXT
);
CREATE INDEX IF NOT EXISTS tasks_age ON tasks(created);
