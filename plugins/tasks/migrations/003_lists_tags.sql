-- 1.0.8: the tasks' own lists and the owner's tags are records, so they get
-- tables (they were one JSON text each in core_kv; SKELETON-API.md §4.0).
--
-- A checklist row without items is a list that exists and is empty. No foreign
-- key to the task: the page saves the lists and the tasks separately, and the
-- task list is rewritten whole on every save.
CREATE TABLE {{t:checklist}} (
  task_id    TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE {{t:checklist_item}} (
  task_id    TEXT NOT NULL REFERENCES {{t:checklist}} (task_id) ON DELETE CASCADE,
  item_id    TEXT NOT NULL,
  label      TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  done       INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (task_id, item_id)
);
-- The owner's tags. No rows = the owner deleted them all; a new Kacey starts
-- with these five (public/js/core/tasktags.js DEFAULT_TAGS).
CREATE TABLE {{t:tag}} (
  tag_id     TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  hint       TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);
INSERT INTO {{t:tag}} (tag_id, name, sort_order) VALUES
  ('prace', 'Práce', 0), ('skola', 'Škola', 1), ('byt', 'Byt', 2),
  ('volno', 'Až bude volný čas', 3), ('rodina', 'Rodina', 4);
