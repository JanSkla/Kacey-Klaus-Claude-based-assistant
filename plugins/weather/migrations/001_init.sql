-- One kept forecast per logical date (Kacey 1 kept it in its kv table as 'weather.<date>').
CREATE TABLE IF NOT EXISTS {{t:day}} (
  date          TEXT PRIMARY KEY,          -- 'YYYY-MM-DD', the logical day
  temp_c        INTEGER,                   -- at 08:00, rounded; null when unknown
  summary_day   TEXT NOT NULL,             -- "odpoledne přeháňky"
  summary_short TEXT NOT NULL,             -- "přeháňky"
  place         TEXT,                      -- "Praha"
  at            TEXT NOT NULL              -- ISO time of the fetch
);
