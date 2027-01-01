CREATE TABLE IF NOT EXISTS ws_relay_arrivals (
  event_id TEXT PRIMARY KEY NOT NULL,
  received_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1
);
