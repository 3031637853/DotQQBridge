CREATE TABLE IF NOT EXISTS qq_owner (singleton INTEGER PRIMARY KEY CHECK(singleton=1), principal TEXT NOT NULL, enrolled INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS qq_trial_queue (
  message_hash TEXT PRIMARY KEY NOT NULL,
  event_id TEXT UNIQUE NOT NULL,
  message_box TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  source_ip TEXT,
  source_asn INTEGER,
  wake_state TEXT NOT NULL CHECK(wake_state IN ('pending','reserved','callback_accepted','uncertain','blocked')),
  reply_state TEXT NOT NULL CHECK(reply_state IN ('pending','reserved','accepted','rejected','uncertain')),
  wake_at INTEGER,
  reply_at INTEGER,
  reply_http INTEGER
);
