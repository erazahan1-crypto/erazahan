import {
  HOMEPAGE_FEATURED_LIMIT,
  selectHomepageFeaturedDreams,
} from '../_lib/featured-dreams.ts';
import type { FeaturedDreamRecord } from '../_lib/featured-dreams.ts';
import {
  isLocalizedDreamPublicationEnabled,
  listLocalizedPublicDreams,
} from '../_lib/dream-publication-policy.ts';

interface D1Statement {
  bind(...values: (string | number)[]): D1Statement;
  all<T>(): Promise<{ results: T[] }>;
}

interface D1Database {
  prepare(query: string): D1Statement;
}

interface Env {
  DREAMS_DB: D1Database;
  DREAM_PUBLICATION_LOCALIZED_ENABLED?: string;
}

interface Context {
  request: Request;
  env: Env;
}

interface PublishedDream {
  id: string;
  name: string | null;
  dream_text: string;
  answer_text: string;
  created_at: string;
  answered_at: string | null;
  updated_at: string;
  status: string;
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });

export async function onRequestGet({ request, env }: Context): Promise<Response> {
  const url = new URL(request.url);
  const requestedLocale = url.searchParams.get('locale');
  if (requestedLocale && !['hy', 'ru', 'en'].includes(requestedLocale)) {
    return jsonResponse({ ok: false, error: 'Երազը չի գտնվել։' }, 404);
  }
  const locale: 'hy' | 'ru' | 'en' = requestedLocale === 'ru' || requestedLocale === 'en' ? requestedLocale : 'hy';
  if (locale !== 'hy' && !isLocalizedDreamPublicationEnabled(env.DREAM_PUBLICATION_LOCALIZED_ENABLED)) {
    return jsonResponse({ ok: false, error: 'Երազը չի գտնվել։' }, 404);
  }
  const isHomepageRequest = url.searchParams.get('featured') === 'home';

  try {
    if (isHomepageRequest) {
      if (locale !== 'hy') return jsonResponse({ ok: false, error: 'Երազը չի գտնվել։' }, 404);
      const { results } = await env.DREAMS_DB.prepare(
        `SELECT id, COALESCE(NULLIF(TRIM(public_dream_text), ''), dream_text) AS dream_text, answer_text, created_at, answered_at, updated_at,
                status, featured_home
         FROM dream_submissions
         WHERE featured_home = 1
           AND status = 'answered'
           AND locale = ?
           AND publication_consent_revoked_at IS NULL
           AND answer_text IS NOT NULL
           AND TRIM(answer_text) <> ''
         ORDER BY COALESCE(answered_at, updated_at, created_at) DESC, id DESC
         LIMIT ?`,
      ).bind('hy', HOMEPAGE_FEATURED_LIMIT).all<FeaturedDreamRecord>();

      return jsonResponse({ ok: true, dreams: selectHomepageFeaturedDreams(results) });
    }

    if (locale === 'hy') {
      const { results } = await env.DREAMS_DB.prepare(
        `SELECT id, name, COALESCE(NULLIF(TRIM(public_dream_text), ''), dream_text) AS dream_text, answer_text, created_at, answered_at, updated_at, status
         FROM dream_submissions
         WHERE status = 'answered'
           AND locale = ?
           AND publication_consent_revoked_at IS NULL
           AND answer_text IS NOT NULL
           AND TRIM(answer_text) <> ''
         ORDER BY COALESCE(answered_at, updated_at, created_at) DESC
         LIMIT ?`,
      ).bind('hy', 10).all<PublishedDream>();

      return jsonResponse({ ok: true, dreams: results });
    }

    const { results } = await listLocalizedPublicDreams(env.DREAMS_DB, locale, 10);
    return jsonResponse({ ok: true, dreams: results });
  } catch {
    return jsonResponse(
      { ok: false, error: 'Չհաջողվեց բեռնել հրապարակված պատասխանները։' },
      500,
    );
  }
}
