-- kept-vote-scout tables, in the harvest database (kept-vote-harvest), next to
-- the harvest's targets and allowed_domains which the scout reads.
-- Apply with: cf d1 query <db-id> --sql "$(cat scout/schema.sql)" (idempotent).

-- People kept.vote should cover, from Wikidata, and what the scout did with them.
CREATE TABLE IF NOT EXISTS scout_candidates (
  qid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  country_code TEXT NOT NULL,
  -- head_of_state | head_of_government | minister
  kind TEXT NOT NULL,
  position TEXT,
  article TEXT NOT NULL,
  -- 1 head of government, 2 head of state, 3 minister
  priority INTEGER NOT NULL,
  -- queued | drafting | published | exists | skipped | rejected | failed
  status TEXT NOT NULL,
  slug TEXT,
  -- Why it was skipped/rejected/failed, or the commit and dropped records.
  detail TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  seen_at TEXT,
  -- Wikidata P569 at day precision; the profile's birth_date comes from here.
  birth_date TEXT
);
-- For databases created before birth_date existed:
-- ALTER TABLE scout_candidates ADD COLUMN birth_date TEXT;
CREATE INDEX IF NOT EXISTS scout_candidates_queue ON scout_candidates (status, priority, added_at);

-- Workers AI neurons used per UTC day (capped by DAILY_NEURONS).
CREATE TABLE IF NOT EXISTS scout_usage (
  day TEXT PRIMARY KEY,
  neurons REAL NOT NULL,
  calls INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scout_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
