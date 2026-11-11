-- Whiteboards (server/boards.js): one row per named board, the whole document
-- as JSON in the shape shared/board.js defines and cleans. Files dropped on a
-- board sit in the plugin's files folder (README: "Where the files are"). A
-- deleted board keeps its row for a week, so it can be put back (Vrátit).
-- Same columns as Kacey 1's kacey_whiteboard, so 002_legacy.js copies rows 1:1.
CREATE TABLE IF NOT EXISTS {{t:board}} (
  board_id     TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  doc          TEXT NOT NULL DEFAULT '{}',
  rev          INTEGER NOT NULL DEFAULT 1,
  deleted_at   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS {{t:board_updated_idx}} ON {{t:board}} (updated_at);
