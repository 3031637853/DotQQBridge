-- Formal migration: deliberately paused until the verified owner reconciles
-- the old local/Sites/trial ledgers and explicitly enables one sender.
CREATE TABLE hold_control (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 mode TEXT NOT NULL CHECK(mode IN ('paused','direct')),
 epoch INTEGER NOT NULL CHECK(epoch>0),
 binding_sha256 TEXT,
 updated_at INTEGER NOT NULL
);
INSERT INTO hold_control(singleton,mode,epoch,updated_at)
 VALUES(1,'paused',1,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER));
ALTER TABLE hold_lease ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hold_lease ADD COLUMN mode_epoch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hold_queue ADD COLUMN wake_generation INTEGER;
ALTER TABLE hold_queue ADD COLUMN sent_at INTEGER;
ALTER TABLE hold_direct_reply ADD COLUMN mode_epoch INTEGER;
ALTER TABLE hold_direct_reply ADD COLUMN receipt_box TEXT;
ALTER TABLE hold_direct_reply ADD COLUMN receipt_sha256 TEXT;
CREATE TABLE hold_request_nonces (
 nonce TEXT PRIMARY KEY NOT NULL,
 used_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE INDEX hold_nonce_expiry ON hold_request_nonces(expires_at);
CREATE TABLE hold_legacy_ledger (
 message_hash TEXT PRIMARY KEY NOT NULL,
 legacy_state TEXT NOT NULL CHECK(legacy_state IN ('pending','accepted','reserved','uncertain','rejected')),
 receipt_sha256 TEXT,
 updated_at INTEGER NOT NULL
);
-- A prior fixed trial response must not be re-sent through the formal path.
INSERT OR IGNORE INTO hold_legacy_ledger(message_hash,legacy_state,updated_at)
 SELECT message_hash,reply_state,COALESCE(reply_at,received_at)
 FROM qq_trial_queue WHERE reply_state IN ('accepted','reserved','uncertain','rejected');
CREATE TABLE hold_rate_limits (
 category TEXT NOT NULL,
 minute INTEGER NOT NULL,
 count INTEGER NOT NULL CHECK(count>0),
 PRIMARY KEY(category,minute)
);
CREATE INDEX hold_rate_expiry ON hold_rate_limits(minute);
CREATE INDEX hold_pending_order ON hold_queue(import_state,received_at);
CREATE INDEX hold_history_order ON hold_queue(received_at);
