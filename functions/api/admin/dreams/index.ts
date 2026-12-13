import { json } from '../../../_lib/admin-db.ts';
import type { AdminEnv } from '../../../_lib/admin-db.ts';

interface DreamListItem {
  id: string;
  name: string | null;
  dream_excerpt: string;
  locale: 'hy' | 'ru' | 'en';
  status: 'pending' | 'answered' | 'rejected';
  created_at: string;
  updated_at: string;
  publication_consent_at: string | null;
  publication_consent_revoked_at: string | null;
}

interface Context {
  request: Request;
  env: AdminEnv;
}

const STATUSES = new Set(['pending', 'answered', 'rejected']);
const LOCALES = new Set(['hy', 'ru', 'en']);
const PAGE_SIZE = 50;

export async function onRequestGet({ request, env }: Context): Promise<Response> {
  const search = new URL(request.url).searchParams;
  const requestedStatus = search.get('status') ?? 'all';
  const requestedLocale = search.get('locale') ?? 'all';
  const requestedPage = search.get('page') ?? '1';
  if (requestedStatus !== 'all' && !STATUSES.has(requestedStatus)) {
    return json({ ok: false, error: 'Неизвестный фильтр.' }, 400);
  }

  if (requestedLocale !== 'all' && !LOCALES.has(requestedLocale)) {
    return json({ ok: false, error: 'Unknown language filter.' }, 400);
  }
  if (!/^\d+$/.test(requestedPage) || Number(requestedPage) < 1 || Number(requestedPage) > 10_000) {
    return json({ ok: false, error: 'Invalid page.' }, 400);
  }

  const filters: string[] = [];
  const values: string[] = [];
  if (requestedStatus !== 'all') { filters.push('status = ?'); values.push(requestedStatus); }
  if (requestedLocale !== 'all') { filters.push('locale = ?'); values.push(requestedLocale); }
  const filterSql = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const requestedPageNumber = Number(requestedPage);
  const listQuery = `
    SELECT id, name, SUBSTR(dream_text, 1, 240) AS dream_excerpt,
           locale, status, created_at, updated_at,
           publication_consent_at, publication_consent_revoked_at
    FROM dream_submissions
    ${filterSql}
    ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'answered' THEN 1 ELSE 2 END,
             created_at DESC, id DESC
    LIMIT ? OFFSET ?
  `;

  try {
    const countResult = await env.DREAMS_DB
      .prepare(`SELECT COUNT(*) AS total FROM dream_submissions ${filterSql}`)
      .bind(...values)
      .first<{ total: number }>();
    const total = Number(countResult?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(requestedPageNumber, totalPages);
    const result = await env.DREAMS_DB
      .prepare(listQuery)
      .bind(...values, PAGE_SIZE, (page - 1) * PAGE_SIZE)
      .all<DreamListItem>();
    return json({
      ok: true,
      dreams: result.results,
      pagination: { page, page_size: PAGE_SIZE, total, total_pages: totalPages },
    });
  } catch {
    console.error('admin dreams: list query failed');
    return json({ ok: false, error: 'Не удалось загрузить список.' }, 503);
  }
}
