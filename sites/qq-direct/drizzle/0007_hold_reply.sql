CREATE TABLE IF NOT EXISTS hold_direct_reply (
 event_id TEXT PRIMARY KEY NOT NULL REFERENCES hold_queue(event_id),
 reply_box TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('reserved','accepted','rejected','uncertain')),
 reserved_at INTEGER NOT NULL, completed_at INTEGER, http_status INTEGER
);
