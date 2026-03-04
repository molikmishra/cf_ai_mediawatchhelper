CREATE TABLE IF NOT EXISTS watch_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  media_type TEXT NOT NULL,
  status TEXT NOT NULL,
  progress TEXT,
  sentiment TEXT,
  user_note TEXT,
  tmdb_id INTEGER,
  tmdb_poster_path TEXT,
  tmdb_backdrop_path TEXT,
  tmdb_genres TEXT,
  tmdb_rating REAL,
  tmdb_year TEXT,
  logged_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS watchlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  media_type TEXT NOT NULL,
  tmdb_id INTEGER,
  tmdb_poster_path TEXT,
  tmdb_rating REAL,
  tmdb_year TEXT,
  ai_reason TEXT,
  added_at TEXT DEFAULT (datetime('now'))
);
