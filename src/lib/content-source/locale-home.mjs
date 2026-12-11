import { allowedAlphabetKeys } from '../content-schema/locale-alphabet.mjs';
import { listPublishedAlphabetGroups } from './published-alphabet.mjs';
import { listPublishedLocaleEntries } from './published-content.mjs';

export function localeHomeProjection(repository, locale, { imageForEntry = () => null } = {}) {
  const entries = [...listPublishedLocaleEntries(repository, locale)].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const groups = new Map(listPublishedAlphabetGroups(repository, locale).map((group) => [group.alphabet_key, group.route_key]));
  const withImage = [], withoutImage = [];
  for (const entry of entries) {
    const image = imageForEntry(entry);
    (image ? withImage : withoutImage).push({ ...entry, image });
    if (withImage.length === 6) break;
  }
  return { count: entries.length, cards: [...withImage, ...withoutImage].slice(0, 6), articles: entries.slice(0, 8), letters: allowedAlphabetKeys(locale).map((key) => ({ key, route: groups.get(key) ?? null })) };
}

export function localeHomeCount(locale, count) {
  if (locale === 'en') return `${count} ${count === 1 ? 'dream meaning' : 'dream meanings'}`;
  const mod10 = count % 10, mod100 = count % 100;
  const word = mod10 === 1 && mod100 !== 11 ? 'толкование' : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'толкования' : 'толкований';
  return `${count} ${word}`;
}
