import { dreamSubmissionMessage, isLocalizedDreamSubmissionEnabled, parseDreamSubmissionLocale } from '../_lib/dream-submission-locale.ts';
import { PUBLICATION_NOTICE_VERSION } from '../../src/lib/publication-notice.mjs';
import { TURNSTILE_ACTIONS, turnstileFailureStatus, turnstileMessage, verifyTurnstile, type TurnstileEnv } from '../_lib/turnstile.ts';

interface D1Statement {
  bind(...values: (string | null)[]): D1Statement;
  run(): Promise<unknown>;
}

interface D1Database {
  prepare(query: string): D1Statement;
}

interface Env extends TurnstileEnv {
  DREAMS_DB: D1Database;
  DREAM_SUBMISSIONS_LOCALIZED_ENABLED?: string;
  DREAM_SUBMISSIONS_LOCAL_DEVELOPMENT_ENABLED?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
}

const MAX_REQUEST_BYTES = 64 * 1024;
const FORM_CONTENT_TYPES = ['multipart/form-data', 'application/x-www-form-urlencoded'];

export async function onRequest(context: PagesContext): Promise<Response> {
  if (context.request.method !== 'POST') return json({ ok: false, error: dreamSubmissionMessage('hy', 'method_not_allowed') }, 405, { allow: 'POST' });
  return onRequestPost(context);
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  if (!isAllowedOrigin(request, env.DREAM_SUBMISSIONS_LOCAL_DEVELOPMENT_ENABLED)) return json({ ok: false, error: dreamSubmissionMessage('hy', 'origin_not_allowed') }, 403);
  const formResult = await readLimitedFormData(request);
  if (!formResult.ok) return json({ ok: false, error: dreamSubmissionMessage('hy', formResult.error) }, formResult.status);
  const form = formResult.form;
  const name = field(form, 'name');
  const email = field(form, 'email').toLowerCase();
  const dreamText = field(form, 'dream_text');
  const website = field(form, 'website');

  // Silently accept bot submissions so the honeypot cannot be discovered by its response.
  if (website) return json({ ok: true }, 200);

  const localeResult = parseDreamSubmissionLocale(form.get('locale'));
  if (!localeResult.ok) return json({ ok: false, error: dreamSubmissionMessage(localeResult.locale, 'invalid_locale') }, 400);
  const locale = localeResult.locale;

  if (locale !== 'hy' && !isLocalizedDreamSubmissionEnabled(env.DREAM_SUBMISSIONS_LOCALIZED_ENABLED)) {
    return json({ ok: false, error: dreamSubmissionMessage(locale, 'localized_submissions_disabled') }, 403);
  }

  // RU/EN submissions require a valid Turnstile token (server-side Siteverify).
  // HY submissions are untouched and never gated here.
  if (locale !== 'hy') {
    const verification = await verifyTurnstile(env, field(form, 'turnstile_token'), TURNSTILE_ACTIONS.submit);
    if (!verification.ok) {
      return json({ ok: false, error: turnstileMessage(locale, verification.reason) }, turnstileFailureStatus(verification.reason));
    }
  }
  // The hidden field only proves the POST came from the current localized form
  // markup; it is not proof that the visitor actually read the notice. Consent is
  // recorded from the server-side constant, never from the client value.
  if (locale !== 'hy' && field(form, 'publication_notice_version') !== PUBLICATION_NOTICE_VERSION) {
    return json({ ok: false, error: dreamSubmissionMessage(locale, 'notice_required') }, 400);
  }
  if (name.length > 80) {
    return json({ ok: false, error: dreamSubmissionMessage(locale, 'name_too_long') }, 400);
  }

  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return json({ ok: false, error: dreamSubmissionMessage(locale, 'invalid_email') }, 400);
  }

  if (dreamText.length < 20) {
    return json({ ok: false, error: dreamSubmissionMessage(locale, 'dream_too_short') }, 400);
  }

  if (dreamText.length > 5000) {
    return json({ ok: false, error: dreamSubmissionMessage(locale, 'dream_too_long') }, 400);
  }

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  try {
    await env.DREAMS_DB
      .prepare(
        `INSERT INTO dream_submissions
          (id, name, email, dream_text, locale, status, publication_consent_at,
           publication_consent_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
      )
      .bind(
        id, name || null, email, dreamText, locale,
        locale === 'hy' ? null : createdAt,
        locale === 'hy' ? null : PUBLICATION_NOTICE_VERSION,
        createdAt, createdAt,
      )
      .run();
  } catch {
    console.error('dreams: database write failed');
    return json({ ok: false, error: dreamSubmissionMessage(locale, 'database_unavailable') }, 503);
  }

  return locale === 'hy' ? json({ ok: true }, 200) : json({ ok: true, message: dreamSubmissionMessage(locale, 'submitted') }, 200);
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const field = (form: FormData, key: string): string => {
  const value = form.get(key);
  return typeof value === 'string' ? value.trim() : '';
};

function isAllowedOrigin(request: Request, localDevelopmentEnabled?: string): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    if (originUrl.origin === 'https://erazahan.info' || originUrl.origin === 'https://www.erazahan.info') return true;
    const requestUrl = new URL(request.url);
    const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
    if (
      localDevelopmentEnabled?.trim().toLowerCase() === 'true'
      && originUrl.protocol === 'http:'
      && localHosts.has(originUrl.hostname)
      && requestUrl.protocol === 'http:'
      && localHosts.has(requestUrl.hostname)
      && originUrl.origin === requestUrl.origin
    ) return true;
    return false;
  } catch {
    return false;
  }
}

async function readLimitedFormData(request: Request): Promise<
  | { ok: true; form: FormData }
  | { ok: false; error: 'malformed_request' | 'unsupported_content_type' | 'request_too_large'; status: 400 | 413 | 415 }
> {
  const contentType = request.headers.get('content-type') || '';
  const mediaType = contentType.split(';', 1)[0].trim().toLowerCase();
  if (!FORM_CONTENT_TYPES.includes(mediaType)) return { ok: false, error: 'unsupported_content_type', status: 415 };
  const declaredLength = request.headers.get('content-length');
  if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_REQUEST_BYTES)) return { ok: false, error: 'request_too_large', status: 413 };
  if (!request.body) return { ok: false, error: 'malformed_request', status: 400 };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel();
        return { ok: false, error: 'request_too_large', status: 413 };
      }
      chunks.push(value);
    }
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    const parsed = new Request(request.url, { method: 'POST', headers: { 'content-type': contentType }, body });
    return { ok: true, form: await parsed.formData() };
  } catch {
    return { ok: false, error: 'malformed_request', status: 400 };
  } finally {
    reader.releaseLock();
  }
}

const json = (body: unknown, status: number, extraHeaders: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
