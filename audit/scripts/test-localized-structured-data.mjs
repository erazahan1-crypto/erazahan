import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { localizedDreamStructuredData } from '../../src/lib/localized-structured-data.mjs';
import { localizedDreamBreadcrumb } from '../../src/lib/localized-dream-breadcrumb.mjs';
import { firstLocalizedContentImage } from '../../src/lib/localized-content-pipeline.mjs';
import { loadMediaManifest } from '../../src/lib/content-source/media-manifest.mjs';
import { serializeJsonForHtmlScript } from '../../src/lib/json-for-html-script.mjs';
import { scanContentStore } from '../../src/lib/content-source/multilingual-store.mjs';
import { listPublishedLocaleEntries } from '../../src/lib/content-source/published-content.mjs';

const origin = 'https://erazahan.info';
const repository = scanContentStore('src/data/content/dreams');
const mediaIndex = loadMediaManifest();
for (const locale of ['ru', 'en']) {
  const entries = listPublishedLocaleEntries(repository, locale);
  assert.ok(entries.length > 0);
  for (const entry of entries) {
    const image = firstLocalizedContentImage({ content: entry.published.content, mediaIndex });
    const { article, breadcrumb } = localizedDreamStructuredData(entry, origin, { image });
    assert.equal(article.headline, entry.published.title);
    assert.equal(article.inLanguage, locale);
    assert.equal(article.url, `${origin}${entry.path}`);
    assert.equal(article.datePublished, undefined);
    assert.equal(article.description, entry.published.description || undefined);
    assert.equal(article.dateModified, undefined);
    assert.equal(article.author, undefined);
    assert.equal(article.image, image || undefined);
    const visual = localizedDreamBreadcrumb(locale, entry);
    assert.deepEqual(breadcrumb.itemListElement.map(({ position, name, item }) => ({ position, name, item })), visual.map((crumb, i) => ({ position: i + 1, name: crumb.label, item: `${origin}${crumb.href ?? entry.path}` })));
    for (const crumb of visual.filter((item) => item.href)) assert.ok(existsSync(join('dist', crumb.href, 'index.html')), `breadcrumb target ${crumb.href} exists`);
    const html = readFileSync(join('dist', entry.path, 'index.html'), 'utf8');
    const scripts = [...html.matchAll(/<script type="application\/ld\+json">([^]*?)<\/script>/g)].map((match) => JSON.parse(match[1]));
    assert.deepEqual(scripts, [article, breadcrumb]);
  }
}
const entry = { locale: 'ru', path: '/ru/ворона/', published: { slug: 'ворона', title: 'Сон </script> " &', description: 'Описание', alphabet_key: null, published_at: '2026-09-14' }, draft: { title: 'SECRET DRAFT', description: 'SECRET DESCRIPTION', published_at: '2099-01-01' } };
const result = localizedDreamStructuredData(entry, origin);
const serialized = serializeJsonForHtmlScript(result);
assert.ok(!serialized.includes('</script>'));
assert.ok(!serialized.includes('SECRET'));
assert.ok(!serialized.includes('2099'));
assert.deepEqual(JSON.parse(serialized), result);
assert.equal(result.article.url, `${origin}/ru/ворона/`);
for (const timestamp of [undefined, null, 'invalid', '2026-09-14', '2099-01-01']) {
  const varying = structuredClone(entry);
  varying.published.published_at = timestamp;
  varying.published.updated_at = timestamp;
  varying.draft.updated_at = timestamp;
  assert.deepEqual(localizedDreamStructuredData(varying, origin), result, 'publication and draft timestamps do not leak into structured data');
}
assert.throws(() => localizedDreamStructuredData({ ...entry, path: '/ru/другое/' }, origin));
assert.equal(localizedDreamStructuredData(entry, origin, { image: 'https://images.erazahan.info/posts/x.webp' }).article.image, 'https://images.erazahan.info/posts/x.webp');
assert.throws(() => localizedDreamStructuredData(entry, origin, { image: '/relative.png' }));
console.log('LOCALIZED STRUCTURED DATA PASS');
