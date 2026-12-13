import { HY_DREAM_ANSWER_PATH, LOCALIZED_DREAM_ANSWER_PATHS } from './dream-publication-policy.ts';

export type DreamEmailLocale = 'hy' | 'ru' | 'en';
export type DreamEmailDelivery = 'public' | 'private';

export interface LocalizedDreamEmailInput {
  siteUrl?: string;
  dreamId: string;
  locale: DreamEmailLocale;
  name?: string | null;
  delivery: DreamEmailDelivery;
}

export interface LocalizedDreamEmail {
  subject: string;
  html: string;
  text: string;
  publicUrl?: string;
}

const CANONICAL_ORIGIN = 'https://erazahan.info';
const SAFE_DREAM_ID = /^[a-zA-Z0-9-]{1,100}$/;

const escapeHtml = (value: string): string => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

function displayName(value?: string | null): string {
  return value?.trim().replace(/[\r\n]+/g, ' ') || '';
}

export function publicDreamAnswerUrl(siteUrl: string | undefined, dreamId: string, locale: DreamEmailLocale): string | null {
  if (!siteUrl || !SAFE_DREAM_ID.test(dreamId)) return null;
  try {
    const configured = new URL(siteUrl);
    if (configured.protocol !== 'https:' || configured.origin !== CANONICAL_ORIGIN) return null;
    const prefix = locale === 'hy' ? HY_DREAM_ANSWER_PATH : LOCALIZED_DREAM_ANSWER_PATHS[locale];
    return `${CANONICAL_ORIGIN}${prefix}${encodeURIComponent(dreamId)}/`;
  } catch {
    return null;
  }
}

export function createLocalizedDreamEmail(input: LocalizedDreamEmailInput): LocalizedDreamEmail | null {
  if (input.locale === 'hy') return null;
  if (input.locale !== 'ru' && input.locale !== 'en') return null;
  const copy = input.locale === 'ru'
    ? {
      subject: 'Толкование вашего сна готово',
      greeting: displayName(input.name) ? `Здравствуйте, ${displayName(input.name)}!` : 'Здравствуйте!',
      body: 'Мы подготовили толкование вашего сна.',
      action: 'Открыть ответ',
      fallback: 'Если кнопка не работает, откройте ссылку:',
      privateBody: 'Ваш ответ подготовлен. Он будет отправлен приватно без публикации сна.',
      signature: 'Erazahan',
    }
    : {
      subject: 'Your dream interpretation is ready',
      greeting: displayName(input.name) ? `Hello, ${displayName(input.name)}!` : 'Hello!',
      body: 'We have prepared your dream interpretation.',
      action: 'Open your answer',
      fallback: 'If the button does not work, open this link:',
      privateBody: 'Your reply is ready. It will be delivered privately without publishing your dream.',
      signature: 'Erazahan',
    };
  const publicUrl = input.delivery === 'public'
    ? publicDreamAnswerUrl(input.siteUrl, input.dreamId, input.locale)
    : undefined;
  if (input.delivery === 'public' && !publicUrl) return null;
  const message = input.delivery === 'public' ? copy.body : copy.privateBody;
  const action = publicUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#7c3aed" style="background-color:#7c3aed;border-radius:12px;"><a href="${escapeHtml(publicUrl)}" style="display:inline-block;padding:14px 22px;color:#ffffff!important;background-color:#7c3aed;border-radius:12px;font-size:16px;line-height:20px;font-weight:700;text-decoration:none;">${escapeHtml(copy.action)}</a></td></tr></table><p style="margin:10px 0 0;color:#71717a;font-size:13px;line-height:20px;">${escapeHtml(copy.fallback)}<br><a href="${escapeHtml(publicUrl)}" style="color:#6d28d9!important;text-decoration:underline;">${escapeHtml(publicUrl)}</a></p>`
    : '';
  const text = publicUrl
    ? `${copy.greeting}\n\n${message}\n\n${copy.action}: ${publicUrl}\n\n${copy.signature}`
    : `${copy.greeting}\n\n${message}\n\n${copy.signature}`;
  const html = `<!doctype html>
<html lang="${input.locale}">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
  <body bgcolor="#f5f5f7" style="margin:0;padding:0;background-color:#f5f5f7;color:#18181b;font-family:Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f5f5f7" style="width:100%;background-color:#f5f5f7;"><tr><td align="center" style="padding:24px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:16px;"><tr><td bgcolor="#ffffff" style="padding:24px;background-color:#ffffff;border-radius:16px;">
        <p style="margin:0 0 24px;color:#6d28d9;font-size:15px;line-height:22px;font-weight:700;">Erazahan</p>
        <p style="margin:0 0 14px;color:#18181b;font-size:17px;line-height:26px;font-weight:600;">${escapeHtml(copy.greeting)}</p>
        <p style="margin:0 0 24px;color:#27272a;font-size:16px;line-height:24px;">${escapeHtml(message)}</p>
        ${action}
        <p style="margin:24px 0 0;padding-top:18px;border-top:1px solid #e4e4e7;color:#71717a;font-size:13px;line-height:20px;">${escapeHtml(copy.signature)}</p>
      </td></tr></table>
    </td></tr></table>
  </body>
</html>`;
  return { subject: copy.subject, html, text, ...(publicUrl ? { publicUrl } : {}) };
}
