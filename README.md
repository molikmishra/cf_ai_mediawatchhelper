# MediaWatchHelper

> An AI-powered personal movie and TV show tracker, deployed entirely on Cloudflare.

## Live URL

_Placeholder — paste your deployed Worker URL here after `wrangler deploy`_

## Screenshots

_Placeholder_

---

## Local Development

```bash
# 1. Clone
git clone <repo-url>
cd cf_ai_mediawatchhelper

# 2. Install dependencies
npm install

# 3. Authenticate with Cloudflare
wrangler login

# 4. Create D1 database
wrangler d1 create mediawatchhelper-db

# 5. Create KV namespace
wrangler kv namespace create TASTE_PROFILE

# 6. Paste the D1 database_id and KV id into wrangler.toml

# 7. Add TMDB API key
wrangler secret put TMDB_API_KEY

# 8. Apply the database schema (local)
npx wrangler d1 execute mediawatchhelper-db --local --file=schema.sql

# 9. Apply the schema to remote D1 (for production)
npx wrangler d1 execute mediawatchhelper-db --file=schema.sql

# 10. Start local dev server
wrangler dev
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Cloudflare Workers (TypeScript) |
| Database | Cloudflare D1 (SQLite) |
| Key-Value Store | Cloudflare KV |
| AI/LLM | Cloudflare Workers AI — Llama 3.3 70B |
| Metadata & Posters | TMDB API |
| Frontend | Single-page HTML/CSS/JS, served from Worker assets |

---

## How the AI Works

1. **Chat intent detection** — Every message is sent to Llama 3.3 70B with a system prompt that includes the user's current taste profile and recent watch history. The model classifies the intent: logging, recommending, or general chat.

2. **Structured data extraction** — When logging, the AI returns a JSON object with the title, media type, status (completed / watching / dropped), episode progress, and sentiment.

3. **TMDB enrichment** — The extracted title is searched on TMDB to fetch the poster, backdrop, genres, rating, and release year, which are stored alongside the log entry.

4. **Taste profile evolution** — After each log, a second AI call updates a plain-text taste profile stored in Cloudflare KV. The profile is a 3–5 sentence paragraph describing the user's genre preferences, storytelling style preferences, and patterns.

5. **Personalised recommendations** — The `/api/recommendations` endpoint (and the chat's recommend intent) call the AI with the taste profile + full history and return 4 titles with personal reasoning. Each is enriched with TMDB metadata.

---

## Cloudflare Products Used

- **Cloudflare Workers** — serverless compute, API routing, asset serving
- **Cloudflare D1** — SQLite-compatible database for watch history and watchlist
- **Cloudflare KV** — key-value store for the evolving taste profile blob
- **Cloudflare Workers AI** — on-platform LLM inference (Llama 3.3 70B Instruct FP8 Fast)
