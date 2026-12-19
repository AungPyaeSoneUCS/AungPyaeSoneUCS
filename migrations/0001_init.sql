-- APS portfolio admin — SQLite schema (Cloudflare D1).
-- Apply with: wrangler d1 execute aps-portfolio --file=migrations/0001_init.sql --remote

CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  salt          TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL,
  message    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  url          TEXT NOT NULL,
  description  TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT 'web',
  submitted_by TEXT NOT NULL DEFAULT 'Anonymous',
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   TEXT NOT NULL,
  reviewed_at  TEXT
);

CREATE TABLE IF NOT EXISTS login_attempts (
  key          TEXT PRIMARY KEY,
  failures     INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status, created_at DESC);

-- Admin account. Password is PBKDF2-HMAC-SHA256 (150,000 iterations, 32 bytes),
-- salt 76170a1fe15c837c243e71e3cd6a3824. No plaintext password is stored here.
INSERT INTO admins (email, password_hash, salt)
VALUES (
  'aungpyaesone.ucsm@gmail.com',
  'ab4fa8a5518e197ac4f9439b82b4860951d375271fd276bdbd60d921b8d9f9cd',
  '76170a1fe15c837c243e71e3cd6a3824'
)
ON CONFLICT(email) DO NOTHING;
