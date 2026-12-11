import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { localeHomeProjection, localeHomeCount } from '../../src/lib/content-source/locale-home.mjs';
import { scanContentStore } from '../../src/lib/content-source/multilingual-store.mjs';
import { loadLocalizedRenderContext } from '../../src/lib/content-source/localized-render-context.mjs';
import { renderLocalizedContent } from '../../src/lib/localized-content-pipeline.mjs';

const repository = scanContentStore('src/data/content/dreams');
for (const locale of ['ru', 'en']) {
  const records = repository.records.filter((record) => record.locales[locale]?.published);
  assert.ok(records.length >= 25);
  for (const count of [0, 1, 5, 25, ...(records.length > 25 ? [26] : [])]) {
    const projection = localeHomeProjection({ records: records.slice(0, count) }, locale);
    assert.equal(projection.count, count);
    assert.equal(projection.cards.length, Math.min(6, count));
    assert.equal(projection.articles.length, Math.min(8, count));
    assert.equal(projection.letters.length, locale === 'ru' ? 33 : 26);
    assert.deepEqual(projection, localeHomeProjection({ records: [...records.slice(0, count)].reverse() }, locale));
  }
  const draftOnly = structuredClone(records[0]);
  const snapshot = draftOnly.locales[locale].published;
  const { version, published_at, ...draft } = snapshot;
  draftOnly.locales[locale].draft = { ...draft, title: 'SECRET DRAFT TITLE' };
  draftOnly.locales[locale].published = null;
  assert.equal(localeHomeProjection({ records: [draftOnly] }, locale).count, 0);
  const both = structuredClone(records[0]);
  both.locales[locale].draft = { ...draft, title: 'SECRET DRAFT TITLE' };
  assert.equal(JSON.stringify(localeHomeProjection({ records: [both] }, locale)).includes('SECRET DRAFT'), false);
  const imageIds = new Set(records.slice(3, 10).map((record) => record.content_id));
  const ranked = localeHomeProjection({ records: records.slice(0, 10) }, locale, { imageForEntry: (entry) => imageIds.has(entry.content_id) ? 'image' : null });
  assert.equal(ranked.cards.length, 6);
  assert.ok(ranked.cards.every((entry) => imageIds.has(entry.content_id)), 'image-bearing articles take precedence');
  const context = loadLocalizedRenderContext();
  const withImages = localeHomeProjection(repository, locale, { imageForEntry: (entry) => renderLocalizedContent({ content: entry.published.content, imageAlts: entry.published.image_alts, locale, currentContentId: entry.content_id, ...context }).match(/<img\b[^>]*\bsrc="[^"]+"[^>]*>/i)?.[0] ?? null });
  const home = localeHomeProjection(repository, locale);
  const html = readFileSync(join('dist', locale, 'index.html'), 'utf8');
  assert.equal(html.includes('data-published-count='), false);
  assert.ok(html.includes(locale === 'ru' ? 'Сонник регулярно пополняется' : 'New dream meanings added regularly'));
  for (const entry of [...withImages.cards, ...home.articles]) {
    assert.ok(html.includes(`href="${entry.path}"`));
    assert.ok(existsSync(join('dist', entry.path, 'index.html')));
  }
  const alphabetHeading = locale === 'ru' ? 'Сонник по алфавиту' : 'A–Z Dream Dictionary';
  const symbolHeading = locale === 'ru' ? 'Символы сновидений' : 'Dream Symbols';
  const heroSearch = html.indexOf(`<form action="/${locale}/search/"`, html.indexOf('data-locale-home='));
  assert.ok(heroSearch >= 0 && html.indexOf(alphabetHeading) > heroSearch && html.indexOf(alphabetHeading) < html.indexOf(symbolHeading));
  const alphabetHtml = html.slice(html.indexOf(alphabetHeading), html.indexOf('</section>', html.indexOf(alphabetHeading)));
  assert.equal((alphabetHtml.match(/<a\b/g) ?? []).length, home.letters.filter((letter) => letter.route).length);
  assert.equal((alphabetHtml.match(/<span\b/g) ?? []).length, home.letters.filter((letter) => !letter.route).length);
  assert.ok(html.includes(locale === 'ru' ? '>Ё</' : '>Z</'));
  for (const letter of home.letters) if (letter.route) {
    assert.ok(existsSync(join('dist', locale, 'letter', letter.route, 'index.html')));
    assert.ok(html.includes(`href="/${locale}/letter/${letter.route}/"`));
  }
  assert.equal(html.includes('SECRET DRAFT TITLE'), false);
}
for (const [n, word] of [[0, 'толкований'], [1, 'толкование'], [2, 'толкования'], [5, 'толкований'], [11, 'толкований'], [21, 'толкование'], [25, 'толкований']]) assert.equal(localeHomeCount('ru', n), `${n} ${word}`);
assert.equal(localeHomeCount('en', 1), '1 dream meaning');
assert.equal(localeHomeCount('en', 0), '0 dream meanings');
console.log('LOCALE HOME PASS');
