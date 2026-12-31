-- What the resources of the server say about a player, through the Watchtower logger: money, jobs, deaths, admin commands...
-- The categories are free, and the license is kept as it came: the log stays readable if the player is unknown here.
CREATE TABLE player_logs (
  id           INTEGER PRIMARY KEY,
  at           INTEGER NOT NULL,
  license      TEXT,                                 -- without "license:"
  citizen_id   TEXT,                                 -- the character
  player_name  TEXT,
  resource     TEXT NOT NULL,                        -- the one that wrote the log; metadata.resource is the one that asked
  category     TEXT NOT NULL,                        -- e.g. money.add
  message      TEXT NOT NULL,
  metadata     TEXT CHECK (metadata IS NULL OR json_valid(metadata))
);
CREATE INDEX player_logs_at ON player_logs(at DESC);
CREATE INDEX player_logs_license ON player_logs(license, at DESC);
CREATE INDEX player_logs_citizen ON player_logs(citizen_id, at DESC);
CREATE INDEX player_logs_category ON player_logs(category, at DESC);
CREATE VIRTUAL TABLE player_logs_fts USING fts5(message, content='player_logs', content_rowid='id');
CREATE TRIGGER player_logs_fts_insert AFTER INSERT ON player_logs BEGIN
  INSERT INTO player_logs_fts(rowid, message) VALUES (new.id, new.message);
END;
CREATE TRIGGER player_logs_fts_delete AFTER DELETE ON player_logs BEGIN
  INSERT INTO player_logs_fts(player_logs_fts, rowid, message) VALUES ('delete', old.id, old.message);
END;
