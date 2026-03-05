# MediaWatchHelper

> An AI-powered personal movie and TV show tracker, built entirely on Cloudflare's edge platform. Chat with an AI to log what you watch, get personalised recommendations, and manage your watchlist — all without running any servers.

## Live URL

**[https://cf-ai-mediawatchhelper.mishramolik.workers.dev](https://cf-ai-mediawatchhelper.mishramolik.workers.dev)**

---

## What It Does

MediaWatchHelper is a single-page app with a split-panel layout:

- **Left panel** — Your dashboard: watch history, want-to-watch list, and AI-generated recommendations, all displayed as poster cards with TMDB art.
- **Right panel** — A chat interface powered by Llama 3.3 70B. Talk to it naturally. It figures out what you mean and takes action.

---

## Features

### Chat-Driven Logging
Tell the AI what you're watching in plain English. It extracts the title, media type, status, episode progress, and your sentiment — then stores everything with TMDB metadata automatically.

```
"Just finished The Bear season 3"
"I'm currently watching Dune Part Two"
"Started Severance but dropped it halfway through"
```

### Personalised Recommendations
The AI generates 4 tailored picks based on your watch history and an evolving taste profile. Titles already in your history or watchlist are excluded.

```
"Give me something to watch this weekend"
"Recommend me a slow-burn thriller"
```

Clicking **✨ Generate Recommendations** in the chat panel runs this automatically. Each subsequent click asks for different suggestions.

### Want to Watch (Watchlist)
Save titles for later without logging them as watched.

```
"Add Oppenheimer to my watchlist"
"Save Shogun for later"
```

### Quick Add Modal
The **+ Add Show / Movie** button opens a modal to log anything without typing a sentence. Choose:
- Type: TV Show or Movie
- Status: Completed / Watching / Dropped / Want to Watch
- Progress (e.g. S2E4) — shown when status is Watching

"Want to Watch" skips the chat entirely and goes straight to the watchlist.

---

## Dashboard Sections

### Continue Watching
Shows all titles you've marked as currently watching. Updates automatically when you log something new or change a status.

### You Have Watched
Your full watch log, sorted by most recently logged. Each card has:
- **Status dropdown** — change between Done / Watching / Dropped in place, no chat needed
- **✕ Remove** — permanently deletes the entry

### Want to Watch
Your saved watchlist. Each card has three action buttons:
- **✅** — marks as completed, moves to watch history
- **▶** — marks as currently watching, moves to watch history
- **✕** — removes from the watchlist without logging

### Recommended For You
A 2-column grid of personalised picks. Each card shows the poster, rating, year, and the AI's reasoning. Action buttons:
- **+ Watchlist** — saves to your Want to Watch list
- **✅ Done** — logs directly to watch history as completed
- **▶ Watching** — logs directly to watch history as currently watching

---

## How the AI Works

### Intent Detection
Every chat message is sent to Llama 3.3 70B with a system prompt containing your taste profile, recent watch history, and watchlist. The model classifies intent into one of four categories:

| Intent | Triggered when |
|---|---|
| `log` | You tell it you watched / are watching / dropped something |
| `recommend` | You ask for suggestions or what to watch next |
| `watchlist` | You say "add X to my watchlist" or "save X for later" |
| `chat` | Anything else — general conversation |

### Structured Extraction
For `log` intents, the model returns a JSON object:
```json
{
  "intent": "log",
  "title": "Severance",
  "media_type": "tv",
  "status": "watching",
  "progress": "S2E3",
  "sentiment": "positive",
  "note": null
}
```

### TMDB Enrichment
After extraction, the title is searched on TMDB to fetch poster, backdrop, genres, rating, and release year. These are stored alongside the log entry and used to render poster art throughout the UI.

### Evolving Taste Profile
After every log, a background AI call updates a plain-text taste profile stored in Cloudflare KV. The profile is a 3–5 sentence paragraph describing:
- Genres and themes you gravitate toward
- Storytelling styles you prefer
- What makes you drop something
- Patterns across your history

This profile is injected into every subsequent AI call, making recommendations and responses increasingly personalised over time.

### Duplicate Prevention
- **Watch history**: the same title + status combination can only be logged once. Changing from "watching" to "completed" creates a new entry (different status); re-logging the exact same title + status is silently skipped.
- **Watchlist**: a title can only appear once. Adding a duplicate returns success without inserting a second row.
- **Recommendations**: the AI is explicitly instructed to exclude every title in your watch history and watchlist from its suggestions.

---

## API Reference

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/chat` | Main chat endpoint — intent detection, logging, recommendations, watchlist |
| `GET` | `/api/history` | Fetch watch history (up to 50 entries, newest first) |
| `PATCH` | `/api/history/:id` | Update the status of a history entry |
| `DELETE` | `/api/history/:id` | Permanently delete a history entry |
| `POST` | `/api/log` | Directly log a title without AI (used by action buttons) |
| `GET` | `/api/watchlist` | Fetch the full watchlist |
| `POST` | `/api/watchlist` | Add a title to the watchlist |
| `DELETE` | `/api/watchlist/:id` | Remove a title from the watchlist |
| `GET` | `/api/recommendations` | Generate 4 AI recommendations via direct endpoint |
| `GET` | `/api/profile` | Fetch the current taste profile text |

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Cloudflare Workers (TypeScript) |
| Database | Cloudflare D1 (SQLite) |
| Key-Value Store | Cloudflare KV |
| AI / LLM | Cloudflare Workers AI — Llama 3.3 70B Instruct FP8 Fast |
| Metadata & Posters | TMDB API |
| Frontend | Single-page HTML / CSS / JS, served from Worker assets |

---

## Cloudflare Resources

| Resource | Binding | Purpose |
|---|---|---|
| D1 Database `mediawatchhelper-db` | `DB` | Watch history and watchlist tables |
| KV Namespace `TASTE_PROFILE` | `TASTE_KV` | Evolving taste profile blob |
| Workers AI | `AI` | LLM inference for chat, recommendations, profile updates |
| Secret `TMDB_API_KEY` | — | TMDB v3 API key for poster/metadata enrichment |

---

## Database Schema

```sql
CREATE TABLE IF NOT EXISTS watch_history (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  title             TEXT NOT NULL,
  media_type        TEXT NOT NULL DEFAULT 'movie',
  status            TEXT NOT NULL DEFAULT 'completed',
  progress          TEXT,
  sentiment         TEXT,
  user_note         TEXT,
  tmdb_id           INTEGER,
  tmdb_poster_path  TEXT,
  tmdb_backdrop_path TEXT,
  tmdb_genres       TEXT,
  tmdb_rating       REAL,
  tmdb_year         TEXT,
  logged_at         DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS watchlist (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  title             TEXT NOT NULL,
  media_type        TEXT NOT NULL DEFAULT 'movie',
  tmdb_id           INTEGER,
  tmdb_poster_path  TEXT,
  tmdb_rating       REAL,
  tmdb_year         TEXT,
  ai_reason         TEXT,
  added_at          DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

---

## Setup & Deployment

### Prerequisites
- [Node.js](https://nodejs.org) (v18+)
- A [Cloudflare account](https://dash.cloudflare.com/sign-up)
- A [TMDB API key](https://www.themoviedb.org/settings/api) (free)

### Steps

```bash
# 1. Clone the repo
git clone <repo-url>
cd cf_ai_mediawatchhelper

# 2. Install dependencies
npm install

# 3. Authenticate with Cloudflare
npx wrangler login

# 4. Create the D1 database
npx wrangler d1 create mediawatchhelper-db
# Copy the database_id from the output into wrangler.toml

# 5. Create the KV namespace
npx wrangler kv namespace create TASTE_PROFILE
# Copy the id from the output into wrangler.toml

# 6. Apply the database schema
npx wrangler d1 execute mediawatchhelper-db --file=schema.sql              # local
npx wrangler d1 execute mediawatchhelper-db --remote --file=schema.sql     # production

# 7. Add your TMDB API key as a secret
npx wrangler secret put TMDB_API_KEY

# 8. Deploy
npm run deploy
```

### Local Development

```bash
npm run dev
# Opens at http://localhost:8787
```

### Pushing Changes

```bash
npm run deploy
# Instantly live at your Workers URL — no CI/CD required
```

---

## wrangler.toml Reference

```toml
name = "cf-ai-mediawatchhelper"
main = "src/index.ts"
compatibility_date = "2024-01-01"
assets = { directory = "public" }

[[d1_databases]]
binding = "DB"
database_name = "mediawatchhelper-db"
database_id = "<your-d1-database-id>"

[[kv_namespaces]]
binding = "TASTE_KV"
id = "<your-kv-namespace-id>"

[ai]
binding = "AI"
remote = true
```

---

## Project Structure

```
cf_ai_mediawatchhelper/
├── src/
│   └── index.ts          # Cloudflare Worker — all API routes and AI logic
├── public/
│   └── index.html        # Single-page frontend (HTML + CSS + JS, no build step)
├── schema.sql            # D1 database schema
├── wrangler.toml         # Cloudflare Workers configuration
├── package.json
├── tsconfig.json
├── README.md
└── PROMPTS.md            # Development prompt log
```
