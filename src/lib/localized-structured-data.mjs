import { localizedDreamBreadcrumb } from './localized-dream-breadcrumb.mjs';
import { publicPathFor } from './content-schema/multilingual-contract.mjs';

// Accept the published projection used by the route, never the raw document.
export function localizedDreamStructuredData(entry, origin) {
  if (!entry || !['ru', 'en'].includes(entry.locale) || !entry.published ||
      entry.path !== publicPathFor(entry.locale, entry.published.slug) ||
      typeof origin !== 'string' || !/^https:\/\/[^/]+$/u.test(origin)) {
    throw new TypeError('Invalid localized published entry or origin');
  }
  const url = `${origin}${entry.path}`;
  const published = entry.published;
  const article = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    '@id': `${url}#article`,
    headline: published.title,
    inLanguage: entry.locale,
    mainEntityOfPage: url,
    url,
    ...(published.description ? { description: published.description } : {}),
    // published_at is replaced on republication, including provenance-only
    // publication; it is neither a reliable first date nor a content lastmod.
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: localizedDreamBreadcrumb(entry.locale, entry).map((item, index) => ({
      '@type': 'ListItem', position: index + 1, name: item.label,
      item: item.href ? `${origin}${item.href}` : url,
    })),
  };
  return { article, breadcrumb };
}
