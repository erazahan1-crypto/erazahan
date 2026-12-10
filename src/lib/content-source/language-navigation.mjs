import { loadPublishedLocaleAvailability } from './published-locale-availability.mjs';
import { getLocalizedStaticPage, staticPagePath } from './localized-static-pages.mjs';

// User navigation deliberately does not depend on search indexing flags.
export function staticLanguageLinks(pageType, {
  availability = (locale) => loadPublishedLocaleAvailability(locale).available,
  staticPage = (locale) => getLocalizedStaticPage('about', locale),
} = {}) {
  if (!['home', 'about'].includes(pageType)) throw new TypeError('Unsupported language navigation page');
  const links = [{ locale: 'hy', path: pageType === 'home' ? '/' : '/about/' }];
  for (const locale of ['ru', 'en']) {
    if (availability(locale) && (pageType === 'home' || staticPage(locale))) {
      links.push({ locale, path: pageType === 'home' ? `/${locale}/` : staticPagePath('about', locale) });
    }
  }
  return links;
}
