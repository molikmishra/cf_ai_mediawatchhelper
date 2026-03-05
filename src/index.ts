export interface Env {
	DB: D1Database;
	TASTE_KV: KVNamespace;
	AI: Ai;
	TMDB_API_KEY: string;
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface WatchHistoryRow {
	id: number;
	title: string;
	media_type: string;
	status: string;
	progress: string | null;
	sentiment: string | null;
	user_note: string | null;
	tmdb_id: number | null;
	tmdb_poster_path: string | null;
	tmdb_backdrop_path: string | null;
	tmdb_genres: string | null;
	tmdb_rating: number | null;
	tmdb_year: string | null;
	logged_at: string;
}

interface WatchlistRow {
	id: number;
	title: string;
	media_type: string;
	tmdb_id: number | null;
	tmdb_poster_path: string | null;
	tmdb_rating: number | null;
	tmdb_year: string | null;
	ai_reason: string | null;
	added_at: string;
}

interface TmdbResult {
	id: number;
	poster_path: string | null;
	backdrop_path: string | null;
	genre_ids: number[];
	vote_average: number;
	release_date?: string;
	first_air_date?: string;
	title?: string;
	name?: string;
	media_type?: string;
}

interface AiLogIntent {
	intent: 'log';
	title: string;
	media_type: 'movie' | 'tv';
	status: 'completed' | 'watching' | 'dropped';
	progress: string | null;
	sentiment: 'positive' | 'negative' | 'neutral';
	note: string | null;
}

interface AiRecommendIntent {
	intent: 'recommend';
	recommendations: Array<{ title: string; media_type: 'movie' | 'tv'; reason: string }>;
}

interface AiWatchlistIntent {
	intent: 'watchlist';
	title: string;
	media_type: 'movie' | 'tv';
}

interface AiChatIntent {
	intent: 'chat';
}

type AiIntent = AiLogIntent | AiRecommendIntent | AiWatchlistIntent | AiChatIntent;

// ─── TMDB helpers ─────────────────────────────────────────────────────────────

async function tmdbSearch(title: string, apiKey: string): Promise<TmdbResult | null> {
	const url = `https://api.themoviedb.org/3/search/multi?query=${encodeURIComponent(title)}&api_key=${apiKey}`;
	const res = await fetch(url);
	if (!res.ok) return null;
	const data = await res.json() as { results?: TmdbResult[] };
	return data.results?.[0] ?? null;
}

async function tmdbById(id: number, mediaType: string, apiKey: string): Promise<TmdbResult | null> {
	const url = `https://api.themoviedb.org/3/${mediaType}/${id}?api_key=${apiKey}`;
	const res = await fetch(url);
	if (!res.ok) return null;
	return res.json() as Promise<TmdbResult>;
}

function extractYear(result: TmdbResult): string {
	const date = result.release_date ?? result.first_air_date ?? '';
	return date.slice(0, 4);
}

// ─── AI call wrapper ──────────────────────────────────────────────────────────

// Workers AI's run() is heavily overloaded and the union resolves awkwardly via
// Parameters<>. A typed wrapper avoids the cast at every call site.
type ChatMessage = { role: string; content: string };
type AiRunFn = (model: string, input: { messages: ChatMessage[] }) => Promise<{ response?: string }>;

async function runAi(ai: Ai, messages: ChatMessage[]): Promise<string> {
	const result = await (ai.run as unknown as AiRunFn)(
		'@cf/meta/llama-3.3-70b-instruct-fp8-fast',
		{ messages }
	);

	// Workers AI can return: { response: string }, a plain string, or a ReadableStream.
	// Log the actual runtime shape to diagnose mismatches.
	console.log('[runAi] result type:', typeof result, '| is string:', typeof result === 'string');

	if (typeof result === 'string') return result;
	if (result && typeof result === 'object') {
		const r = (result as Record<string, unknown>).response;
		if (typeof r === 'string') return r;
	}
	return '';
}

// ─── AI helpers ───────────────────────────────────────────────────────────────

function buildChatSystemPrompt(tasteProfile: string, history: WatchHistoryRow[], watchlistTitles: string[] = []): string {
	const historyText = history.length
		? history.map(h => `- ${h.title} (${h.media_type}, ${h.status}${h.progress ? ', ' + h.progress : ''})`).join('\n')
		: 'No history yet.';
	const watchlistText = watchlistTitles.length ? watchlistTitles.map(t => `- ${t}`).join('\n') : 'None yet.';

	return `You are MediaWatchHelper, a personal AI movie and TV show companion. You help users track what they watch and discover what to watch next.

The user's taste profile:
${tasteProfile || 'No profile yet — build one from their first few logs.'}

Recent watch history:
${historyText}

Watchlist (already saved — do NOT recommend these):
${watchlistText}

Your job:
1. Identify the user's intent: (a) logging something they watched, (b) asking for recommendations or what to watch next, (c) adding a specific title to their watchlist, or (d) general chat.

2. If logging (they watched/are watching/dropped something):
   {"intent": "log", "title": "...", "media_type": "movie|tv", "status": "completed|watching|dropped", "progress": null, "sentiment": "positive|negative|neutral", "note": null}
   progress must be a string like "S2E4" if known, or JSON null (not the string "null") if not applicable.
   status must always be one of: completed, watching, dropped — never null.

3. If recommending: suggest 3 titles with a personal reason for each.
   {"intent": "recommend", "recommendations": [{"title": "...", "media_type": "movie|tv", "reason": "..."}]}

4. If adding to watchlist (they say "add X to my watchlist", "save X for later", "I want to watch X"):
   {"intent": "watchlist", "title": "...", "media_type": "movie|tv"}

5. Always respond in a conversational, friendly tone. Reference their actual watch history in your reasoning.

Respond with the JSON first on its own line, then your conversational response.`;
}

function buildProfileUpdatePrompt(currentProfile: string, entry: WatchHistoryRow): string {
	return `You maintain a user's taste profile for movies and TV shows for MediaWatchHelper.

Current profile:
${currentProfile || 'No profile yet.'}

They just watched/logged: ${entry.title} (${entry.media_type}, ${entry.status}${entry.sentiment ? ', felt ' + entry.sentiment : ''}${entry.user_note ? ', note: ' + entry.user_note : ''})

Update the taste profile to reflect what this new entry reveals about their preferences. The profile should be a concise paragraph (3-5 sentences) covering:
- Genres and themes they gravitate toward
- Storytelling styles they prefer (slow burn, fast paced, etc.)
- What makes them drop something
- Notable patterns across their watching history

Return only the updated profile text, nothing else.`;
}

function buildRecommendationsPrompt(tasteProfile: string, history: WatchHistoryRow[], watchlistTitles: string[] = []): string {
	const historyText = history.length
		? history.map(h => `- ${h.title} (${h.media_type}, ${h.status})`).join('\n')
		: 'No history yet.';
	const watchlistText = watchlistTitles.length ? watchlistTitles.map(t => `- ${t}`).join('\n') : 'None.';

	return `You are MediaWatchHelper. Generate exactly 4 personalized movie/TV recommendations for this user. Do NOT recommend titles already in their watch history or watchlist.

Taste profile: ${tasteProfile || 'Not yet built — infer from watch history.'}

Watch history (exclude all of these):
${historyText}

Watchlist (also exclude these):
${watchlistText}

IMPORTANT: Your entire response must be a single line containing only a valid JSON array — no markdown, no explanation, no newlines inside the JSON:
[{"title":"Title 1","media_type":"movie","reason":"reason 1"},{"title":"Title 2","media_type":"tv","reason":"reason 2"},{"title":"Title 3","media_type":"movie","reason":"reason 3"},{"title":"Title 4","media_type":"tv","reason":"reason 4"}]`;
}

function parseAiIntent(rawText: string): { intent: AiIntent; conversational: string } {
	const lines = rawText.trim().split('\n');
	let jsonLine = '';
	let conversationalLines: string[] = [];
	let foundJson = false;

	for (const line of lines) {
		const trimmed = line.trim();
		if (!foundJson && (trimmed.startsWith('{') || trimmed.startsWith('['))) {
			jsonLine = trimmed;
			foundJson = true;
		} else {
			conversationalLines.push(line);
		}
	}

	let intent: AiIntent = { intent: 'chat' };
	try {
		if (jsonLine) {
			const parsed = JSON.parse(jsonLine);
			if (parsed.intent === 'log' || parsed.intent === 'recommend' || parsed.intent === 'watchlist') {
				intent = parsed as AiIntent;
			}
		}
	} catch {
		// fallback to chat
	}

	return { intent, conversational: conversationalLines.join('\n').trim() };
}

// ─── Route handlers ───────────────────────────────────────────────────────────

async function handleChat(req: Request, env: Env): Promise<Response> {
	const body = await req.json() as { message: string; history?: Array<{ role: string; content: string }> };
	const userMessage = body.message?.trim();
	if (!userMessage) return jsonError('message required', 400);

	const conversationHistory = body.history ?? [];

	// 1. Load taste profile + recent history + watchlist titles
	const tasteProfile = (await env.TASTE_KV.get('taste_profile')) ?? '';
	const [{ results: historyRows }, { results: watchlistRows }] = await Promise.all([
		env.DB.prepare('SELECT * FROM watch_history ORDER BY logged_at DESC LIMIT 10').all<WatchHistoryRow>(),
		env.DB.prepare('SELECT title FROM watchlist').all<{ title: string }>(),
	]);
	const watchlistTitles = watchlistRows?.map(r => r.title) ?? [];

	// 2. Build messages for AI
	const systemPrompt = buildChatSystemPrompt(tasteProfile, historyRows ?? [], watchlistTitles);
	const messages: Array<{ role: string; content: string }> = [
		...conversationHistory.slice(-8),
		{ role: 'user', content: userMessage },
	];

	// 3. Call Workers AI
	let rawAiText = '';
	try {
		rawAiText = await runAi(env.AI, [
			{ role: 'system', content: systemPrompt },
			...messages,
		]);
	} catch (err) {
		console.error('[chat] AI call failed:', err);
		return jsonError('AI service unavailable', 503);
	}

	const { intent, conversational } = parseAiIntent(rawAiText);

	// 4. Handle log intent
	if (intent.intent === 'log') {
		const logIntent = intent as AiLogIntent;

		// Deduplicate: if the same title + status already exists, skip insert
		const recentDuplicate = await env.DB.prepare(
			`SELECT * FROM watch_history WHERE title = ? AND status = ? ORDER BY logged_at DESC LIMIT 1`
		).bind(logIntent.title, logIntent.status).first<WatchHistoryRow>();

		if (recentDuplicate) {
			return Response.json({
				message: conversational || `"${logIntent.title}" is already logged!`,
				action: 'logged',
				logged_item: recentDuplicate,
			});
		}

		// Fetch TMDB metadata
		const tmdbResult = await tmdbSearch(logIntent.title, env.TMDB_API_KEY);
		const mediaType = logIntent.media_type ?? tmdbResult?.media_type ?? 'movie';
		const year = tmdbResult ? extractYear(tmdbResult) : '';

		// Normalize status — default to 'watching' if AI returns null/invalid
		const validStatuses = ['completed', 'watching', 'dropped'];
		const status = validStatuses.includes(logIntent.status) ? logIntent.status : 'watching';

		// Normalize progress — reject "null"/"NULL" strings from the AI
		const rawProgress = logIntent.progress;
		const progress = (rawProgress && String(rawProgress).toLowerCase() !== 'null') ? rawProgress : null;

		// Save to D1
		const { meta } = await env.DB.prepare(
			`INSERT INTO watch_history (title, media_type, status, progress, sentiment, user_note,
			 tmdb_id, tmdb_poster_path, tmdb_backdrop_path, tmdb_genres, tmdb_rating, tmdb_year)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		).bind(
			logIntent.title,
			mediaType,
			status,
			progress,
			logIntent.sentiment,
			logIntent.note ?? null,
			tmdbResult?.id ?? null,
			tmdbResult?.poster_path ?? null,
			tmdbResult?.backdrop_path ?? null,
			tmdbResult?.genre_ids ? JSON.stringify(tmdbResult.genre_ids) : null,
			tmdbResult?.vote_average ?? null,
			year || null,
		).run();

		const newId = meta.last_row_id;
		const loggedRow = await env.DB.prepare('SELECT * FROM watch_history WHERE id = ?').bind(newId).first<WatchHistoryRow>();

		// Update taste profile in background
		if (loggedRow) {
			const profilePrompt = buildProfileUpdatePrompt(tasteProfile, loggedRow);
			runAi(env.AI, [{ role: 'user', content: profilePrompt }])
				.then(async (newProfile) => {
					if (newProfile) await env.TASTE_KV.put('taste_profile', newProfile);
				})
				.catch((err) => console.error('[profile-update] AI call failed:', err));
		}

		return Response.json({
			message: conversational || `Logged "${logIntent.title}"!`,
			action: 'logged',
			logged_item: loggedRow,
		});
	}

	// 5. Handle recommend intent
	if (intent.intent === 'recommend') {
		const recIntent = intent as AiRecommendIntent;
		const recommendations = await Promise.all(
			recIntent.recommendations.map(async (rec) => {
				const tmdb = await tmdbSearch(rec.title, env.TMDB_API_KEY);
				return {
					title: rec.title,
					reason: rec.reason,
					media_type: rec.media_type,
					tmdb_id: tmdb?.id ?? null,
					poster_path: tmdb?.poster_path ?? null,
					rating: tmdb?.vote_average ?? null,
					year: tmdb ? extractYear(tmdb) : null,
				};
			})
		);
		return Response.json({
			message: conversational || 'Here are some recommendations for you!',
			action: 'recommended',
			recommendations,
		});
	}

	// 6. Handle watchlist intent
	if (intent.intent === 'watchlist') {
		const wlIntent = intent as AiWatchlistIntent;

		const existingWL = await env.DB.prepare(
			'SELECT id FROM watchlist WHERE title = ? LIMIT 1'
		).bind(wlIntent.title).first();
		if (existingWL) {
			return Response.json({
				message: conversational || `"${wlIntent.title}" is already in your watchlist!`,
				action: 'watchlisted',
			});
		}

		const tmdb = await tmdbSearch(wlIntent.title, env.TMDB_API_KEY);

		await env.DB.prepare(
			`INSERT INTO watchlist (title, media_type, tmdb_id, tmdb_poster_path, tmdb_rating, tmdb_year, ai_reason)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`
		).bind(
			wlIntent.title,
			wlIntent.media_type,
			tmdb?.id ?? null,
			tmdb?.poster_path ?? null,
			tmdb?.vote_average ?? null,
			tmdb ? extractYear(tmdb) : null,
			null,
		).run();

		return Response.json({
			message: conversational || `Added "${wlIntent.title}" to your watchlist!`,
			action: 'watchlisted',
			watchlist_item: {
				title: wlIntent.title,
				media_type: wlIntent.media_type,
				tmdb_id: tmdb?.id ?? null,
				poster_path: tmdb?.poster_path ?? null,
				rating: tmdb?.vote_average ?? null,
				year: tmdb ? extractYear(tmdb) : null,
			},
		});
	}

	// 7. General chat
	return Response.json({ message: rawAiText, action: 'chat' });
}

async function handleGetHistory(_req: Request, env: Env): Promise<Response> {
	const { results } = await env.DB.prepare(
		'SELECT * FROM watch_history ORDER BY logged_at DESC LIMIT 50'
	).all<WatchHistoryRow>();
	return Response.json(results ?? []);
}

async function handleGetWatchlist(_req: Request, env: Env): Promise<Response> {
	const { results } = await env.DB.prepare(
		'SELECT * FROM watchlist ORDER BY added_at DESC'
	).all<WatchlistRow>();
	return Response.json(results ?? []);
}

async function handlePostWatchlist(req: Request, env: Env): Promise<Response> {
	const body = await req.json() as { tmdb_id?: number; title: string; media_type: string; ai_reason?: string };
	if (!body.title) return jsonError('title required', 400);

	const existing = await env.DB.prepare('SELECT id FROM watchlist WHERE title = ? LIMIT 1').bind(body.title).first();
	if (existing) return Response.json({ ok: true, duplicate: true });

	let posterPath: string | null = null;
	let rating: number | null = null;
	let year: string | null = null;
	let tmdbId = body.tmdb_id ?? null;

	const tmdb = await tmdbSearch(body.title, env.TMDB_API_KEY);
	if (tmdb) {
		tmdbId = tmdb.id;
		posterPath = tmdb.poster_path ?? null;
		rating = tmdb.vote_average ?? null;
		year = extractYear(tmdb) || null;
	}

	await env.DB.prepare(
		`INSERT INTO watchlist (title, media_type, tmdb_id, tmdb_poster_path, tmdb_rating, tmdb_year, ai_reason)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`
	).bind(body.title, body.media_type, tmdbId, posterPath, rating, year, body.ai_reason ?? null).run();

	return Response.json({ ok: true });
}

async function handleDeleteWatchlist(id: string, env: Env): Promise<Response> {
	await env.DB.prepare('DELETE FROM watchlist WHERE id = ?').bind(Number(id)).run();
	return Response.json({ ok: true });
}

async function handleDirectLog(req: Request, env: Env): Promise<Response> {
	const body = await req.json() as {
		title: string;
		media_type?: string;
		status: string;
		progress?: string | null;
		tmdb_id?: number;
		tmdb_poster_path?: string;
		tmdb_rating?: number;
		tmdb_year?: string;
	};
	if (!body.title) return jsonError('title required', 400);

	const validStatuses = ['completed', 'watching', 'dropped'];
	const status = validStatuses.includes(body.status) ? body.status : 'watching';
	const progress = (body.progress && String(body.progress).toLowerCase() !== 'null') ? body.progress : null;

	// Deduplicate: same title + status already exists
	const recentDuplicate = await env.DB.prepare(
		`SELECT * FROM watch_history WHERE title = ? AND status = ? ORDER BY logged_at DESC LIMIT 1`
	).bind(body.title, status).first<WatchHistoryRow>();

	if (recentDuplicate) {
		return Response.json({ ok: true, logged_item: recentDuplicate });
	}

	let tmdbId = body.tmdb_id ?? null;
	let posterPath = body.tmdb_poster_path ?? null;
	let rating = body.tmdb_rating ?? null;
	let year = body.tmdb_year ?? null;
	let backdropPath: string | null = null;
	let genres: string | null = null;
	let mediaType = body.media_type ?? 'movie';

	if (!tmdbId) {
		const tmdb = await tmdbSearch(body.title, env.TMDB_API_KEY);
		if (tmdb) {
			tmdbId = tmdb.id;
			posterPath = tmdb.poster_path ?? null;
			rating = tmdb.vote_average ?? null;
			year = extractYear(tmdb) || null;
			backdropPath = tmdb.backdrop_path ?? null;
			genres = tmdb.genre_ids ? JSON.stringify(tmdb.genre_ids) : null;
			mediaType = tmdb.media_type ?? mediaType;
		}
	}

	const { meta } = await env.DB.prepare(
		`INSERT INTO watch_history (title, media_type, status, progress, sentiment, user_note,
		 tmdb_id, tmdb_poster_path, tmdb_backdrop_path, tmdb_genres, tmdb_rating, tmdb_year)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
	).bind(body.title, mediaType, status, progress, null, null, tmdbId, posterPath, backdropPath, genres, rating, year).run();

	const loggedRow = await env.DB.prepare('SELECT * FROM watch_history WHERE id = ?').bind(meta.last_row_id).first<WatchHistoryRow>();

	if (loggedRow) {
		const tasteProfile = (await env.TASTE_KV.get('taste_profile')) ?? '';
		const profilePrompt = buildProfileUpdatePrompt(tasteProfile, loggedRow);
		runAi(env.AI, [{ role: 'user', content: profilePrompt }])
			.then(async (newProfile) => {
				if (newProfile) await env.TASTE_KV.put('taste_profile', newProfile);
			})
			.catch((err) => console.error('[profile-update] AI call failed:', err));
	}

	return Response.json({ ok: true, logged_item: loggedRow });
}

async function handleUpdateHistoryStatus(id: string, req: Request, env: Env): Promise<Response> {
	const body = await req.json() as { status: string };
	const validStatuses = ['completed', 'watching', 'dropped'];
	if (!validStatuses.includes(body.status)) return jsonError('invalid status', 400);
	await env.DB.prepare('UPDATE watch_history SET status = ? WHERE id = ?').bind(body.status, Number(id)).run();
	return Response.json({ ok: true });
}

async function handleDeleteHistory(id: string, env: Env): Promise<Response> {
	await env.DB.prepare('DELETE FROM watch_history WHERE id = ?').bind(Number(id)).run();
	return Response.json({ ok: true });
}

async function handleGetProfile(_req: Request, env: Env): Promise<Response> {
	const profile = (await env.TASTE_KV.get('taste_profile')) ?? '';
	return Response.json({ profile });
}

async function handleGetRecommendations(_req: Request, env: Env): Promise<Response> {
	const tasteProfile = (await env.TASTE_KV.get('taste_profile')) ?? '';
	const [{ results: historyRows }, { results: wlRows }] = await Promise.all([
		env.DB.prepare('SELECT * FROM watch_history ORDER BY logged_at DESC LIMIT 20').all<WatchHistoryRow>(),
		env.DB.prepare('SELECT title FROM watchlist').all<{ title: string }>(),
	]);
	const watchlistTitles = wlRows?.map(r => r.title) ?? [];

	const prompt = buildRecommendationsPrompt(tasteProfile, historyRows ?? [], watchlistTitles);
	let parsed: Array<{ title: string; media_type: string; reason: string }> = [];

	// Step 1: call AI — return 503 only if the AI itself fails
	let raw = '';
	try {
		raw = await runAi(env.AI, [
			{ role: 'system', content: 'You are a recommendation engine. Respond ONLY with a valid JSON array. No markdown, no code blocks, no explanatory text whatsoever.' },
			{ role: 'user', content: prompt },
		]);
	} catch (err) {
		console.error('[recommendations] AI call failed:', err);
		return jsonError('AI service unavailable', 503);
	}

	// Step 2: parse JSON — bad AI output just yields empty recommendations, not a 503
	try {
		// Strip markdown code fences then normalize whitespace
		const cleaned = raw
			.replace(/```json\s*/gi, '')
			.replace(/```\s*/g, '')
			.trim();

		// Strategy 1 (preferred): single-line JSON array — what the prompt asks for
		for (const line of cleaned.split('\n')) {
			const t = line.trim();
			if (t.startsWith('[')) {
				try {
					const arr = JSON.parse(t);
					if (Array.isArray(arr) && arr.length) { parsed = arr; break; }
				} catch { /* try next strategy */ }
			}
		}

		// Strategy 2: entire cleaned response is valid JSON
		if (!parsed.length && cleaned.startsWith('[')) {
			try {
				const arr = JSON.parse(cleaned);
				if (Array.isArray(arr) && arr.length) parsed = arr;
			} catch { /* try next strategy */ }
		}

		// Strategy 3: extract array-of-objects anywhere in the text (non-greedy)
		if (!parsed.length) {
			const m = cleaned.match(/\[\s*\{[\s\S]*?\}\s*\]/);
			if (m) { try { const arr = JSON.parse(m[0]); if (Array.isArray(arr) && arr.length) parsed = arr; } catch {} }
		}

		// Strategy 4: greedy fallback — captures multi-line arrays
		if (!parsed.length) {
			const m = cleaned.match(/\[[\s\S]*\]/);
			if (m) { try { const arr = JSON.parse(m[0]); if (Array.isArray(arr) && arr.length) parsed = arr; } catch {} }
		}

		if (!parsed.length) {
			console.error('[recommendations] all parse strategies failed. raw (200 chars):', raw.slice(0, 200));
		}
	} catch (err) {
		console.error('[recommendations] unexpected parse error:', err, 'raw:', raw.slice(0, 200));
	}

	const recommendations = await Promise.all(
		parsed.map(async (rec) => {
			const tmdb = await tmdbSearch(rec.title, env.TMDB_API_KEY);
			return {
				title: rec.title,
				reason: rec.reason,
				media_type: rec.media_type,
				tmdb_id: tmdb?.id ?? null,
				poster_path: tmdb?.poster_path ?? null,
				rating: tmdb?.vote_average ?? null,
				year: tmdb ? extractYear(tmdb) : null,
			};
		})
	);

	return Response.json(recommendations);
}

// ─── Utilities ────────────────────────────────────────────────────────────────

function jsonError(message: string, status: number): Response {
	return Response.json({ error: message }, { status });
}

function corsHeaders(): Record<string, string> {
	return {
		'Access-Control-Allow-Origin': '*',
		'Access-Control-Allow-Methods': 'GET, POST, DELETE, PATCH, OPTIONS',
		'Access-Control-Allow-Headers': 'Content-Type',
	};
}


// ─── Router ───────────────────────────────────────────────────────────────────

export default {
	async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		const path = url.pathname;
		const method = request.method;

		// CORS preflight
		if (method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: corsHeaders() });
		}

		const withCors = (res: Response) => {
			const headers = new Headers(res.headers);
			for (const [k, v] of Object.entries(corsHeaders())) headers.set(k, v);
			return new Response(res.body, { status: res.status, headers });
		};

		try {
			// API routes
			if (path === '/api/chat' && method === 'POST') return withCors(await handleChat(request, env));
			if (path === '/api/history' && method === 'GET') return withCors(await handleGetHistory(request, env));
			if (path === '/api/watchlist' && method === 'GET') return withCors(await handleGetWatchlist(request, env));
			if (path === '/api/watchlist' && method === 'POST') return withCors(await handlePostWatchlist(request, env));
			if (path === '/api/profile' && method === 'GET') return withCors(await handleGetProfile(request, env));
			if (path === '/api/recommendations' && method === 'GET') return withCors(await handleGetRecommendations(request, env));

			// DELETE /api/watchlist/:id
			const deleteMatch = path.match(/^\/api\/watchlist\/(\d+)$/);
			if (deleteMatch && method === 'DELETE') return withCors(await handleDeleteWatchlist(deleteMatch[1], env));

			if (path === '/api/log' && method === 'POST') return withCors(await handleDirectLog(request, env));

			const historyIdMatch = path.match(/^\/api\/history\/(\d+)$/);
			if (historyIdMatch && method === 'PATCH') return withCors(await handleUpdateHistoryStatus(historyIdMatch[1], request, env));
			if (historyIdMatch && method === 'DELETE') return withCors(await handleDeleteHistory(historyIdMatch[1], env));

			return new Response('Not found', { status: 404 });
		} catch (err) {
			console.error(err);
			return withCors(jsonError('Internal server error', 500));
		}
	},
};

