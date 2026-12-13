import { publicPathFor } from '../content-schema/multilingual-contract.mjs';
import { listPublishedLocaleEntries } from './published-content.mjs';

export const DREAM_SYMBOL_LOCALE_INDEX_VERSION = 1;

// Builds a compact published-only map from a HY canonical slug to the published
// localized article paths/titles, joined by content_id. Only Stage 12D published
// snapshots are considered (drafts are never serialized), so no draft, internal,
// or personal data is exposed. Records without a localized publication are simply
// absent, which lets the runtime hide a symbol instead of rendering a broken link.
export function buildDreamSymbolLocaleIndex(repository) {
  const localizedByContentId = new Map();
  for (const locale of ['ru', 'en']) {
    for (const entry of listPublishedLocaleEntries(repository, locale)) {
      const path = publicPathFor(locale, entry.slug);
      if (path !== entry.path) {
        throw new TypeError(`dream symbol locale index path mismatch for ${locale}/${entry.slug}`);
      }
      const row = localizedByContentId.get(entry.content_id) ?? {};
      row[locale] = Object.freeze({ path, title: entry.published.title });
      localizedByContentId.set(entry.content_id, row);
    }
  }

  const hySlugByContentId = new Map();
  for (const entry of listPublishedLocaleEntries(repository, 'hy')) {
    hySlugByContentId.set(entry.content_id, entry.slug);
  }

  const entries = {};
  for (const [contentId, locales] of localizedByContentId) {
    const hySlug = hySlugByContentId.get(contentId);
    if (hySlug) entries[hySlug] = locales;
  }

  return Object.freeze({ schema_version: DREAM_SYMBOL_LOCALE_INDEX_VERSION, entries: Object.freeze(entries) });
}
