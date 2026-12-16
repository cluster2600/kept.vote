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
  -- queued | drafting | review | published | exists | skipped | rejected | failed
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

-- ---- Translation (scout/src/translate.ts) ---------------------------------
-- The strings translate.py would translate, keyed by its fingerprint
-- (sha256[:16]); replaced by every site build (translate.py --export-source).
CREATE TABLE IF NOT EXISTS translation_source (
  key TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  seen_at TEXT NOT NULL
);

-- Translations made so far, per locale. A locale's memory is committed to
-- translations/<lang>.json once it covers every source string.
CREATE TABLE IF NOT EXISTS translation_memory (
  lang TEXT NOT NULL,
  key TEXT NOT NULL,
  text TEXT NOT NULL,
  added_at TEXT NOT NULL,
  PRIMARY KEY (lang, key)
);

-- Strings a translation kept failing for (lost quotes, wrong length).
CREATE TABLE IF NOT EXISTS translation_failures (
  lang TEXT NOT NULL,
  key TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  PRIMARY KEY (lang, key)
);

-- Per locale: when its memory was last committed, and how many entries.
CREATE TABLE IF NOT EXISTS translation_state (
  lang TEXT PRIMARY KEY,
  seeded_at TEXT,
  committed_at TEXT,
  committed_count INTEGER NOT NULL DEFAULT 0
);
