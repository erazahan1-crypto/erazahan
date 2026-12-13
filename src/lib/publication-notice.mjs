// Single source of truth for the publication-notice version shown on the
// RU/EN submission form and validated by `functions/api/dreams.ts`. The hidden
// field proves only that the POST came from the current form markup — it is NOT
// treated as proof that the visitor actually read the notice. Consent is
// recorded from this server-side constant, never from the client value.
export const PUBLICATION_NOTICE_VERSION = '2026-12-12';
