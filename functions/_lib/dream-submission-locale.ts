export const dreamSubmissionLocales = ['hy', 'ru', 'en'] as const;
export type DreamSubmissionLocale = typeof dreamSubmissionLocales[number];

export type DreamSubmissionMessageKey =
  | 'malformed_request' | 'unsupported_content_type' | 'request_too_large' | 'origin_not_allowed'
  | 'method_not_allowed' | 'invalid_locale' | 'localized_submissions_disabled' | 'name_too_long'
  | 'invalid_email' | 'dream_too_short' | 'dream_too_long'
  | 'database_unavailable' | 'submitted' | 'notice_required';

const messages: Record<DreamSubmissionLocale, Record<DreamSubmissionMessageKey, string>> = {
  hy: { malformed_request: 'Հարցումը հնարավոր չէ մշակել։', unsupported_content_type: 'Հարցման ձևաչափը չի աջակցվում։', request_too_large: 'Հարցումը չափազանց մեծ է։', origin_not_allowed: 'Հարցման ծագումը չի թույլատրվում։', method_not_allowed: 'Այս մեթոդը չի աջակցվում։', invalid_locale: 'Անվավեր լեզու։', localized_submissions_disabled: 'Այս լեզվով երազների ուղարկումը դեռ հասանելի չէ։', name_too_long: 'Անունը չպետք է գերազանցի 80 նիշը։', invalid_email: 'Նշեք վավեր էլփոստի հասցե։', dream_too_short: 'Երազի նկարագրությունը պետք է պարունակի առնվազն 20 նիշ։', dream_too_long: 'Երազի նկարագրությունը չպետք է գերազանցի 5000 նիշը։', database_unavailable: 'Չհաջողվեց պահպանել երազը։ Խնդրում ենք փորձել ավելի ուշ։', submitted: 'Երազն ուղարկվել է։', notice_required: 'Պահանջվում է հրապարակման ծանուցումը։' },
  ru: { malformed_request: 'Не удалось обработать запрос.', unsupported_content_type: 'Этот формат запроса не поддерживается.', request_too_large: 'Запрос слишком большой.', origin_not_allowed: 'Источник запроса не разрешён.', method_not_allowed: 'Этот метод не поддерживается.', invalid_locale: 'Недопустимый язык.', localized_submissions_disabled: 'Отправка снов на русском языке пока недоступна.', name_too_long: 'Имя не должно превышать 80 символов.', invalid_email: 'Укажите корректный адрес электронной почты.', dream_too_short: 'Описание сна должно содержать не менее 20 символов.', dream_too_long: 'Описание сна не должно превышать 5000 символов.', database_unavailable: 'Не удалось сохранить сон. Попробуйте позже.', submitted: 'Сон отправлен.', notice_required: 'Отправьте форму со страницы «Отправить сон», содержащую уведомление о публикации.' },
  en: { malformed_request: 'The request could not be processed.', unsupported_content_type: 'This request format is not supported.', request_too_large: 'The request is too large.', origin_not_allowed: 'This request origin is not allowed.', method_not_allowed: 'This method is not supported.', invalid_locale: 'Unsupported language.', localized_submissions_disabled: 'Dream submissions in English are not available yet.', name_too_long: 'Name must not exceed 80 characters.', invalid_email: 'Enter a valid email address.', dream_too_short: 'Dream description must contain at least 20 characters.', dream_too_long: 'Dream description must not exceed 5000 characters.', database_unavailable: 'Dream could not be saved. Please try again later.', submitted: 'Dream submitted.', notice_required: 'Submit the form from the "Submit a Dream" page that includes the publication notice.' },
};

export function parseDreamSubmissionLocale(value: FormDataEntryValue | null): { ok: true; locale: DreamSubmissionLocale; legacy: boolean } | { ok: false; locale: 'hy' } {
  if (value === null) return { ok: true, locale: 'hy', legacy: true };
  if (typeof value !== 'string' || !isDreamSubmissionLocale(value)) return { ok: false, locale: 'hy' };
  return { ok: true, locale: value, legacy: false };
}

export function isDreamSubmissionLocale(value: string): value is DreamSubmissionLocale {
  return (dreamSubmissionLocales as readonly string[]).includes(value);
}

export function dreamSubmissionMessage(locale: DreamSubmissionLocale, key: DreamSubmissionMessageKey): string {
  return messages[locale][key];
}

export function isLocalizedDreamSubmissionEnabled(value?: string): boolean {
  return value?.trim().toLowerCase() === 'true';
}
