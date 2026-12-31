-- Flora Villas accounts for SQLite, used when the hosting plan has no MySQL. Keep it the same as schema.sql.
-- Safe to run more than once. All times are UTC.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login TEXT COLLATE NOCASE NOT NULL UNIQUE,
  first_name TEXT COLLATE NOCASE NOT NULL,
  last_name TEXT COLLATE NOCASE NOT NULL,
  email TEXT COLLATE NOCASE NULL UNIQUE,
  phone TEXT NULL,
  role TEXT NOT NULL DEFAULT 'resident',
  unit TEXT NULL,
  relation TEXT NULL,
  password_hash TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1,
  temp_expires TEXT NULL,
  details_confirmed_at TEXT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login TEXT COLLATE NOCASE NOT NULL,
  ip TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL,
  done_at TEXT NULL,
  done_by INTEGER NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER NULL,
  action TEXT NOT NULL,
  target_id INTEGER NULL,
  detail TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL
);

-- Remembers which version of this file has been applied. The app runs it again when it changes,
-- so every statement here must be safe to repeat.
CREATE TABLE IF NOT EXISTS meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

-- When a person came to a unit, so that they do not see the previous household's meter use.
CREATE TABLE IF NOT EXISTS stays (
  user_id INTEGER PRIMARY KEY,
  unit TEXT NOT NULL,
  since TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- A bill belongs to a person, not a unit: a new household never sees the old one's bills.
CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  unit TEXT NULL,
  title TEXT COLLATE NOCASE NOT NULL,
  period TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  due_on TEXT NOT NULL,
  file TEXT NULL,
  paid_at TEXT NULL,
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, period, title),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS meters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unit TEXT NOT NULL,
  kind TEXT NOT NULL,
  number TEXT COLLATE NOCASE NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (unit, kind, number)
);

CREATE TABLE IF NOT EXISTS readings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meter_id INTEGER NOT NULL,
  read_on TEXT NOT NULL,
  value TEXT NOT NULL,
  created_by INTEGER NOT NULL,
  UNIQUE (meter_id, read_on),
  FOREIGN KEY (meter_id) REFERENCES meters(id)
);

-- The body corporate's movement control form.
CREATE TABLE IF NOT EXISTS moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  unit TEXT NOT NULL,
  kind TEXT NOT NULL,
  move_on TEXT NOT NULL,
  start_at TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT COLLATE NOCASE NULL,
  vehicle TEXT NULL,
  relation TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  owner_phone TEXT NOT NULL,
  agency TEXT NULL,
  agent_name TEXT NULL,
  agent_phone TEXT NULL,
  key_note TEXT NULL,
  intercom INTEGER NOT NULL,
  signed_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  owner_agreed INTEGER NOT NULL DEFAULT 0,
  office_note TEXT NULL,
  decided_by INTEGER NULL,
  decided_at TEXT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- A photo that proves a meter reading. "suggested" is what the phone read; the reading itself is what the person confirmed.
CREATE TABLE IF NOT EXISTS reading_photos (
  reading_id INTEGER PRIMARY KEY,
  unit TEXT NOT NULL,
  owner_id INTEGER NULL,
  file TEXT NOT NULL,
  taken_at TEXT NOT NULL,
  suggested TEXT NULL,
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (reading_id) REFERENCES readings(id) ON DELETE CASCADE,
  FOREIGN KEY (owner_id) REFERENCES users(id)
);

-- Apartments for sale and to rent. A listing belongs to the owner or agency who added it.
CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  deal TEXT NOT NULL,
  unit TEXT NOT NULL,
  price INTEGER NOT NULL,
  deposit INTEGER NULL,
  levies INTEGER NULL,
  available_on TEXT NULL,
  floor TEXT NULL,
  size INTEGER NULL,
  parking TEXT NULL,
  about TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_phone TEXT NOT NULL,
  url TEXT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  office_note TEXT NULL,
  expires_on TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS listing_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL,
  file TEXT NOT NULL,
  FOREIGN KEY (listing_id) REFERENCES listings(id) ON DELETE CASCADE
);

-- How many changes each person or connection sent in a minute.
CREATE TABLE IF NOT EXISTS rate (
  who TEXT NOT NULL,
  minute INTEGER NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (who, minute)
);

-- Notices to people. "page" is where a tap on the notice goes.
CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  page TEXT NOT NULL,
  created_at TEXT NOT NULL,
  seen_at TEXT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Phones that want a tap when there is a new notice. "mark" is a fingerprint of the address.
CREATE TABLE IF NOT EXISTS push_phones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  mark TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- What the office sent to many people at once.
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL,
  sent INTEGER NOT NULL,
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

-- When each session was last used.
CREATE TABLE IF NOT EXISTS session_use (
  token_hash TEXT PRIMARY KEY,
  seen_at TEXT NOT NULL
);

-- The second step at sign-in: the key shared with the person's authenticator app. It is on once on_at is set.
CREATE TABLE IF NOT EXISTS two_step (
  user_id INTEGER PRIMARY KEY,
  secret TEXT NOT NULL,
  used_step INTEGER NOT NULL,
  on_at TEXT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS two_step_codes (
  user_id INTEGER NOT NULL,
  code_hash TEXT NOT NULL,
  PRIMARY KEY (user_id, code_hash),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- People who gave the right password and still have to give a code.
CREATE TABLE IF NOT EXISTS two_step_waiting (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  mark TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Questions about units from the public pages. Deleted after 180 days.
CREATE TABLE IF NOT EXISTS enquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  about TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  message TEXT NULL,
  ip TEXT NOT NULL,
  created_at TEXT NOT NULL,
  done_at TEXT NULL
);

CREATE INDEX IF NOT EXISTS users_unit ON users (unit);
CREATE INDEX IF NOT EXISTS login_attempts_login_at ON login_attempts (login, at);
CREATE INDEX IF NOT EXISTS login_attempts_ip_at ON login_attempts (ip, at);
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log (at);
CREATE INDEX IF NOT EXISTS bills_period ON bills (period);
CREATE INDEX IF NOT EXISTS moves_move_on ON moves (move_on);
CREATE INDEX IF NOT EXISTS notices_user ON notices (user_id);
