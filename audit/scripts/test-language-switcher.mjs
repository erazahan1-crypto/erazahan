import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { staticLanguageLinks } from '../../src/lib/content-source/language-navigation.mjs';
import { buildPublishedSeoContext } from '../../src/lib/content-source/published-seo.mjs';
import { scanContentStore } from '../../src/lib/content-source/multilingual-store.mjs';
import { listPublishedLocaleEntries } from '../../src/lib/content-source/published-content.mjs';

const repo = scanContentStore('src/data/content/dreams');
const htmlAt = (path) => readFileSync(join('dist', path, 'index.html'), 'utf8');
function check(path, current, links) {
  const html = htmlAt(path);
  const nav = html.match(/<nav[^>]*data-language-switcher[^>]*>([^]*?)<\/nav>/)?.[1];
  if (links.length < 2) { assert.equal(nav, undefined, path); return; }
  assert.ok(nav, path);
  assert.match(nav, /aria-current="page"/);
  assert.equal((nav.match(/aria-current="page"/g) ?? []).length, 1);
  for (const link of links) {
    if (link.locale !== current) assert.ok(nav.includes(`href="${link.path}"`), `${path} links to ${link.path}`);
    assert.ok(existsSync(join('dist', link.path, 'index.html')), `${link.path} exists`);
  }
  assert.equal((nav.match(/<a /g) ?? []).length, links.length - 1);
}
for (const locale of ['hy', 'ru', 'en']) {
  for (const entry of listPublishedLocaleEntries(repo, locale)) {
    const seo = buildPublishedSeoContext(repo, entry.content_id, locale);
    check(entry.path, locale, seo.language_links);
  }
  for (const type of ['home', 'about']) {
    const links = staticLanguageLinks(type);
    const current = links.find((item) => item.locale === locale);
    if (current) check(current.path, locale, links);
  }
  const search = locale === 'hy' ? '/search/' : `/${locale}/search/`;
  assert.doesNotMatch(htmlAt(search), /data-language-switcher/);
}
for (const locale of ['ru', 'en']) {
  assert.doesNotMatch(htmlAt(`/${locale}/letter/`), /data-language-switcher/);
}
assert.deepEqual(staticLanguageLinks('home', { availability: () => false }), [{ locale: 'hy', path: '/' }]);
assert.deepEqual(staticLanguageLinks('about', { availability: () => true, staticPage: (locale) => locale === 'en' }), [{ locale: 'hy', path: '/about/' }, { locale: 'en', path: '/en/about/' }]);
console.log('LANGUAGE SWITCHER PASS');
