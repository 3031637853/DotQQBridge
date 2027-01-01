CREATE TABLE IF NOT EXISTS hold_lease (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), run_id TEXT NOT NULL,
 started_at INTEGER NOT NULL, lease_until INTEGER NOT NULL,
 last_tick INTEGER NOT NULL, ticks INTEGER NOT NULL DEFAULT 0,
 gateway_state TEXT NOT NULL, last_ack_at INTEGER, last_handshake TEXT, last_gap_category TEXT
);
CREATE TABLE IF NOT EXISTS hold_session (singleton INTEGER PRIMARY KEY CHECK(singleton=1), session_box TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS hold_queue (
 message_hash TEXT PRIMARY KEY NOT NULL, event_id TEXT UNIQUE NOT NULL,
 message_box TEXT NOT NULL, received_at INTEGER NOT NULL,
 wake_state TEXT NOT NULL CHECK(wake_state IN ('pending','reserved','callback_accepted','uncertain','blocked')),
 import_state TEXT NOT NULL CHECK(import_state IN ('pending','imported')), imported_at INTEGER
);
