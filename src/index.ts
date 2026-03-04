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

interface AiChatIntent {
	intent: 'chat';
}

type AiIntent = AiLogIntent | AiRecommendIntent | AiChatIntent;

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

function buildChatSystemPrompt(tasteProfile: string, history: WatchHistoryRow[]): string {
	const historyText = history.length
		? history.map(h => `- ${h.title} (${h.media_type}, ${h.status}${h.progress ? ', ' + h.progress : ''})`).join('\n')
		: 'No history yet.';

	return `You are MediaWatchHelper, a personal AI movie and TV show companion. You help users track what they watch and discover what to watch next.

The user's taste profile:
${tasteProfile || 'No profile yet — build one from their first few logs.'}

Recent watch history:
${historyText}

Your job:
1. Identify the user's intent: are they (a) logging something they watched, (b) asking for recommendations, (c) asking what to watch next, or (d) general chat?

2. If logging: extract JSON like:
   {"intent": "log", "title": "...", "media_type": "movie|tv", "status": "completed|watching|dropped", "progress": "S2E4 or null", "sentiment": "positive|negative|neutral", "note": "..."}

3. If recommending: suggest 3 titles with a personal reason for each based on their taste profile.
   Return JSON like:
   {"intent": "recommend", "recommendations": [{"title": "...", "media_type": "movie|tv", "reason": "...personal reason based on their history..."}]}

4. Always respond in a conversational, friendly tone. Be specific about WHY you recommend things. Reference their actual watch history in your reasoning.

5. If they drop something, note what they didn't like and update recommendations accordingly.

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

function buildRecommendationsPrompt(tasteProfile: string, history: WatchHistoryRow[]): string {
	const historyText = history.length
		? history.map(h => `- ${h.title} (${h.media_type}, ${h.status})`).join('\n')
		: 'No history yet.';

	return `You are MediaWatchHelper. Based on this user's taste profile and watch history, generate 4 personalized recommendations.

Taste profile:
${tasteProfile || 'No profile yet.'}

Watch history:
${historyText}

Return ONLY a JSON array:
[{"title": "...", "media_type": "movie|tv", "reason": "...specific personal reason..."}]`;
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
			if (parsed.intent === 'log' || parsed.intent === 'recommend') {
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

	// 1. Load taste profile + recent history
	const tasteProfile = (await env.TASTE_KV.get('taste_profile')) ?? '';
	const { results: historyRows } = await env.DB.prepare(
		'SELECT * FROM watch_history ORDER BY logged_at DESC LIMIT 10'
	).all<WatchHistoryRow>();

	// 2. Build messages for AI
	const systemPrompt = buildChatSystemPrompt(tasteProfile, historyRows ?? []);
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

		// Deduplicate: if the same title + status was logged in the last hour, skip the insert
		// and return the existing row. This prevents the AI re-logging on every mention.
		const recentDuplicate = await env.DB.prepare(
			`SELECT * FROM watch_history
			 WHERE title = ? AND status = ?
			 AND logged_at > datetime('now', '-1 hour')
			 ORDER BY logged_at DESC LIMIT 1`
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

		// Save to D1
		const { meta } = await env.DB.prepare(
			`INSERT INTO watch_history (title, media_type, status, progress, sentiment, user_note,
			 tmdb_id, tmdb_poster_path, tmdb_backdrop_path, tmdb_genres, tmdb_rating, tmdb_year)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		).bind(
			logIntent.title,
			mediaType,
			logIntent.status,
			logIntent.progress ?? null,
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

	// 6. General chat
	return Response.json({ message: rawAiText, action: 'chat' });
}

async function handleGetHistory(_req: Request, env: Env): Promise<Response> {
	const { results } = await env.DB.prepare(
		'SELECT * FROM watch_history ORDER BY logged_at DESC LIMIT 20'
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

async function handleGetProfile(_req: Request, env: Env): Promise<Response> {
	const profile = (await env.TASTE_KV.get('taste_profile')) ?? '';
	return Response.json({ profile });
}

async function handleGetRecommendations(_req: Request, env: Env): Promise<Response> {
	const tasteProfile = (await env.TASTE_KV.get('taste_profile')) ?? '';
	const { results: historyRows } = await env.DB.prepare(
		'SELECT * FROM watch_history ORDER BY logged_at DESC LIMIT 20'
	).all<WatchHistoryRow>();

	const prompt = buildRecommendationsPrompt(tasteProfile, historyRows ?? []);
	let parsed: Array<{ title: string; media_type: string; reason: string }> = [];

	try {
		const raw = await runAi(env.AI, [{ role: 'user', content: prompt }]);
		const match = raw.match(/\[[\s\S]*\]/);
		if (match) parsed = JSON.parse(match[0]);
	} catch (err) {
		console.error('[recommendations] AI call failed:', err);
		return jsonError('AI service unavailable', 503);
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
		'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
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

			return new Response('Not found', { status: 404 });
		} catch (err) {
			console.error(err);
			return withCors(jsonError('Internal server error', 500));
		}
	},
};

