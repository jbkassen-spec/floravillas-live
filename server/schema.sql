-- Flora Villas accounts. Safe to run more than once. All times are UTC.
CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  login VARCHAR(60) NOT NULL UNIQUE,
  first_name VARCHAR(80) NOT NULL,
  last_name VARCHAR(80) NOT NULL,
  email VARCHAR(190) NULL UNIQUE,
  phone VARCHAR(30) NULL,
  role ENUM('resident','shareholder','admin') NOT NULL DEFAULT 'resident',
  unit VARCHAR(5) NULL,
  relation ENUM('owner','tenant') NULL,
  password_hash VARCHAR(255) NOT NULL,
  must_change TINYINT(1) NOT NULL DEFAULT 1,
  temp_expires DATETIME NULL,
  details_confirmed_at DATETIME NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  INDEX (unit)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A meter reader can only read meters, and an agent can only add listings.
ALTER TABLE users MODIFY role ENUM('resident','shareholder','admin','reader','agent') NOT NULL DEFAULT 'resident';

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  expires_at DATETIME NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS login_attempts (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  login VARCHAR(190) NOT NULL,
  ip VARCHAR(45) NOT NULL,
  at DATETIME NOT NULL,
  INDEX (login, at),
  INDEX (ip, at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS corrections (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  note VARCHAR(1000) NOT NULL,
  created_at DATETIME NOT NULL,
  done_at DATETIME NULL,
  done_by INT UNSIGNED NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS audit_log (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_id INT UNSIGNED NULL,
  action VARCHAR(40) NOT NULL,
  target_id INT UNSIGNED NULL,
  detail VARCHAR(255) NOT NULL DEFAULT '',
  at DATETIME NOT NULL,
  INDEX (at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Remembers which version of this file has been applied. The app runs it again when it changes,
-- so every statement here must be safe to repeat.
CREATE TABLE IF NOT EXISTS meta (
  k VARCHAR(20) PRIMARY KEY,
  v VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- When a person came to a unit, so that they do not see the previous household's meter use.
CREATE TABLE IF NOT EXISTS stays (
  user_id INT UNSIGNED PRIMARY KEY,
  unit VARCHAR(5) NOT NULL,
  since DATETIME NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A bill belongs to a person, not a unit: a new household never sees the old one's bills.
CREATE TABLE IF NOT EXISTS bills (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  unit VARCHAR(5) NULL,
  title VARCHAR(60) NOT NULL,
  period CHAR(7) NOT NULL,
  amount_cents INT UNSIGNED NOT NULL,
  due_on DATE NOT NULL,
  file VARCHAR(40) NULL,
  paid_at DATETIME NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL,
  UNIQUE KEY one_per_month (user_id, period, title),
  INDEX (period),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS meters (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  unit VARCHAR(5) NOT NULL,
  kind ENUM('electricity','water') NOT NULL,
  number VARCHAR(30) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY one_number (unit, kind, number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS readings (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  meter_id INT UNSIGNED NOT NULL,
  read_on DATE NOT NULL,
  value DECIMAL(12,2) NOT NULL,
  created_by INT UNSIGNED NOT NULL,
  UNIQUE KEY one_per_day (meter_id, read_on),
  FOREIGN KEY (meter_id) REFERENCES meters(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The body corporate's movement control form.
CREATE TABLE IF NOT EXISTS moves (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  unit VARCHAR(5) NOT NULL,
  kind ENUM('in','out','furniture') NOT NULL,
  move_on DATE NOT NULL,
  start_at CHAR(5) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  email VARCHAR(190) NULL,
  vehicle VARCHAR(20) NULL,
  relation VARCHAR(10) NOT NULL,
  owner_name VARCHAR(160) NOT NULL,
  owner_phone VARCHAR(30) NOT NULL,
  agency VARCHAR(120) NULL,
  agent_name VARCHAR(160) NULL,
  agent_phone VARCHAR(30) NULL,
  key_note VARCHAR(500) NULL,
  intercom TINYINT(1) NOT NULL,
  signed_name VARCHAR(160) NOT NULL,
  status ENUM('waiting','approved','declined','cancelled') NOT NULL DEFAULT 'waiting',
  owner_agreed TINYINT(1) NOT NULL DEFAULT 0,
  office_note VARCHAR(500) NULL,
  decided_by INT UNSIGNED NULL,
  decided_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  INDEX (move_on),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A photo that proves a meter reading. "suggested" is what the phone read; the reading itself is what the person confirmed.
CREATE TABLE IF NOT EXISTS reading_photos (
  reading_id INT UNSIGNED PRIMARY KEY,
  unit VARCHAR(5) NOT NULL,
  owner_id INT UNSIGNED NULL,
  file VARCHAR(40) NOT NULL,
  taken_at DATETIME NOT NULL,
  suggested VARCHAR(20) NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL,
  FOREIGN KEY (reading_id) REFERENCES readings(id) ON DELETE CASCADE,
  FOREIGN KEY (owner_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Apartments for sale and to rent. A listing belongs to the owner or agency who added it.
CREATE TABLE IF NOT EXISTS listings (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  deal ENUM('sale','rent') NOT NULL,
  unit VARCHAR(5) NOT NULL,
  price INT UNSIGNED NOT NULL,
  deposit INT UNSIGNED NULL,
  levies INT UNSIGNED NULL,
  available_on DATE NULL,
  floor VARCHAR(20) NULL,
  size INT UNSIGNED NULL,
  parking VARCHAR(60) NULL,
  about VARCHAR(800) NOT NULL,
  contact_name VARCHAR(80) NOT NULL,
  contact_phone VARCHAR(30) NOT NULL,
  url VARCHAR(300) NULL,
  status ENUM('waiting','live','declined') NOT NULL DEFAULT 'waiting',
  office_note VARCHAR(500) NULL,
  expires_on DATE NOT NULL,
  created_at DATETIME NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS listing_photos (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  listing_id INT UNSIGNED NOT NULL,
  file VARCHAR(40) NOT NULL,
  FOREIGN KEY (listing_id) REFERENCES listings(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- How many changes each person or connection sent in a minute.
CREATE TABLE IF NOT EXISTS rate (
  who VARCHAR(60) NOT NULL,
  minute INT UNSIGNED NOT NULL,
  n INT UNSIGNED NOT NULL,
  PRIMARY KEY (who, minute)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Notices to people. "page" is where a tap on the notice goes.
CREATE TABLE IF NOT EXISTS notices (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  title VARCHAR(80) NOT NULL,
  body VARCHAR(600) NOT NULL,
  page VARCHAR(60) NOT NULL,
  created_at DATETIME NOT NULL,
  seen_at DATETIME NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Phones that want a tap when there is a new notice. "mark" is a fingerprint of the address.
CREATE TABLE IF NOT EXISTS push_phones (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  mark CHAR(64) NOT NULL UNIQUE,
  address VARCHAR(500) NOT NULL,
  created_at DATETIME NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- What the office sent to many people at once.
CREATE TABLE IF NOT EXISTS messages (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(80) NOT NULL,
  body VARCHAR(600) NOT NULL,
  audience VARCHAR(20) NOT NULL,
  sent INT UNSIGNED NOT NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- When each session was last used.
CREATE TABLE IF NOT EXISTS session_use (
  token_hash CHAR(64) PRIMARY KEY,
  seen_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The second step at sign-in: the key shared with the person's authenticator app. It is on once on_at is set.
CREATE TABLE IF NOT EXISTS two_step (
  user_id INT UNSIGNED PRIMARY KEY,
  secret CHAR(32) NOT NULL,
  used_step INT UNSIGNED NOT NULL,
  on_at DATETIME NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS two_step_codes (
  user_id INT UNSIGNED NOT NULL,
  code_hash CHAR(64) NOT NULL,
  PRIMARY KEY (user_id, code_hash),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- People who gave the right password and still have to give a code.
CREATE TABLE IF NOT EXISTS two_step_waiting (
  token_hash CHAR(64) PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  mark CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Questions about units from the public pages. Deleted after 180 days.
CREATE TABLE IF NOT EXISTS enquiries (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  about VARCHAR(60) NOT NULL,
  name VARCHAR(80) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  message VARCHAR(1000) NULL,
  ip VARCHAR(45) NOT NULL,
  created_at DATETIME NOT NULL,
  done_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
