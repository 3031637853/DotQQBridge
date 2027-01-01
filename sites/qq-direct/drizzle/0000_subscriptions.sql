CREATE TABLE probe_subscriptions (
  id TEXT PRIMARY KEY, principal TEXT NOT NULL,
  generation TEXT NOT NULL, state TEXT NOT NULL, reason TEXT,
  code INTEGER, touched INTEGER NOT NULL, expires INTEGER NOT NULL,
  verified_at INTEGER, secret_box TEXT
);
