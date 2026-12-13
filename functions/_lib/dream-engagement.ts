import {
  ENGAGEMENT_PARENT_FILTER,
  findPublicDreamForLocale,
  type D1Database,
} from './dream-publication-policy.ts';

export type EngagementLocale = 'hy' | 'ru' | 'en';

export type EngagementMessageKey =
  | 'invalid_id' | 'not_found' | 'origin_denied' | 'json_required' | 'too_large' | 'bad_request'
  | 'name_too_long' | 'comment_too_short' | 'comment_too_long' | 'html_not_allowed'
  | 'comment_submit_failed' | 'comments_load_failed'
  | 'reaction_invalid' | 'visitor_invalid' | 'reactions_load_failed' | 'reaction_toggle_failed';

// HY strings are byte-for-byte identical to the original public comment/reaction
// handlers so legacy HY behavior (and its displayed text) never changes.
const messages: Record<EngagementLocale, Record<EngagementMessageKey, string>> = {
  hy: {
    invalid_id: 'Սխալ երազի նույնացուցիչ։',
    not_found: 'Երազը չի գտնվել։',
    origin_denied: 'Հարցումը մերժվել է։',
    json_required: 'Սպասվում է JSON հարցում։',
    too_large: 'Հարցումը չափազանց մեծ է։',
    bad_request: 'Սխալ հարցում։',
    name_too_long: 'Անունը չի կարող գերազանցել 80 նիշը։',
    comment_too_short: 'Մեկնաբանությունը պետք է պարունակի առնվազն 3 նիշ։',
    comment_too_long: 'Մեկնաբանությունը չի կարող գերազանցել 2000 նիշը։',
    html_not_allowed: 'HTML չի թույլատրվում։',
    comment_submit_failed: 'Չհաջողվեց ուղարկել մեկնաբանությունը։',
    comments_load_failed: 'Չհաջողվեց բեռնել մեկնաբանությունները։',
    reaction_invalid: 'Սխալ արձագանք։',
    visitor_invalid: 'Սխալ այցելուի նույնացուցիչ։',
    reactions_load_failed: 'Չհաջողվեց բեռնել արձագանքները։',
    reaction_toggle_failed: 'Չհաջողվեց պահպանել արձագանքը։',
  },
  ru: {
    invalid_id: 'Некорректный идентификатор сна.',
    not_found: 'Сон не найден.',
    origin_denied: 'Запрос отклонён.',
    json_required: 'Ожидается JSON-запрос.',
    too_large: 'Запрос слишком большой.',
    bad_request: 'Некорректный запрос.',
    name_too_long: 'Имя не должно превышать 80 символов.',
    comment_too_short: 'Комментарий должен содержать не менее 3 символов.',
    comment_too_long: 'Комментарий не должен превышать 2000 символов.',
    html_not_allowed: 'HTML не допускается.',
    comment_submit_failed: 'Не удалось отправить комментарий.',
    comments_load_failed: 'Не удалось загрузить комментарии.',
    reaction_invalid: 'Некорректная реакция.',
    visitor_invalid: 'Некорректный идентификатор посетителя.',
    reactions_load_failed: 'Не удалось загрузить реакции.',
    reaction_toggle_failed: 'Не удалось сохранить реакцию.',
  },
  en: {
    invalid_id: 'Invalid dream identifier.',
    not_found: 'Dream not found.',
    origin_denied: 'Request denied.',
    json_required: 'JSON request expected.',
    too_large: 'Request too large.',
    bad_request: 'Invalid request.',
    name_too_long: 'Name must not exceed 80 characters.',
    comment_too_short: 'Comment must contain at least 3 characters.',
    comment_too_long: 'Comment must not exceed 2000 characters.',
    html_not_allowed: 'HTML is not allowed.',
    comment_submit_failed: 'The comment could not be submitted.',
    comments_load_failed: 'The comments could not be loaded.',
    reaction_invalid: 'Invalid reaction.',
    visitor_invalid: 'Invalid visitor identifier.',
    reactions_load_failed: 'The reactions could not be loaded.',
    reaction_toggle_failed: 'The reaction could not be saved.',
  },
};

// Absent/empty locale keeps legacy HY clients working unchanged.
export function parseEngagementLocale(value: string | null | undefined): EngagementLocale | null {
  if (value === null || value === undefined || value.trim() === '') return 'hy';
  const locale = value.trim();
  return locale === 'hy' || locale === 'ru' || locale === 'en' ? locale : null;
}

export function engagementMessage(locale: EngagementLocale, key: EngagementMessageKey): string {
  return messages[locale][key];
}

export function findEngageableDream(
  db: D1Database,
  id: string,
  locale: EngagementLocale,
  enabled?: string,
): Promise<{ id: string } | null> {
  return findPublicDreamForLocale(db, id, locale, enabled);
}

export { ENGAGEMENT_PARENT_FILTER };
