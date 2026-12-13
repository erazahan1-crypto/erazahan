// Single source of truth for localized (RU/EN) public dream answer routing and
// the publication eligibility predicate. Every public reader — detail page,
// public list API and the admin email/resend chain — shares this predicate so a
// page can never be reachable by one surface and hidden by another.

export type DreamAnswerLocale = 'hy' | 'ru' | 'en';

export const HY_DREAM_ANSWER_PATH = '/chgtnvac-erazner/';
export const LOCALIZED_DREAM_ANSWER_PATHS: Readonly<Record<'ru' | 'en', string>> = Object.freeze({
  ru: '/ru/otpravit-son/',
  en: '/en/submit-dream/',
});

const SAFE_DREAM_ID = /^[a-zA-Z0-9-]{1,100}$/;

export function isLocalizedDreamPublicationEnabled(value?: string): boolean {
  return value?.trim().toLowerCase() === 'true';
}

export function localizedDreamAnswerPath(locale: 'ru' | 'en', dreamId: string): string {
  if (!SAFE_DREAM_ID.test(dreamId)) return `${LOCALIZED_DREAM_ANSWER_PATHS[locale]}`;
  return `${LOCALIZED_DREAM_ANSWER_PATHS[locale]}${encodeURIComponent(dreamId)}/`;
}

export interface D1Statement {
  bind(...values: (string | number | null)[]): D1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface D1Database {
  prepare(query: string): D1Statement;
}

export interface LocalizedPublicDreamRecord {
  id: string;
  name: string | null;
  // `dream_text` is always the redacted public snapshot (public_dream_text).
  // The original confidential text is never selected or returned.
  dream_text: string;
  answer_text: string;
  created_at: string;
  answered_at: string | null;
  updated_at: string;
}

// A RU/EN answer is public only when ALL of the following hold. The original
// `dream_text` is intentionally NOT used as a fallback: the public snapshot
// (`public_dream_text`) must exist and be non-empty.
const LOCALIZED_PUBLIC_FILTER = `
  status = 'answered'
  AND locale = ?
  AND answered_at IS NOT NULL
  AND publication_consent_at IS NOT NULL
  AND publication_consent_version IS NOT NULL
  AND publication_consent_revoked_at IS NULL
  AND public_dream_text IS NOT NULL
  AND TRIM(public_dream_text) <> ''
  AND answer_text IS NOT NULL
  AND TRIM(answer_text) <> ''
`;

const LOCALIZED_PUBLIC_SELECT = `
  SELECT id, name, public_dream_text AS dream_text, answer_text, created_at, answered_at, updated_at
  FROM dream_submissions
`;

export function findLocalizedPublicDream(
  db: D1Database,
  id: string,
  locale: 'ru' | 'en',
): Promise<LocalizedPublicDreamRecord | null> {
  return db
    .prepare(`${LOCALIZED_PUBLIC_SELECT} WHERE id = ? AND ${LOCALIZED_PUBLIC_FILTER} LIMIT 1`)
    .bind(id, locale)
    .first<LocalizedPublicDreamRecord>();
}

export function listLocalizedPublicDreams(
  db: D1Database,
  locale: 'ru' | 'en',
  limit: number,
): Promise<{ results: LocalizedPublicDreamRecord[] }> {
  return db
    .prepare(`${LOCALIZED_PUBLIC_SELECT} WHERE ${LOCALIZED_PUBLIC_FILTER} ORDER BY COALESCE(answered_at, updated_at, created_at) DESC, id DESC LIMIT ?`)
    .bind(locale, limit)
    .all<LocalizedPublicDreamRecord>();
}

// Legacy HY public eligibility, kept byte-for-byte compatible with the original
// public comment/reaction predicate: answered status, not withdrawn, non-empty
// answer. No answered_at/consent requirement for legacy HY rows.
export const HY_PUBLIC_DREAM_FILTER = `
  status = 'answered'
  AND locale = 'hy'
  AND publication_consent_revoked_at IS NULL
  AND answer_text IS NOT NULL
  AND TRIM(answer_text) <> ''
`;

// Single SQL predicate shared by the public engagement surface (comments and
// reactions). Binding `locale` selects the branch: legacy HY requires only
// answered+not-withdrawn+non-empty answer, while RU/EN additionally require the
// full localized publication predicate. The write path evaluates this predicate
// inside the INSERT itself, so a concurrently withdrawn record never accepts new
// engagement.
export const ENGAGEMENT_PARENT_FILTER = `
  status = 'answered'
  AND locale = ?
  AND publication_consent_revoked_at IS NULL
  AND answer_text IS NOT NULL
  AND TRIM(answer_text) <> ''
  AND (
    locale = 'hy'
    OR (
      publication_consent_at IS NOT NULL
      AND publication_consent_version IS NOT NULL
      AND answered_at IS NOT NULL
      AND public_dream_text IS NOT NULL
      AND TRIM(public_dream_text) <> ''
    )
  )
`;

export function findHyPublicDream(db: D1Database, id: string): Promise<{ id: string } | null> {
  return db
    .prepare(`SELECT id FROM dream_submissions WHERE id = ? AND ${HY_PUBLIC_DREAM_FILTER} LIMIT 1`)
    .bind(id)
    .first<{ id: string }>();
}

export function findPublicDreamForLocale(
  db: D1Database,
  id: string,
  locale: 'hy' | 'ru' | 'en',
  enabled?: string,
): Promise<{ id: string } | null> {
  if (locale === 'hy') return findHyPublicDream(db, id);
  if (!isLocalizedDreamPublicationEnabled(enabled)) return Promise.resolve(null);
  return findLocalizedPublicDream(db, id, locale);
}

