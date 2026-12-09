import { assertSupportedLocale } from './content-schema/multilingual-contract.mjs';

function isEnabled(value) {
  return value === 'true';
}

const runtimeEnvironment = typeof import.meta.env === 'object' && import.meta.env !== null
  ? import.meta.env
  : {};

export const runtimeIndexingConfig = Object.freeze({
  PUBLIC_ALLOW_INDEXING: runtimeEnvironment.PUBLIC_ALLOW_INDEXING,
  PUBLIC_ALLOW_LOCALIZED_INDEXING: runtimeEnvironment.PUBLIC_ALLOW_LOCALIZED_INDEXING,
});

// Locale indexing is fail-closed. The localized release switch supplements,
// rather than replaces, the established global public-indexing switch.
export function isLocaleIndexingAllowed(locale, config = {}) {
  assertSupportedLocale(locale);
  const globalIndexingAllowed = isEnabled(config.PUBLIC_ALLOW_INDEXING);
  if (locale === 'hy') return globalIndexingAllowed;
  return globalIndexingAllowed && isEnabled(config.PUBLIC_ALLOW_LOCALIZED_INDEXING);
}

export function isRuntimeLocaleIndexingAllowed(locale) {
  return isLocaleIndexingAllowed(locale, runtimeIndexingConfig);
}

export const LOCALIZED_PAGE_TYPES = Object.freeze([
  'article',
  'home',
  'about',
  'alphabet',
  'letter',
  'search',
]);

function assertLocalizedPageType(pageType) {
  if (!LOCALIZED_PAGE_TYPES.includes(pageType)) {
    throw new TypeError(`Unsupported localized page type: ${JSON.stringify(pageType)}`);
  }
  return pageType;
}

// This is the single eligibility decision used by both rendered pages and
// localized sitemap routes. A published article is route-generated only from
// a published snapshot; home/about additionally require a non-empty locale.
export function isLocalizedPageIndexable(locale, pageType, {
  hasPublishedContent = false,
  indexingConfig = runtimeIndexingConfig,
} = {}) {
  assertSupportedLocale(locale);
  if (locale === 'hy') throw new TypeError('Localized page policy supports ru and en only');
  assertLocalizedPageType(pageType);
  if (!isLocaleIndexingAllowed(locale, indexingConfig)) return false;
  if (pageType === 'article') return true;
  if (pageType === 'home' || pageType === 'about') return hasPublishedContent === true;
  return false;
}

// `null` deliberately means that no meta robots directive is needed for an
// indexable canonical page. While a locale release is disabled, all localized
// public pages retain the historical noindex,nofollow fail-closed output.
export function localizedPageRobots(locale, pageType, options = {}) {
  const { indexingConfig = runtimeIndexingConfig } = options;
  if (!isLocaleIndexingAllowed(locale, indexingConfig)) return 'noindex, nofollow';
  if (isLocalizedPageIndexable(locale, pageType, options)) return null;
  return pageType === 'search' ? 'noindex, nofollow' : 'noindex, follow';
}
