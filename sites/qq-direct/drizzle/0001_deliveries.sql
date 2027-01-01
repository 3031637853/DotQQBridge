CREATE TABLE probe_deliveries (
  id TEXT PRIMARY KEY, principal TEXT NOT NULL, subscription_id TEXT NOT NULL,
  state TEXT NOT NULL, http INTEGER, created INTEGER NOT NULL, finished INTEGER,
  observed INTEGER
);
