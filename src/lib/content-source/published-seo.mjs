import { assertSupportedLocale } from '../content-schema/multilingual-contract.mjs';
import { getPublishedLocaleEntry, listPublishedLocalesForContent } from './published-content.mjs';
import { isLocaleIndexingAllowed, isLocalizedPageIndexable, runtimeIndexingConfig } from '../indexing-policy.mjs';
import { getLocalizedStaticPage, staticPagePath } from './localized-static-pages.mjs';
import { loadPublishedLocaleAvailability } from './published-locale-availability.mjs';

const SEO_LOCALES = Object.freeze({
  hy: Object.freeze({ html_lang: 'hy', og_locale: 'hy_AM' }),
  ru: Object.freeze({ html_lang: 'ru', og_locale: 'ru_RU' }),
  en: Object.freeze({ html_lang: 'en', og_locale: 'en_US' }),
});

export function localeSeoMetadata(locale) {
  assertSupportedLocale(locale);
  return SEO_LOCALES[locale];
}

// Return a cluster only to a member of that cluster, avoiding one-way links.
export function staticPageAlternates(pageType, locale, {
  indexingConfig = runtimeIndexingConfig,
  availability = (language) => loadPublishedLocaleAvailability(language).available,
  staticPage = (language) => getLocalizedStaticPage('about', language),
} = {}) {
  assertSupportedLocale(locale);
  if (pageType !== 'home' && pageType !== 'about') throw new TypeError('Unsupported static SEO page type');
  const paths = { hy: pageType === 'home' ? '/' : '/about/' };
  const cluster = [];
  if (isLocaleIndexingAllowed('hy', indexingConfig)) cluster.push({ locale: 'hy', path: paths.hy });
  for (const language of ['ru', 'en']) {
    if (!isLocalizedPageIndexable(language, pageType, { hasPublishedContent: availability(language), indexingConfig })) continue;
    if (pageType === 'about' && !staticPage(language)) continue;
    cluster.push({ locale: language, path: pageType === 'home' ? `/${language}/` : staticPagePath('about', language) });
  }
  return cluster.length > 1 && cluster.some((entry) => entry.locale === locale) ? cluster : [];
}

// Dream-article alternates mirror staticPageAlternates: an alternate is emitted
// only for a published locale that is indexable under the active policy, and a
// cluster is returned only when it has more than one member and contains the
// current locale (keeping hreflang reciprocal). Language navigation is exposed
// separately so the switcher never hides published variants while indexing is off.
function buildDreamArticleAlternates(variants, locale, indexingConfig) {
  const cluster = variants
    .filter((variant) => isLocaleIndexingAllowed(variant.locale, indexingConfig))
    .map((variant) => ({ locale: variant.locale, path: variant.path }));
  return cluster.length > 1 && cluster.some((entry) => entry.locale === locale) ? cluster : [];
}

// Uses only Stage 12D projections; drafts and unpublished locales never enter SEO.
export function buildPublishedSeoContext(repository, contentId, locale, {
  indexingConfig = runtimeIndexingConfig,
} = {}) {
  const entry = getPublishedLocaleEntry(repository, contentId, locale);
  if (!entry) return null;
  const variants = listPublishedLocalesForContent(repository, contentId)
    .map((variantLocale) => getPublishedLocaleEntry(repository, contentId, variantLocale));
  return Object.freeze({
    locale,
    ...localeSeoMetadata(locale),
    canonical_path: entry.path,
    alternates: Object.freeze(buildDreamArticleAlternates(variants, locale, indexingConfig)),
    language_links: Object.freeze(variants.map((variant) => Object.freeze({ locale: variant.locale, path: variant.path }))),
  });
}
