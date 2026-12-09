import { SITE } from '../lib/config';
import { scanContentStore } from '../lib/content-source/multilingual-store.mjs';
import { listLocaleSitemapEntries, serializeSitemapXml } from '../lib/content-source/locale-sitemap-xml.mjs';
import { listLocalizedStaticPageSitemapEntries } from '../lib/content-source/localized-static-pages.mjs';

export function GET() {
  const repository = scanContentStore('src/data/content/dreams');
  const entries = listLocaleSitemapEntries(repository, 'en', { localizedStaticEntries: listLocalizedStaticPageSitemapEntries('en') });
  return new Response(serializeSitemapXml(entries, SITE), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}
