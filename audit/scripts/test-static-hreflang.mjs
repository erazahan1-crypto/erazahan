import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { staticPageAlternates } from '../../src/lib/content-source/published-seo.mjs';

const on = { PUBLIC_ALLOW_INDEXING: 'true', PUBLIC_ALLOW_LOCALIZED_INDEXING: 'true' };
const off = { PUBLIC_ALLOW_INDEXING: 'true', PUBLIC_ALLOW_LOCALIZED_INDEXING: 'false' };
const opts = { indexingConfig: on, availability: () => true, staticPage: () => ({}) };
for (const type of ['home', 'about']) {
  const expected = [{ locale: 'hy', path: type === 'home' ? '/' : '/about/' }, { locale: 'ru', path: type === 'home' ? '/ru/' : '/ru/o-proekte/' }, { locale: 'en', path: type === 'home' ? '/en/' : '/en/about/' }];
  for (const locale of ['hy', 'ru', 'en']) assert.deepEqual(staticPageAlternates(type, locale, opts), expected);
  for (const locale of ['hy', 'ru', 'en']) assert.deepEqual(staticPageAlternates(type, locale, { ...opts, indexingConfig: off }), []);
  const empty = { ...opts, availability: (locale) => locale !== 'ru' };
  assert.deepEqual(staticPageAlternates(type, 'ru', empty), []);
  assert.deepEqual(staticPageAlternates(type, 'hy', empty), expected.filter((item) => item.locale !== 'ru'));
  const emptyEn = { ...opts, availability: (locale) => locale !== 'en' };
  assert.deepEqual(staticPageAlternates(type, 'en', emptyEn), []);
  assert.deepEqual(staticPageAlternates(type, 'ru', emptyEn), expected.filter((item) => item.locale !== 'en'));
  assert.deepEqual(staticPageAlternates(type, 'en', { ...opts, availability: () => false }), []);
  if (type === 'about') assert.deepEqual(staticPageAlternates(type, 'ru', { ...opts, staticPage: (locale) => locale !== 'ru' }), []);
}

const config = { PUBLIC_ALLOW_INDEXING: process.env.PUBLIC_ALLOW_INDEXING, PUBLIC_ALLOW_LOCALIZED_INDEXING: process.env.PUBLIC_ALLOW_LOCALIZED_INDEXING };
for (const type of ['home', 'about']) {
  for (const locale of ['hy', 'ru', 'en']) {
    const path = type === 'home' ? (locale === 'hy' ? '/' : `/${locale}/`) : ({ hy: '/about/', ru: '/ru/o-proekte/', en: '/en/about/' })[locale];
    const html = readFileSync(join('dist', path, 'index.html'), 'utf8');
    const actual = [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map((match) => {
      const url = new URL(match[2]);
      assert.equal(url.origin, 'https://erazahan.info');
      return { locale: match[1], path: url.pathname };
    });
    const expected = staticPageAlternates(type, locale, { ...opts, indexingConfig: config });
    assert.deepEqual(actual, expected, `${type}/${locale} cluster`);
    assert.equal(new Set(actual.map((entry) => entry.locale)).size, actual.length);
    for (const item of actual) assert.ok(existsSync(join('dist', item.path, 'index.html')), `${item.path} exists`);
  }
}
console.log('STATIC HREFLANG PASS');
