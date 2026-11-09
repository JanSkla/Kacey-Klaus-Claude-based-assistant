CREATE TABLE {{t:item}} (
  id    INTEGER PRIMARY KEY,
  label TEXT NOT NULL
);
CREATE INDEX {{t:item_label}} ON {{t:item}} (label);
