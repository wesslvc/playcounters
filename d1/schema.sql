-- ============================================================
--  playcounters — Cloudflare D1 (SQLite) schema
--  Migrated from Supabase Postgres (schema.sql + phones.sql)
-- ============================================================

-- ---------- users ----------
CREATE TABLE IF NOT EXISTS users (
  id                  TEXT PRIMARY KEY,
  spotify_id          TEXT UNIQUE NOT NULL,
  display_name        TEXT,
  avatar_url          TEXT,
  refresh_token       TEXT NOT NULL DEFAULT '',
  last_synced_at      TEXT,
  last_played_at      TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  lastfm_user         TEXT UNIQUE,
  listenbrainz_user   TEXT UNIQUE,
  listenbrainz_cursor TEXT,
  apple_token         TEXT,
  apple_state         TEXT,
  apple_error         TEXT,
  apple_replay        TEXT,
  google_id           TEXT,
  google_email        TEXT,
  scrobble_token      TEXT,
  ytm_cookie          TEXT,
  ytm_state           TEXT,
  ytm_error           TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS users_google_id_idx ON users (google_id) WHERE google_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_scrobble_token ON users (scrobble_token);

-- ---------- plays ----------
CREATE TABLE IF NOT EXISTS plays (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  played_at  TEXT NOT NULL,
  track      TEXT NOT NULL,
  artist     TEXT NOT NULL,
  album      TEXT,
  ms_played  INTEGER NOT NULL DEFAULT 0,
  source     TEXT NOT NULL DEFAULT 'live',
  artist_key TEXT NOT NULL DEFAULT '',
  track_key  TEXT,
  est_plays  REAL NOT NULL DEFAULT 1,
  est_ms     REAL NOT NULL DEFAULT 0,
  track_ms   INTEGER,
  PRIMARY KEY (user_id, played_at)
);

CREATE INDEX IF NOT EXISTS plays_user_time     ON plays (user_id, played_at DESC);
CREATE INDEX IF NOT EXISTS plays_user_artist   ON plays (user_id, artist);
CREATE INDEX IF NOT EXISTS plays_norm_keys     ON plays (user_id, artist_key, track_key);
CREATE INDEX IF NOT EXISTS plays_user_time_src ON plays (user_id, played_at, source);
CREATE INDEX IF NOT EXISTS plays_artist_track  ON plays (artist_key, track_key);

-- ---------- cover art ----------
CREATE TABLE IF NOT EXISTS covers (
  kind       TEXT NOT NULL,
  artist     TEXT NOT NULL,
  name       TEXT NOT NULL DEFAULT '',
  image_url  TEXT,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (kind, artist, name)
);
CREATE INDEX IF NOT EXISTS covers_artist_idx ON covers (artist);

-- ---------- genres ----------
CREATE TABLE IF NOT EXISTS artist_genres (
  artist     TEXT PRIMARY KEY,
  genre      TEXT,
  family     TEXT NOT NULL DEFAULT 'other',
  shade      INTEGER,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS artist_genres_family_idx ON artist_genres (family);

-- ---------- YouTube calibration ----------
CREATE TABLE IF NOT EXISTS yt_estimate (
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  window_start  TEXT NOT NULL,
  window_end    TEXT NOT NULL,
  total_minutes INTEGER NOT NULL,
  avg_track_min REAL NOT NULL DEFAULT 2.85,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, window_start)
);

CREATE TABLE IF NOT EXISTS yt_anchor (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  window_start TEXT NOT NULL,
  window_end   TEXT NOT NULL,
  artist_key   TEXT NOT NULL,
  track_key    TEXT NOT NULL,
  plays        REAL,
  minutes      INTEGER,
  track_min    REAL,
  PRIMARY KEY (user_id, window_start, artist_key, track_key),
  CHECK (plays IS NOT NULL OR minutes IS NOT NULL)
);

-- ---------- aliases ----------
CREATE TABLE IF NOT EXISTS artist_aliases (
  alias_key     TEXT PRIMARY KEY,
  canonical_key TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS track_aliases (
  artist_key    TEXT NOT NULL,
  alias_key     TEXT NOT NULL,
  canonical_key TEXT NOT NULL,
  PRIMARY KEY (artist_key, alias_key)
);

-- One way to write each song that is written several ways (AKMU/악뮤),
-- the most played one. Refreshed by merge_same_songs.
CREATE TABLE IF NOT EXISTS song_names (
  artist_key TEXT NOT NULL,
  track_key  TEXT NOT NULL,
  artist     TEXT NOT NULL,
  track      TEXT NOT NULL,
  album      TEXT,
  PRIMARY KEY (artist_key, track_key)
);

-- Korean titles already looked up for their English name.
CREATE TABLE IF NOT EXISTS title_lookups (
  artist_key TEXT NOT NULL,
  track_key  TEXT NOT NULL,
  english    TEXT,
  PRIMARY KEY (artist_key, track_key)
);

-- ---------- track credits ----------
CREATE TABLE IF NOT EXISTS track_credits (
  artist_key  TEXT NOT NULL,
  track_key   TEXT NOT NULL,
  artists     TEXT NOT NULL DEFAULT '[]',
  artist_keys TEXT DEFAULT '[]',
  source      TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (artist_key, track_key)
);
CREATE INDEX IF NOT EXISTS track_credits_tk_idx ON track_credits (track_key);

CREATE TABLE IF NOT EXISTS credit_exclusions (
  artist_key TEXT NOT NULL,
  pattern    TEXT NOT NULL,
  PRIMARY KEY (artist_key, pattern)
);

-- ---------- race radio notes & app caches ----------
CREATE TABLE IF NOT EXISTS radio_notes (
  key        TEXT PRIMARY KEY,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS track_features (
  key              TEXT PRIMARY KEY,
  tempo            REAL,
  energy           REAL,
  danceability     REAL,
  valence          REAL,
  acousticness     REAL,
  instrumentalness REAL,
  loudness         REAL,
  musical_key      INTEGER,
  mode             INTEGER,
  via              TEXT NOT NULL,
  fetched_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS app_tokens (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  expires_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS previews (
  key        TEXT PRIMARY KEY,
  url        TEXT,
  artist     TEXT,
  track      TEXT,
  genres     TEXT,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
