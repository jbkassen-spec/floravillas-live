-- The test site's database (Cloudflare D1). Same shape as server/schema.sql. Safe to run more than once.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, login TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL COLLATE NOCASE, last_name TEXT NOT NULL COLLATE NOCASE, email TEXT UNIQUE, phone TEXT,
  role TEXT NOT NULL DEFAULT 'resident', unit TEXT, relation TEXT, password_hash TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1, temp_expires INTEGER, details_confirmed_at INTEGER, active INTEGER NOT NULL DEFAULT 1,
  last_login_at INTEGER, unit_since INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS users_unit ON users (unit);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS login_attempts (id INTEGER PRIMARY KEY, login TEXT NOT NULL, ip TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS attempts_login ON login_attempts (login, at);
CREATE INDEX IF NOT EXISTS attempts_ip ON login_attempts (ip, at);
CREATE TABLE IF NOT EXISTS corrections (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), note TEXT NOT NULL, created_at INTEGER NOT NULL, done_at INTEGER, done_by INTEGER);
CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER, action TEXT NOT NULL, target_id INTEGER, detail TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), unit TEXT, title TEXT NOT NULL COLLATE NOCASE, period TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, due_on TEXT NOT NULL, file TEXT, paid_at INTEGER, created_by INTEGER NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE (user_id, period, title)
);
CREATE INDEX IF NOT EXISTS bills_period ON bills (period);
CREATE TABLE IF NOT EXISTS meters (id INTEGER PRIMARY KEY AUTOINCREMENT, unit TEXT NOT NULL, kind TEXT NOT NULL, number TEXT NOT NULL COLLATE NOCASE, active INTEGER NOT NULL DEFAULT 1, UNIQUE (unit, kind, number));
-- "value" is in hundredths, so that it is always exact.
CREATE TABLE IF NOT EXISTS readings (id INTEGER PRIMARY KEY AUTOINCREMENT, meter_id INTEGER NOT NULL REFERENCES meters(id), read_on TEXT NOT NULL, value INTEGER NOT NULL, created_by INTEGER NOT NULL, UNIQUE (meter_id, read_on));
CREATE TABLE IF NOT EXISTS reading_photos (reading_id INTEGER PRIMARY KEY REFERENCES readings(id) ON DELETE CASCADE, unit TEXT NOT NULL, owner_id INTEGER, file TEXT NOT NULL, taken_at INTEGER NOT NULL, suggested TEXT, created_by INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), unit TEXT NOT NULL, kind TEXT NOT NULL, move_on TEXT NOT NULL, start_at TEXT NOT NULL,
  phone TEXT NOT NULL, email TEXT, vehicle TEXT, relation TEXT NOT NULL, owner_name TEXT NOT NULL, owner_phone TEXT NOT NULL, agency TEXT, agent_name TEXT, agent_phone TEXT,
  key_note TEXT, intercom INTEGER NOT NULL, signed_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting', owner_agreed INTEGER NOT NULL DEFAULT 0,
  office_note TEXT, decided_by INTEGER, decided_at INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS moves_day ON moves (move_on);

-- Apartments for sale and to rent. A listing belongs to the owner or agency who added it.
CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), deal TEXT NOT NULL, unit TEXT NOT NULL, price INTEGER NOT NULL, deposit INTEGER, levies INTEGER,
  available_on TEXT, floor TEXT, size INTEGER, parking TEXT, about TEXT NOT NULL, contact_name TEXT NOT NULL, contact_phone TEXT NOT NULL, url TEXT,
  status TEXT NOT NULL DEFAULT 'waiting', office_note TEXT, expires_on TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (user_id, unit, deal)
);
CREATE TABLE IF NOT EXISTS listing_photos (id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE, file TEXT NOT NULL);
-- How many changes each person or connection sent in a minute.
CREATE TABLE IF NOT EXISTS rate (who TEXT NOT NULL, minute INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (who, minute));
-- Notices to people, the phones that want a tap when there is one, the key for those taps, and what the office sent to many people.
CREATE TABLE IF NOT EXISTS notices (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, body TEXT NOT NULL, page TEXT NOT NULL, created_at INTEGER NOT NULL, seen_at INTEGER);
CREATE INDEX IF NOT EXISTS notices_user ON notices (user_id);
CREATE TABLE IF NOT EXISTS push_phones (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, mark TEXT NOT NULL UNIQUE, address TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS push_key (id INTEGER PRIMARY KEY CHECK (id = 1), jwk TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL, audience TEXT NOT NULL, sent INTEGER NOT NULL, created_by INTEGER NOT NULL, created_at INTEGER NOT NULL);
-- When each session was last used, and the second step at sign-in.
CREATE TABLE IF NOT EXISTS session_use (token_hash TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS two_step (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, secret TEXT NOT NULL, used_step INTEGER NOT NULL, on_at INTEGER);
CREATE TABLE IF NOT EXISTS two_step_codes (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, code_hash TEXT NOT NULL, PRIMARY KEY (user_id, code_hash));
CREATE TABLE IF NOT EXISTS two_step_waiting (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, mark TEXT NOT NULL, expires_at INTEGER NOT NULL);
-- Questions about units from the public pages. Deleted after 180 days.
CREATE TABLE IF NOT EXISTS enquiries (id INTEGER PRIMARY KEY AUTOINCREMENT, about TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, message TEXT, ip TEXT NOT NULL, created_at INTEGER NOT NULL, done_at INTEGER);
