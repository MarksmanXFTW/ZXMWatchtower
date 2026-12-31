-- The script that asked, as a column: to sort, filter and count by it. It is metadata.resource when the script gives one, such as 'shop'.
ALTER TABLE player_logs ADD COLUMN script TEXT NOT NULL DEFAULT '';
UPDATE player_logs SET script = CASE WHEN json_type(metadata, '$.resource') = 'text' AND trim(json_extract(metadata, '$.resource')) <> '' THEN json_extract(metadata, '$.resource') ELSE resource END;
CREATE INDEX player_logs_script ON player_logs(script, at DESC);

-- Where the player was.
ALTER TABLE player_logs ADD COLUMN x REAL;
ALTER TABLE player_logs ADD COLUMN y REAL;
ALTER TABLE player_logs ADD COLUMN z REAL;
CREATE INDEX player_logs_place ON player_logs(x, y) WHERE x IS NOT NULL;

-- The search also reads the names, the character, the category and the details, not only the message.
DROP TRIGGER player_logs_fts_insert;
DROP TRIGGER player_logs_fts_delete;
DROP TABLE player_logs_fts;
CREATE VIRTUAL TABLE player_logs_fts USING fts5(message, player_name, citizen_id, license, category, script, resource, metadata, content='player_logs', content_rowid='id');
INSERT INTO player_logs_fts(player_logs_fts) VALUES ('rebuild');
CREATE TRIGGER player_logs_fts_insert AFTER INSERT ON player_logs BEGIN
  INSERT INTO player_logs_fts(rowid, message, player_name, citizen_id, license, category, script, resource, metadata)
  VALUES (new.id, new.message, new.player_name, new.citizen_id, new.license, new.category, new.script, new.resource, new.metadata);
END;
CREATE TRIGGER player_logs_fts_delete AFTER DELETE ON player_logs BEGIN
  INSERT INTO player_logs_fts(player_logs_fts, rowid, message, player_name, citizen_id, license, category, script, resource, metadata)
  VALUES ('delete', old.id, old.message, old.player_name, old.citizen_id, old.license, old.category, old.script, old.resource, old.metadata);
END;
