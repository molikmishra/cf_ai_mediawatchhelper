I want to build a full-stack AI-powered media tracking app called MediaWatchHelper deployed 
entirely on Cloudflare. Here is the complete spec — build the entire application.

---

## What It Does

A personal movie and TV show tracker with an AI assistant. Users log what they've watched via 
natural language chat. The AI extracts structured data, saves it, maintains an evolving taste 
profile, and generates personalized recommendations with reasoning. The UI is a split-panel 
layout: left is a visual dashboard with poster shelves, right is a persistent chat panel.

---

## Tech Stack

- **Cloudflare Worker** — backend API (TypeScript)
- **Cloudflare D1** — SQLite database for watch history and watchlist
- **Cloudflare KV** — stores the user's evolving taste profile as a text blob
- **Cloudflare Workers AI** — Llama 3.3 70B for all LLM calls
- **TMDB API** — movie/TV metadata and poster/backdrop images
- **Frontend** — served directly from the Worker as static HTML/CSS/JS (single index.html)

---

## Wrangler Bindings (already configured in wrangler.toml)

- D1 database bound as `DB`
- KV namespace bound as `TASTE_KV`
- Workers AI bound as `AI`
- Secret: `TMDB_API_KEY`

---

## D1 Database Schema

Create and run this schema:
```sql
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
```

---

## API Endpoints (Worker routes)

### POST /api/chat
Main chat endpoint. Receives user message + conversation history.
Pipeline:
1. Load taste profile from KV (key: "taste_profile")
2. Load last 10 watch history entries from D1
3. Call Workers AI (Llama 3.3) with a system prompt that:
   - Identifies intent: logging a watch, asking for recommendations, asking "what to watch", general chat
   - If logging: extracts title, media_type, status, progress, sentiment from the message
   - If recommending: generates 3 recommendations with reasoning based on taste profile + history
4. If a title was extracted, call TMDB to get metadata (poster, backdrop, genres, rating, year)
5. Save to D1 watch_history
6. Update taste profile in KV by calling AI again with current profile + new entry
7. Return structured JSON response:
```json
{
  "message": "AI response text",
  "action": "logged | recommended | chat",
  "logged_item": { ...watch_history row with tmdb data },
  "recommendations": [
    {
      "title": "...",
      "reason": "...",
      "tmdb_id": 123,
      "poster_path": "...",
      "rating": 8.1,
      "year": "2016",
      "media_type": "movie"
    }
  ]
}
```

### GET /api/history
Returns last 20 items from watch_history ordered by logged_at DESC

### GET /api/watchlist
Returns all items from watchlist ordered by added_at DESC

### POST /api/watchlist
Adds an item to watchlist. Body: { tmdb_id, title, media_type, ai_reason }
Fetches TMDB metadata automatically.

### DELETE /api/watchlist/:id
Removes item from watchlist

### GET /api/profile
Returns the taste profile text from KV

### GET /api/recommendations
Loads profile + history, calls AI, returns 4 recommendations with TMDB metadata

### GET /
Serves the frontend HTML

---

## TMDB Integration

Base URL: https://api.themoviedb.org/3
Image URL: https://image.tmdb.org/t/p/w500{poster_path}
Backdrop URL: https://image.tmdb.org/t/p/w1280{backdrop_path}

Key endpoints:
- Search: GET /search/multi?query={title}&api_key={key}
- TV details: GET /tv/{id}?api_key={key}
- Movie details: GET /movie/{id}?api_key={key}

Always take the first result. Extract: id, poster_path, backdrop_path, genre_ids, 
vote_average, release_date or first_air_date.

Cache TMDB results in D1 to avoid re-fetching the same title.

---

## Workers AI (Llama 3.3) Prompts

### System prompt for chat:
```
You are MediaWatchHelper, a personal AI movie and TV show companion. You help users track 
what they watch and discover what to watch next.

The user's taste profile:
{taste_profile}

Recent watch history:
{history}

Your job:
1. Identify the user's intent: are they (a) logging something they watched, (b) asking for 
   recommendations, (c) asking what to watch next, or (d) general chat?

2. If logging: extract JSON like:
   {"intent": "log", "title": "...", "media_type": "movie|tv", "status": "completed|watching|dropped", 
    "progress": "S2E4 or null", "sentiment": "positive|negative|neutral", "note": "..."}

3. If recommending: suggest 3 titles with a personal reason for each based on their taste profile.
   Return JSON like:
   {"intent": "recommend", "recommendations": [{"title": "...", "media_type": "movie|tv", 
    "reason": "...personal reason based on their history..."}]}

4. Always respond in a conversational, friendly tone. Be specific about WHY you recommend things.
   Reference their actual watch history in your reasoning.

5. If they drop something, note what they didn't like and update recommendations accordingly.

Respond with the JSON first on its own line, then your conversational response.
```

### System prompt for taste profile update:
```
You maintain a user's taste profile for movies and TV shows for MediaWatchHelper.

Current profile:
{current_profile}

They just watched/logged: {new_entry}

Update the taste profile to reflect what this new entry reveals about their preferences. 
The profile should be a concise paragraph (3-5 sentences) covering:
- Genres and themes they gravitate toward
- Storytelling styles they prefer (slow burn, fast paced, etc.)
- What makes them drop something
- Notable patterns across their watching history

Return only the updated profile text, nothing else.
```

---

## Frontend UI (single index.html)

Design a dark-themed, cinematic UI. Color palette: near-black background (#0f0f0f), 
dark cards (#1a1a1a), accent color electric blue (#3b82f6), white text.

### Layout: Two columns (60/40 split on desktop, stacked on mobile)

**LEFT COLUMN — Dashboard**

1. App header: "MediaWatchHelper" logo + tagline "Your AI-powered watch companion"

2. "Continue Watching" section (if any 'watching' status items exist):
   - Horizontal scrollable row of poster cards
   - Each card: poster image, title, progress badge (e.g. "S2E4")

3. "Recently Watched" section:
   - Horizontal scrollable row of poster cards (last 6 items)
   - Each card: poster image, title, status badge (✅ / ⏸ / ❌), year

4. "Recommended For You" section:
   - 2x2 grid of recommendation cards
   - Each card: poster image, title, year, rating, AI reason in italic underneath
   - "Add to Watchlist" button on each card

5. "Your Taste Profile" section:
   - Text box showing the AI-generated taste profile summary
   - Subtle label: "Updated by AI as you log more watches"

**RIGHT COLUMN — Chat Panel**

1. Chat header: "Chat with MediaWatchHelper"

2. Chat messages area (scrollable):
   - User messages: right-aligned, blue background
   - AI messages: left-aligned, dark card background
   - When AI logs something: show a compact poster card inside the message
   - When AI recommends: show poster cards inside the message
   - Welcome message on load: "Hey! Tell me what you've been watching, or ask me what 
     to watch next."

3. Input area at bottom:
   - Text input with placeholder "Just finished Severance S2..."
   - Send button
   - Enter key to send

### Poster Card Component:
```
┌─────────────────┐
│   [Poster img]  │
│   fallback: 🎬  │
├─────────────────┤
│ Title           │
│ Year · ⭐ 8.1   │
│ Status badge    │
│ [+ Watchlist]   │
└─────────────────┘
```

Image URL: https://image.tmdb.org/t/p/w500{poster_path}
If no poster: dark placeholder with 🎬 emoji

### Real-time updates:
- After /api/chat response, if action === "logged", re-fetch /api/history and update 
  dashboard shelves without page reload
- If action === "recommended", render cards inside the chat bubble
- Show typing indicator (animated dots) while waiting for AI response

---

## Conversation History
Maintain last 10 messages in frontend JS memory and send with every /api/chat request.

---

## Error Handling
- If TMDB search returns no results, save entry without poster data
- If Workers AI fails, return a fallback message
- Show loading states during API calls

---

## File Structure
```
/
├── src/
│   └── index.ts
├── schema.sql
├── public/
│   └── index.html
├── wrangler.toml
├── package.json
├── tsconfig.json
├── README.md
└── PROMPTS.md
```

---

## README.md should include:
- Project description
- Live deployed URL (placeholder)
- Screenshots section (placeholder)
- Local development instructions:
  1. Clone repo
  2. npm install
  3. wrangler login
  4. wrangler d1 create mediawatchhelper-db
  5. wrangler kv:namespace create TASTE_PROFILE
  6. Paste D1 and KV IDs into wrangler.toml
  7. wrangler secret put TMDB_API_KEY
  8. npx wrangler d1 execute mediawatchhelper-db --local --file=schema.sql
  9. wrangler dev
- Tech stack section
- How the AI works section
- Cloudflare products used section

## PROMPTS.md should include:
- This full kickoff prompt
- Note that subsequent prompts will be added during development

---

Build the complete application now. Start with the Worker (index.ts), then the schema, 
then the frontend. Make it production-quality.

Clear out all the data in the watch history, taste profile and recommendations so that I can start fresh. These problems currently exist: 1) The chatbot cannot add anything to the watch list 2) A series that is not over is being marked 'NULL' instead of 'WATCHING' 3) Add a button in the Prompt window named 'Generate Recommendations' 4) Add a button that is just for adding shows.

The left panel Recommended For You grid doesn't get updated even with 6 titles in the 'you have watched' pane.

I need to now host it entirely on the web so that I don't have to run anything locally, all of what I've done needs to be saved on it, if I make any changes there should be a way to immediately push and see them.

The generate recommendations button still does not work.

Just make the generate recommendations button do the same thing as prompting 'give me some recommendations' and subsequently 'give me different recommendations'. Also add the option to add a movie to the watchlist from the button.

Retitle the watchlist as the 'Want to Watch' section. In the add show/movie button add a 'Want to Watch' option that instead of adding the show/movie to 'you have watched' adds it to want to watch. Also remove the taste profile section entirely.

Run the generate recommendations button on website launch.

When recommendations appear, add a 'Done watching' and 'Currently watching' option beside the + Watchlist option that adds the title to the 'You have watched' section. Also in the watchlist add a Green + and Yellow + button that removes the title from the watchlist and adds it to the 'You have watched' section, green = completed, yellow = currently watching. In the 'You have watched' section add a dropdown to change the status of a title to 'Done' 'Watching' or 'Dropped'.

Implement duplication checks so that a movie or show that's already in the watchlist or watched is not recommended again and also so that it cannot be added twice.

Also add a remove button to the 'You have watched' section to completely remove a title.

Why are items getting removed from the 'You have watched'?

Write up an amazing readme file that describes all the functions and how to use this website, update that to the readme file, also update the prompts file with everything I've prompted you.

Remove the formatting from the prompts file just the prompts, add this one too.
