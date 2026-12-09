import assert from 'node:assert/strict';
import { isLocaleIndexingAllowed, isLocalizedPageIndexable, localizedPageRobots } from '../../src/lib/indexing-policy.mjs';

const disabled = { PUBLIC_ALLOW_INDEXING: 'false', PUBLIC_ALLOW_LOCALIZED_INDEXING: 'false' };
const globalOnly = { PUBLIC_ALLOW_INDEXING: 'true' };
const released = { PUBLIC_ALLOW_INDEXING: 'true', PUBLIC_ALLOW_LOCALIZED_INDEXING: 'true' };
const localizedOnly = { PUBLIC_ALLOW_INDEXING: 'false', PUBLIC_ALLOW_LOCALIZED_INDEXING: 'true' };

for (const locale of ['hy', 'ru', 'en']) assert.equal(isLocaleIndexingAllowed(locale, disabled), false);
assert.equal(isLocaleIndexingAllowed('hy', globalOnly), true);
assert.equal(isLocaleIndexingAllowed('ru', globalOnly), false);
assert.equal(isLocaleIndexingAllowed('en', globalOnly), false);
for (const locale of ['hy', 'ru', 'en']) assert.equal(isLocaleIndexingAllowed(locale, released), true);
assert.equal(isLocaleIndexingAllowed('hy', localizedOnly), false);
assert.equal(isLocaleIndexingAllowed('ru', localizedOnly), false);
assert.equal(isLocaleIndexingAllowed('en', localizedOnly), false);
for (const value of [undefined, '', 'false', '0', 'TRUE', 'yes']) {
  assert.equal(isLocaleIndexingAllowed('ru', { PUBLIC_ALLOW_INDEXING: 'true', PUBLIC_ALLOW_LOCALIZED_INDEXING: value }), false);
}
assert.throws(() => isLocaleIndexingAllowed('de', released));

for (const config of [disabled, globalOnly, localizedOnly, {}, { PUBLIC_ALLOW_INDEXING: 'TRUE', PUBLIC_ALLOW_LOCALIZED_INDEXING: 'true' }]) {
  for (const pageType of ['article', 'home', 'about', 'alphabet', 'letter', 'search']) {
    assert.equal(isLocalizedPageIndexable('ru', pageType, { hasPublishedContent: true, indexingConfig: config }), false, `${pageType} is fail-closed`);
    assert.equal(localizedPageRobots('en', pageType, { hasPublishedContent: true, indexingConfig: config }), 'noindex, nofollow', `${pageType} keeps historical release-off robots`);
  }
}
for (const locale of ['ru', 'en']) {
  assert.equal(isLocalizedPageIndexable(locale, 'article', { indexingConfig: released }), true);
  assert.equal(isLocalizedPageIndexable(locale, 'home', { hasPublishedContent: true, indexingConfig: released }), true);
  assert.equal(isLocalizedPageIndexable(locale, 'about', { hasPublishedContent: true, indexingConfig: released }), true);
  for (const pageType of ['alphabet', 'letter', 'search']) assert.equal(isLocalizedPageIndexable(locale, pageType, { hasPublishedContent: true, indexingConfig: released }), false);
  for (const pageType of ['home', 'about']) assert.equal(isLocalizedPageIndexable(locale, pageType, { hasPublishedContent: false, indexingConfig: released }), false);
  assert.equal(localizedPageRobots(locale, 'article', { indexingConfig: released }), null);
  assert.equal(localizedPageRobots(locale, 'home', { hasPublishedContent: true, indexingConfig: released }), null);
  assert.equal(localizedPageRobots(locale, 'about', { hasPublishedContent: true, indexingConfig: released }), null);
  for (const pageType of ['home', 'about', 'alphabet', 'letter']) assert.equal(localizedPageRobots(locale, pageType, { hasPublishedContent: false, indexingConfig: released }), 'noindex, follow');
  assert.equal(localizedPageRobots(locale, 'search', { hasPublishedContent: true, indexingConfig: released }), 'noindex, nofollow');
}
assert.throws(() => isLocalizedPageIndexable('hy', 'article', { indexingConfig: released }));
assert.throws(() => isLocalizedPageIndexable('ru', 'unknown', { indexingConfig: released }));
console.log('INDEXING POLICY PASS');
