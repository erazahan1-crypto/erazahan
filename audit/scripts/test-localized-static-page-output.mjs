import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isLocalizedPageIndexable, localizedPageRobots } from '../../src/lib/indexing-policy.mjs';
import { loadPublishedLocaleAvailability } from '../../src/lib/content-source/published-locale-availability.mjs';
import { staticLanguageLinks } from '../../src/lib/content-source/language-navigation.mjs';
import { withoutVerifiedLanguageSwitcher } from './language-switcher-assertions.mjs';

const read = (file) => readFileSync(file, 'utf8');
const indexingConfig = Object.freeze({
  PUBLIC_ALLOW_INDEXING: process.env.PUBLIC_ALLOW_INDEXING ?? 'false',
  PUBLIC_ALLOW_LOCALIZED_INDEXING: process.env.PUBLIC_ALLOW_LOCALIZED_INDEXING ?? 'false',
});
const pages = [
  {
    locale: 'ru', file: 'dist/ru/o-proekte/index.html', path: '/ru/o-proekte/', lang: 'ru', ogLocale: 'ru_RU',
    title: 'О проекте Erazahan', description: 'О проекте Erazahan, истории источника и принципах сохранения традиционных толкований снов.',
    home: 'Главная', crumb: 'О проекте', footer: 'О проекте', marker: 'Источники книги',
  },
  {
    locale: 'en', file: 'dist/en/about/index.html', path: '/en/about/', lang: 'en', ogLocale: 'en_US',
    title: 'About Erazahan', description: 'About Erazahan, its historical source, and the principles used to preserve traditional dream interpretations.',
    home: 'Home', crumb: 'About', footer: 'About', marker: 'The book\'s sources',
  },
];

for (const page of pages) {
  const html = read(page.file);
  assert.match(html, new RegExp(`<html lang="${page.lang}">`));
  assert.match(html, new RegExp(`<title>${page.title}</title>`));
  assert.match(html, new RegExp(`<meta name="description" content="${page.description}">`));
  assert.match(html, new RegExp(`<link rel="canonical" href="https://erazahan\\.info${page.path}">`));
  const hasPublishedContent = loadPublishedLocaleAvailability(page.locale).available;
  const robots = localizedPageRobots(page.locale, 'about', { hasPublishedContent, indexingConfig });
  if (robots === null) assert.doesNotMatch(html, /<meta name="robots" content=/, `${page.locale} indexable About has no robots directive`);
  else assert.match(html, new RegExp(`<meta name="robots" content="${robots}">`));
  assert.match(html, new RegExp(`<meta property="og:locale" content="${page.ogLocale}">`));
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1, `${page.locale} has exactly one H1`);
  assert.ok(html.includes(`href="/${page.locale}/"`));
  assert.ok(html.includes(page.home));
  assert.ok(html.includes(page.crumb));
  assert.ok(html.includes(page.marker));
  assert.ok(html.includes(`href="${page.path}"`), `${page.locale} footer exposes About`);
  const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  assert.equal(header.includes(`href="${page.path}"`), false, `${page.locale} header excludes About`);
  const isolatedHtml = withoutVerifiedLanguageSwitcher(html, page.locale, staticLanguageLinks('about'));
  for (const forbidden of ['application/ld+json', 'SearchAction', 'https://erazahan.info/search?q={search_term_string}', 'href="/about/"', 'href="/erazahan-online/"']) {
    assert.equal(isolatedHtml.includes(forbidden), false, `${page.locale} excludes ${forbidden}`);
  }
  assert.throws(() => assert.equal(withoutVerifiedLanguageSwitcher(html + '<a href="/about/">bad</a>', page.locale, staticLanguageLinks('about')).includes('href="/about/"'), false));
  assert.throws(() => withoutVerifiedLanguageSwitcher(html.replace('href="/about/" lang="hy"', 'href="/wrong/" lang="hy"'), page.locale, staticLanguageLinks('about')));
  assert.match(read('dist/about/index.html'), /<link rel="canonical" href="https:\/\/erazahan\.info\/about\/">/);
}

for (const [locale, slug] of [['ru', 'o-proekte'], ['en', 'about']]) {
  const searchEntries = JSON.parse(read(`dist/${locale}/search-index.json`));
  assert.equal(searchEntries.some((entry) => entry.slug === slug), false, `${locale} static About is absent from its search index`);
  const hasPublishedContent = loadPublishedLocaleAvailability(locale).available;
  const expectedInSitemap = isLocalizedPageIndexable(locale, 'about', { hasPublishedContent, indexingConfig });
  assert.equal(read(`dist/sitemap-${locale}.xml`).includes(`<loc>https://erazahan.info/${locale}/${slug}/</loc>`), expectedInSitemap, `${locale} About sitemap eligibility follows the route-aware policy`);
}

const hyAbout = read('dist/about/index.html');
assert.match(hyAbout, /<title>Մեր Մասին<\/title>/);
assert.match(hyAbout, /About the Project: How Erazahan\.info Was Created/);
console.log('LOCALIZED STATIC PAGE OUTPUT PASS');
