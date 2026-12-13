import {
  engagementMessage,
  ENGAGEMENT_PARENT_FILTER,
  findEngageableDream,
  parseEngagementLocale,
} from '../_lib/dream-engagement.ts';
import { TURNSTILE_ACTIONS, turnstileFailureStatus, turnstileMessage, verifyTurnstile, type TurnstileEnv } from '../_lib/turnstile.ts';

interface D1Statement {
  bind(...values: (string | number | null)[]): D1Statement;
  all<T>(): Promise<{ results: T[] }>;
  first<T>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

interface Env extends TurnstileEnv {
  DREAMS_DB: { prepare(query: string): D1Statement };
  DREAM_PUBLICATION_LOCALIZED_ENABLED?: string;
}

interface Context {
  request: Request;
  env: Env;
}

interface PublicComment {
  name: string | null;
  comment_text: string;
  created_at: string;
}

const ID_PATTERN = /^[a-zA-Z0-9-]{1,100}$/;
const RAW_HTML = /<\/?[a-z][^>]*>/i;
const MAX_BODY_BYTES = 5_000;
const MIN_COMMENT_LENGTH = 3;
const MAX_COMMENT_LENGTH = 2_000;
const MAX_NAME_LENGTH = 80;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export async function onRequestGet({ request, env }: Context): Promise<Response> {
  const url = new URL(request.url);
  const locale = parseEngagementLocale(url.searchParams.get('locale'));
  if (!locale) return json({ ok: false, error: engagementMessage('hy', 'not_found') }, 404);
  const dreamId = url.searchParams.get('dream_id')?.trim() || '';
  if (!ID_PATTERN.test(dreamId)) return json({ ok: false, error: engagementMessage(locale, 'invalid_id') }, 400);

  try {
    if (!(await findEngageableDream(env.DREAMS_DB, dreamId, locale, env.DREAM_PUBLICATION_LOCALIZED_ENABLED))) {
      return json({ ok: false, error: engagementMessage(locale, 'not_found') }, 404);
    }
    const { results } = await env.DREAMS_DB
      .prepare("SELECT name, comment_text, created_at FROM dream_comments WHERE dream_id = ? AND status = 'approved' ORDER BY created_at ASC")
      .bind(dreamId)
      .all<PublicComment>();
    return json({ ok: true, comments: results, count: results.length });
  } catch {
    console.error('dream comments: query failed');
    return json({ ok: false, error: engagementMessage(locale, 'comments_load_failed') }, 503);
  }
}

export async function onRequestPost({ request, env }: Context): Promise<Response> {
  const requestUrl = new URL(request.url);
  if (request.headers.get('origin') !== requestUrl.origin) {
    return json({ ok: false, error: engagementMessage('hy', 'origin_denied') }, 403);
  }
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return json({ ok: false, error: engagementMessage('hy', 'json_required') }, 415);
  }
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_BODY_BYTES) return json({ ok: false, error: engagementMessage('hy', 'too_large') }, 413);

  let body: { dream_id?: unknown; name?: unknown; comment_text?: unknown; website?: unknown; locale?: unknown; turnstile_token?: unknown };
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
      return json({ ok: false, error: engagementMessage('hy', 'too_large') }, 413);
    }
    body = JSON.parse(rawBody);
  } catch {
    return json({ ok: false, error: engagementMessage('hy', 'bad_request') }, 400);
  }

  const dreamId = typeof body.dream_id === 'string' ? body.dream_id.trim() : '';
  const locale = parseEngagementLocale(typeof body.locale === 'string' ? body.locale : '');
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const commentText = typeof body.comment_text === 'string' ? body.comment_text.trim() : '';
  const honeypot = typeof body.website === 'string' ? body.website.trim() : '';
  if (!ID_PATTERN.test(dreamId)) return json({ ok: false, error: engagementMessage('hy', 'invalid_id') }, 400);
  if (!locale) return json({ ok: false, error: engagementMessage('hy', 'not_found') }, 404);
  if (honeypot) return json({ ok: true, submitted: true });
  if (name.length > MAX_NAME_LENGTH) return json({ ok: false, error: engagementMessage(locale, 'name_too_long') }, 400);
  if (commentText.length < MIN_COMMENT_LENGTH) return json({ ok: false, error: engagementMessage(locale, 'comment_too_short') }, 400);
  if (commentText.length > MAX_COMMENT_LENGTH) return json({ ok: false, error: engagementMessage(locale, 'comment_too_long') }, 400);
  if (RAW_HTML.test(name) || RAW_HTML.test(commentText)) return json({ ok: false, error: engagementMessage(locale, 'html_not_allowed') }, 400);

  try {
    // Fast fail (covers the runtime activation guard); the INSERT below re-checks
    // the parent publication predicate atomically for concurrent withdrawals.
    if (!(await findEngageableDream(env.DREAMS_DB, dreamId, locale, env.DREAM_PUBLICATION_LOCALIZED_ENABLED))) {
      return json({ ok: false, error: engagementMessage(locale, 'not_found') }, 404);
    }

    // RU/EN comments require a valid Turnstile token (server-side Siteverify).
    // The publication check above already returns 404 for unpublished records,
    // so HY comments stay untouched and a challenge is only required on a real,
    // published localized answer.
    if (locale !== 'hy') {
      const token = typeof body.turnstile_token === 'string' ? body.turnstile_token : '';
      const verification = await verifyTurnstile(env, token, TURNSTILE_ACTIONS.comment);
      if (!verification.ok) {
        return json({ ok: false, error: turnstileMessage(locale, verification.reason) }, turnstileFailureStatus(verification.reason));
      }
    }

    const now = new Date().toISOString();
    // The parent publication predicate is evaluated inside the INSERT so a
    // record withdrawn concurrently (or never publishable for this locale)
    // rejects the write atomically instead of accepting a comment for a hidden page.
    const inserted = await env.DREAMS_DB
      .prepare(`INSERT INTO dream_comments (id, dream_id, name, comment_text, status, created_at, updated_at)
        SELECT ?, ?, ?, ?, 'pending', ?, ?
        WHERE EXISTS (SELECT 1 FROM dream_submissions WHERE id = ? AND ${ENGAGEMENT_PARENT_FILTER})`)
      .bind(crypto.randomUUID(), dreamId, name || null, commentText, now, now, dreamId, locale)
      .run();
    if (!Number(inserted.meta?.changes)) {
      return json({ ok: false, error: engagementMessage(locale, 'not_found') }, 404);
    }
    return json({ ok: true, submitted: true }, 201);
  } catch {
    console.error('dream comments: insert failed');
    return json({ ok: false, error: engagementMessage(locale, 'comment_submit_failed') }, 503);
  }
}
