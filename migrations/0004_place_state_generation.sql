PRAGMA foreign_keys = ON;

CREATE TABLE office_place_state_generation (
  singleton_id INTEGER PRIMARY KEY NOT NULL CHECK (singleton_id = 1),
  generation INTEGER NOT NULL CHECK (
    typeof(generation) = 'integer' AND generation >= 0
  )
) WITHOUT ROWID;

INSERT INTO office_place_state_generation (singleton_id, generation)
VALUES (1, 0);

CREATE TRIGGER registry_place_state_generation_after_insert
AFTER INSERT ON registry_place_state
BEGIN
  UPDATE office_place_state_generation
  SET generation = generation + 1
  WHERE singleton_id = 1;
END;

CREATE TRIGGER registry_place_state_generation_after_update
AFTER UPDATE ON registry_place_state
BEGIN
  UPDATE office_place_state_generation
  SET generation = generation + 1
  WHERE singleton_id = 1;
END;

CREATE TRIGGER registry_place_state_generation_after_delete
AFTER DELETE ON registry_place_state
BEGIN
  UPDATE office_place_state_generation
  SET generation = generation + 1
  WHERE singleton_id = 1;
END;
