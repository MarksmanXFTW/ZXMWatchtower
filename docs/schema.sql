-- Watchtower by marksmanx
-- The database (SQLite), for reference. Watchtower creates and updates it by itself, from packages/daemon/migrations: there is nothing to import.
-- Times are Unix milliseconds, UTC.
PRAGMA foreign_keys = ON;
-- Set both on every connection. Without this one, INSERT OR REPLACE skips the audit_no_delete trigger.
PRAGMA recursive_triggers = ON;

-- Staff and access ---------------------------------------------------------
CREATE TABLE admins (
  id              INTEGER PRIMARY KEY,
  username        TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash   TEXT NOT NULL,                    -- Argon2id
  license         TEXT UNIQUE,                      -- links the in-game player
  discord_id      TEXT UNIQUE,
  is_master       INTEGER NOT NULL DEFAULT 0 CHECK (is_master IN (0,1)),
  must_change_pw  INTEGER NOT NULL DEFAULT 0 CHECK (must_change_pw IN (0,1)),
  disabled_at     INTEGER,
  created_at      INTEGER NOT NULL
);
CREATE UNIQUE INDEX one_master ON admins(is_master) WHERE is_master = 1;

CREATE TABLE admin_permissions (
  admin_id    INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  permission  TEXT NOT NULL,                        -- e.g. players.ban
  PRIMARY KEY (admin_id, permission)
) WITHOUT ROWID;

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,                     -- SHA-256, never the token
  admin_id    INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  csrf_hash   TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
) WITHOUT ROWID;

-- Players ------------------------------------------------------------------
CREATE TABLE players (
  id                INTEGER PRIMARY KEY,
  name              TEXT NOT NULL,
  first_seen_at     INTEGER NOT NULL,
  last_seen_at      INTEGER NOT NULL,
  playtime_seconds  INTEGER NOT NULL DEFAULT 0,
  merged_into_id    INTEGER REFERENCES players(id)
);
CREATE INDEX players_name ON players(name COLLATE NOCASE);
CREATE INDEX players_last_seen ON players(last_seen_at DESC);

CREATE TABLE player_identifiers (
  id             INTEGER PRIMARY KEY,
  player_id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  type           TEXT NOT NULL,                     -- license, license2, token, discord, net
  value          TEXT NOT NULL,
  bannable       INTEGER NOT NULL DEFAULT 1 CHECK (bannable IN (0,1)),  -- 0 for net
  first_seen_at  INTEGER NOT NULL,
  last_seen_at   INTEGER NOT NULL,
  UNIQUE (player_id, type, value)
);
CREATE INDEX identifiers_value ON player_identifiers(type, value);
-- A stable identifier belongs to one player. net: values are shared and rotate.
CREATE UNIQUE INDEX identifiers_owner ON player_identifiers(type, value) WHERE bannable = 1;

CREATE TABLE player_sessions (
  id           INTEGER PRIMARY KEY,
  player_id    INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  server_id    INTEGER NOT NULL,                    -- the number shown in game
  joined_at    INTEGER NOT NULL,
  left_at      INTEGER,
  drop_reason  TEXT
);
CREATE INDEX player_sessions_player ON player_sessions(player_id, joined_at DESC);

CREATE TABLE player_notes (
  id          INTEGER PRIMARY KEY,
  player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  author_id   INTEGER NOT NULL REFERENCES admins(id),
  body        TEXT NOT NULL,
  pinned      INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0,1)),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE INDEX notes_player ON player_notes(player_id, pinned DESC, created_at DESC);

-- Moderation ---------------------------------------------------------------
CREATE TABLE ban_templates (
  id                INTEGER PRIMARY KEY,
  label             TEXT NOT NULL,
  reason            TEXT NOT NULL,
  duration_seconds  INTEGER,                        -- NULL: permanent
  position          INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE bans (
  id              INTEGER PRIMARY KEY,
  public_id       TEXT NOT NULL UNIQUE,             -- WT-BAN-8492
  player_id       INTEGER REFERENCES players(id),   -- NULL: identifier-only ban
  reason          TEXT NOT NULL,
  internal_note   TEXT,                             -- staff only
  created_by      INTEGER REFERENCES admins(id),    -- NULL: system
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER,                          -- NULL: permanent
  revoked_at      INTEGER,
  revoked_by      INTEGER REFERENCES admins(id),
  revoke_reason   TEXT,
  engine_ban_id   INTEGER,                          -- number from BanPlayer, if mirrored
  CHECK (expires_at IS NULL OR expires_at > created_at),
  CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
);
CREATE INDEX bans_player ON bans(player_id, created_at DESC);
CREATE INDEX bans_open ON bans(expires_at) WHERE revoked_at IS NULL;

CREATE TABLE ban_identifiers (                      -- snapshot at ban time
  ban_id  INTEGER NOT NULL REFERENCES bans(id) ON DELETE CASCADE,
  type    TEXT NOT NULL CHECK (type <> 'net'),
  value   TEXT NOT NULL,
  PRIMARY KEY (ban_id, type, value)
) WITHOUT ROWID;
CREATE INDEX ban_identifiers_value ON ban_identifiers(type, value);

CREATE TABLE ban_evidence (
  id          INTEGER PRIMARY KEY,
  ban_id      INTEGER NOT NULL REFERENCES bans(id) ON DELETE CASCADE,
  url         TEXT,
  note        TEXT,
  added_by    INTEGER REFERENCES admins(id),
  created_at  INTEGER NOT NULL,
  CHECK (url IS NOT NULL OR note IS NOT NULL)
);

CREATE TABLE warns (
  id               INTEGER PRIMARY KEY,
  public_id        TEXT NOT NULL UNIQUE,            -- WT-WARN-1207
  player_id        INTEGER NOT NULL REFERENCES players(id),
  reason           TEXT NOT NULL,
  created_by       INTEGER REFERENCES admins(id),
  created_at       INTEGER NOT NULL,
  delivered_at     INTEGER,                         -- NULL: shown at next join
  acknowledged_at  INTEGER,
  revoked_at       INTEGER,
  revoked_by       INTEGER REFERENCES admins(id)
);
CREATE INDEX warns_player ON warns(player_id, created_at DESC);
CREATE INDEX warns_pending ON warns(player_id) WHERE acknowledged_at IS NULL AND revoked_at IS NULL;

CREATE TABLE whitelist (
  id          INTEGER PRIMARY KEY,
  type        TEXT NOT NULL CHECK (type <> 'net'),
  value       TEXT NOT NULL,
  player_id   INTEGER REFERENCES players(id),
  added_by    INTEGER REFERENCES admins(id),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER,
  UNIQUE (type, value)
);

CREATE TABLE whitelist_requests (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,               -- shown to the refused player
  license       TEXT NOT NULL,
  name          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
  requested_at  INTEGER NOT NULL,
  decided_at    INTEGER,
  decided_by    INTEGER REFERENCES admins(id)
);
CREATE UNIQUE INDEX one_pending_request ON whitelist_requests(license) WHERE status = 'pending';

CREATE TABLE discord_links (
  discord_id  TEXT PRIMARY KEY,
  license     TEXT NOT NULL UNIQUE,
  linked_at   INTEGER NOT NULL
) WITHOUT ROWID;

-- Logs ---------------------------------------------------------------------
CREATE TABLE journal_logs (
  id          INTEGER PRIMARY KEY,
  at          INTEGER NOT NULL,
  category    TEXT NOT NULL CHECK (category IN
              ('connection','chat','death','explosion','anticheat','resource','server','moderation')),
  event       TEXT NOT NULL,                        -- e.g. death.shot
  severity    TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warn','danger')),
  player_id   INTEGER REFERENCES players(id) ON DELETE SET NULL,
  target_id   INTEGER REFERENCES players(id) ON DELETE SET NULL,
  message     TEXT NOT NULL,
  data        TEXT CHECK (data IS NULL OR json_valid(data))
);
CREATE INDEX journal_at ON journal_logs(at DESC);
CREATE INDEX journal_category ON journal_logs(category, at DESC);
CREATE INDEX journal_player ON journal_logs(player_id, at DESC);
CREATE INDEX journal_target ON journal_logs(target_id, at DESC);
CREATE VIRTUAL TABLE journal_fts USING fts5(message, content='journal_logs', content_rowid='id');
CREATE TRIGGER journal_fts_insert AFTER INSERT ON journal_logs BEGIN
  INSERT INTO journal_fts(rowid, message) VALUES (new.id, new.message);
END;
CREATE TRIGGER journal_fts_delete AFTER DELETE ON journal_logs BEGIN
  INSERT INTO journal_fts(journal_fts, rowid, message) VALUES ('delete', old.id, old.message);
END;

-- Append-only, and each row carries the hash of the one before it.
-- Names are copied in, so a deleted admin or player stays readable.
CREATE TABLE audit_logs (
  id           INTEGER PRIMARY KEY,
  at           INTEGER NOT NULL,
  admin_id     INTEGER,
  admin_name   TEXT NOT NULL,
  origin       TEXT NOT NULL CHECK (origin IN ('web','game','discord','system')),
  action       TEXT NOT NULL,                       -- e.g. player.ban
  target_type  TEXT,
  target_id    TEXT,
  target_name  TEXT,
  before_json  TEXT CHECK (before_json IS NULL OR json_valid(before_json)),
  after_json   TEXT CHECK (after_json IS NULL OR json_valid(after_json)),
  outcome      TEXT NOT NULL CHECK (outcome IN ('ok','denied','failed')),
  prev_hash    TEXT NOT NULL,
  hash         TEXT NOT NULL UNIQUE
);
CREATE INDEX audit_at ON audit_logs(at DESC);
CREATE INDEX audit_admin ON audit_logs(admin_id, at DESC);
CREATE INDEX audit_target ON audit_logs(target_type, target_id, at DESC);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_logs BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only');
END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_logs BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only');
END;

-- Discord ------------------------------------------------------------------
CREATE TABLE webhooks (
  category       TEXT PRIMARY KEY CHECK (category IN
                 ('bans','warns_kicks','admin_actions','joins_leaves','deaths','chat','security','server_status')),
  url_encrypted  TEXT NOT NULL,
  enabled        INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  updated_at     INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE webhook_deliveries (                   -- retry queue, survives a restart
  id               INTEGER PRIMARY KEY,
  category         TEXT NOT NULL REFERENCES webhooks(category) ON DELETE CASCADE,
  payload          TEXT NOT NULL CHECK (json_valid(payload)),
  status           TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  next_attempt_at  INTEGER NOT NULL,
  last_error       TEXT
);
CREATE INDEX deliveries_due ON webhook_deliveries(next_attempt_at) WHERE status = 'queued';

-- Operations ---------------------------------------------------------------
CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL CHECK (json_valid(value)),
  updated_at  INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE schedules (
  id             INTEGER PRIMARY KEY,
  time_of_day    TEXT NOT NULL CHECK (time_of_day GLOB '[0-2][0-9]:[0-5][0-9]' AND time_of_day < '24:00'),
  days           TEXT NOT NULL DEFAULT 'mon,tue,wed,thu,fri,sat,sun',
  warn_minutes   TEXT NOT NULL DEFAULT '[30,15,5,1]' CHECK (json_valid(warn_minutes)),
  pre_commands   TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(pre_commands)),
  enabled        INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  skip_next      INTEGER NOT NULL DEFAULT 0 CHECK (skip_next IN (0,1))
);

CREATE TABLE backups (
  id          INTEGER PRIMARY KEY,
  file_name   TEXT NOT NULL UNIQUE,
  kind        TEXT NOT NULL CHECK (kind IN ('manual','scheduled','pre_save','pre_restore')),
  contents    TEXT NOT NULL CHECK (json_valid(contents)),
  size_bytes  INTEGER NOT NULL,
  sha256      TEXT NOT NULL,
  created_by  INTEGER REFERENCES admins(id),
  created_at  INTEGER NOT NULL
);

CREATE TABLE telemetry (                            -- one row a minute
  at               INTEGER PRIMARY KEY,
  cpu_percent      REAL,
  memory_mb        REAL,
  script_delay_ms  REAL,
  players          INTEGER NOT NULL,
  host_cpu_percent    REAL,                         -- the whole PC, also while the server is stopped
  host_memory_percent REAL,
  worst_delay_ms      REAL                          -- the longest stall in that minute's sample
);

CREATE TABLE teleport_favorites (
  id        INTEGER PRIMARY KEY,
  admin_id  INTEGER REFERENCES admins(id) ON DELETE CASCADE,  -- NULL: shared
  label     TEXT NOT NULL,
  x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL, heading REAL NOT NULL DEFAULT 0
);

-- Player logs ---------------------------------------------------------------
-- What the scripts of the server write with exports.watchtower:Log. Apart from the journal, because the categories are free.
CREATE TABLE player_logs (
  id           INTEGER PRIMARY KEY,
  at           INTEGER NOT NULL,
  license      TEXT,                                -- without "license:"
  citizen_id   TEXT,                                -- the character, from metadata.citizenId
  player_name  TEXT,
  resource     TEXT NOT NULL,                       -- the one that wrote the log
  category     TEXT NOT NULL,                       -- e.g. money.add
  message      TEXT NOT NULL,
  metadata     TEXT CHECK (metadata IS NULL OR json_valid(metadata)),
  script       TEXT NOT NULL DEFAULT '',            -- the one that asked: metadata.resource, or resource
  x REAL, y REAL, z REAL                            -- where the player was
);
CREATE INDEX player_logs_at ON player_logs(at DESC);
CREATE INDEX player_logs_license ON player_logs(license, at DESC);
CREATE INDEX player_logs_citizen ON player_logs(citizen_id, at DESC);
CREATE INDEX player_logs_category ON player_logs(category, at DESC);
CREATE INDEX player_logs_script ON player_logs(script, at DESC);
CREATE INDEX player_logs_place ON player_logs(x, y) WHERE x IS NOT NULL;
CREATE VIRTUAL TABLE player_logs_fts USING fts5(message, player_name, citizen_id, license, category, script, resource, metadata, content='player_logs', content_rowid='id');
CREATE TRIGGER player_logs_fts_insert AFTER INSERT ON player_logs BEGIN
  INSERT INTO player_logs_fts(rowid, message, player_name, citizen_id, license, category, script, resource, metadata)
  VALUES (new.id, new.message, new.player_name, new.citizen_id, new.license, new.category, new.script, new.resource, new.metadata);
END;
CREATE TRIGGER player_logs_fts_delete AFTER DELETE ON player_logs BEGIN
  INSERT INTO player_logs_fts(player_logs_fts, rowid, message, player_name, citizen_id, license, category, script, resource, metadata)
  VALUES ('delete', old.id, old.message, old.player_name, old.citizen_id, old.license, old.category, old.script, old.resource, old.metadata);
END;
