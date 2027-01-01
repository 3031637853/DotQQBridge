CREATE TABLE probe_calls (
  principal TEXT NOT NULL, method TEXT NOT NULL,
  attempts INTEGER NOT NULL, errors INTEGER NOT NULL,
  last_at INTEGER NOT NULL, last_outcome TEXT NOT NULL,
  PRIMARY KEY (principal,method)
);
