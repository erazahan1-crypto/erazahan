import { json } from '../../../_lib/admin-db.ts';
import type { AdminEnv } from '../../../_lib/admin-db.ts';
import { sendDreamAnswerNotification } from '../../../_lib/email.ts';
import {
  claimDreamNotification,
  completeDreamNotification,
  failDreamNotification,
} from '../../../_lib/dream-notification-operations.ts';
import {
  findLocalizedPublicDream,
  isLocalizedDreamPublicationEnabled,
} from '../../../_lib/dream-publication-policy.ts';

interface DreamRecord {
  id: string;
  name: string | null;
  email: string;
  dream_text: string;
  locale?: 'hy' | 'ru' | 'en';
  status: 'pending' | 'answered' | 'rejected';
  answer_text: string | null;
  ai_draft: string | null;
  created_at: string;
  updated_at: string;
  answered_at: string | null;
  notification_sent_at: string | null;
  publication_consent_at: string | null;
  publication_consent_version: string | null;
  publication_consent_revoked_at: string | null;
  public_dream_text: string | null;
  seo_index: number;
  featured_home: number;
}

interface Context {
  request: Request;
  env: AdminEnv;
  params: { id?: string | string[] };
}

const MAX_ANSWER_LENGTH = 20_000;
const MIN_DREAM_LENGTH = 20;
const MAX_DREAM_LENGTH = 5_000;
const RAW_HTML = /<\/?[a-z][^>]*>/i;
const PUBLICATION_ACTIONS = ['publish', 'resend_notification', 'update_featured_home'];
const CONSENT_REQUIRED_ERROR = 'Публикация возможна только при действующем согласии посетителя на публикацию.';
const PUBLICATION_WITHDRAWN_ERROR = 'Публикация снята: зафиксировано снятие с публикации или отзыв согласия. Требуется новое согласие посетителя.';
const PUBLICATION_STATE_CHANGED_ERROR = 'Публикация отклонена: состояние записи изменилось. Проверьте согласие и обновите страницу.';
const PUBLISHED_DRAFT_BLOCKED_ERROR = 'Черновик опубликованного RU/EN-ответа не сохраняется: изменения применяются только через «Опубликовать».';
const MARKDOWN_LINK = /\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;

export async function onRequestGet(context: Context): Promise<Response> {
  const id = getId(context.params.id);
  if (!id) return json({ ok: false, error: 'Некорректный ID.' }, 400);

  try {
    const dream = await findDream(context.env, id);
    return dream
      ? json({ ok: true, dream })
      : json({ ok: false, error: 'Запись не найдена.' }, 404);
  } catch {
    console.error('admin dreams: item query failed');
    return json({ ok: false, error: 'Не удалось загрузить запись.' }, 503);
  }
}

export async function onRequestPost(context: Context): Promise<Response> {
  const id = getId(context.params.id);
  if (!id) return json({ ok: false, error: 'Некорректный ID.' }, 400);

  const requestUrl = new URL(context.request.url);
  if (context.request.headers.get('origin') !== requestUrl.origin) {
    return json({ ok: false, error: 'Запрос отклонён.' }, 403);
  }
  if (!context.request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return json({ ok: false, error: 'Ожидается JSON-запрос.' }, 415);
  }

  let body: { action?: unknown; answer_text?: unknown; dream_text?: unknown; public_dream_text?: unknown; seo_index?: unknown; featured_home?: unknown };
  try {
    body = await context.request.json();
  } catch {
    return json({ ok: false, error: 'Некорректный запрос.' }, 400);
  }

  const action = typeof body.action === 'string' ? body.action : '';
  const answerText = typeof body.answer_text === 'string' ? body.answer_text.trim() : '';
  const dreamText = typeof body.dream_text === 'string' ? body.dream_text.trim() : '';
  const publicDreamText = typeof body.public_dream_text === 'string' ? body.public_dream_text.trim() : '';
  const seoIndex = body.seo_index === true || body.seo_index === 1
    ? 1
    : body.seo_index === false || body.seo_index === 0
      ? 0
      : null;
  const featuredHome = body.featured_home === true || body.featured_home === 1
    ? 1
    : body.featured_home === false || body.featured_home === 0
      ? 0
      : null;
  if (!['draft', 'publish', 'reject', 'reopen', 'update_dream', 'update_public_dream', 'revoke_publication_consent', 'unpublish_dream', 'resend_notification', 'delete_dream', 'update_seo_index', 'update_featured_home'].includes(action)) {
    return json({ ok: false, error: 'Неизвестное действие.' }, 400);
  }
  if (action === 'update_seo_index' && seoIndex === null) {
    return json({ ok: false, error: 'seo_index должен быть boolean или 0/1.' }, 400);
  }
  if (action === 'update_featured_home' && featuredHome === null) {
    return json({ ok: false, error: 'featured_home должен быть boolean или 0/1.' }, 400);
  }
  if (action === 'update_dream') {
    if (dreamText.length < MIN_DREAM_LENGTH) {
      return json({ ok: false, error: 'Текст сна должен содержать не менее 20 символов.' }, 400);
    }
    if (dreamText.length > MAX_DREAM_LENGTH) {
      return json({ ok: false, error: 'Текст сна не должен превышать 5000 символов.' }, 400);
    }
    if (RAW_HTML.test(dreamText)) {
      return json({ ok: false, error: 'HTML в тексте сна не допускается.' }, 400);
    }
  }
  if (action === 'update_public_dream') {
    if (publicDreamText.length < MIN_DREAM_LENGTH || publicDreamText.length > MAX_DREAM_LENGTH || RAW_HTML.test(publicDreamText)) {
      return json({ ok: false, error: 'Публичный текст сна должен содержать 20–5000 символов без HTML.' }, 400);
    }
  }
  if (action !== 'resend_notification' && answerText.length > MAX_ANSWER_LENGTH) {
    return json({ ok: false, error: 'Ответ не должен превышать 20 000 символов.' }, 400);
  }
  if (action !== 'resend_notification' && answerText && RAW_HTML.test(answerText)) {
    return json({ ok: false, error: 'Используйте Markdown вместо HTML.' }, 400);
  }
  if (action !== 'resend_notification' && hasUnsafeMarkdownLink(answerText)) {
    return json({ ok: false, error: 'Разрешены только внутренние ссылки, начинающиеся с /.' }, 400);
  }
  if (action === 'publish' && !answerText) {
    return json({ ok: false, error: 'Нельзя опубликовать пустой ответ.' }, 400);
  }

  try {
    const existingDream = await findDream(context.env, id);
    if (!existingDream) {
      return json({ ok: false, error: 'Запись не найдена.' }, 404);
    }

    const submissionLocale = existingDream.locale ?? 'hy';
    if (existingDream.publication_consent_revoked_at && PUBLICATION_ACTIONS.includes(action)) {
      return json({ ok: false, error: PUBLICATION_WITHDRAWN_ERROR }, 409);
    }
    if (submissionLocale !== 'hy' && PUBLICATION_ACTIONS.includes(action) && !existingDream.publication_consent_at) {
      return json({ ok: false, error: CONSENT_REQUIRED_ERROR }, 409);
    }
    if (submissionLocale !== 'hy' && PUBLICATION_ACTIONS.includes(action) && !isLocalizedDreamPublicationEnabled(context.env.DREAM_PUBLICATION_LOCALIZED_ENABLED)) {
      return json({ ok: false, error: 'Публикация, email-уведомления и показ на главной для RU/EN пока недоступны.' }, 409);
    }
    if (action === 'publish' && submissionLocale !== 'hy' && !existingDream.public_dream_text?.trim()) {
      return json({ ok: false, error: 'Для публикации RU/EN требуется проверенный публичный текст сна (public_dream_text).' }, 409);
    }

    if (action === 'delete_dream') {
      await context.env.DREAMS_DB
        .prepare('DELETE FROM dream_symbol_links WHERE dream_id = ?')
        .bind(id)
        .run();
      await context.env.DREAMS_DB
        .prepare('DELETE FROM dream_reactions WHERE dream_id = ?')
        .bind(id)
        .run();
      await context.env.DREAMS_DB
        .prepare('DELETE FROM dream_comments WHERE dream_id = ?')
        .bind(id)
        .run();
      await context.env.DREAMS_DB
        .prepare('DELETE FROM dream_submissions WHERE id = ?')
        .bind(id)
        .run();
      return json({ ok: true, deleted: true });
    }

    const now = new Date().toISOString();
    let warning = '';
    if (action === 'update_seo_index') {
      const seoUpdate = await context.env.DREAMS_DB
        .prepare('UPDATE dream_submissions SET seo_index = ?, updated_at = ? WHERE id = ? AND publication_consent_revoked_at IS NULL')
        .bind(seoIndex, now, id)
        .run();
      if (!changed(seoUpdate)) {
        return json({ ok: false, error: 'Индексация недоступна: запись снята с публикации.' }, 409);
      }
    } else if (action === 'update_featured_home') {
      const featuredUpdate = await context.env.DREAMS_DB
        .prepare("UPDATE dream_submissions SET featured_home = ?, updated_at = ? WHERE id = ? AND locale = 'hy' AND publication_consent_revoked_at IS NULL")
        .bind(featuredHome, now, id)
        .run();
      if (!changed(featuredUpdate)) {
        return json({ ok: false, error: PUBLICATION_STATE_CHANGED_ERROR }, 409);
      }
    } else if (action === 'update_dream') {
      await context.env.DREAMS_DB
        .prepare('UPDATE dream_submissions SET dream_text = ?, updated_at = ? WHERE id = ?')
        .bind(dreamText, now, id)
        .run();
    } else if (action === 'update_public_dream') {
      await context.env.DREAMS_DB
        .prepare('UPDATE dream_submissions SET public_dream_text = ?, updated_at = ? WHERE id = ?')
        .bind(publicDreamText, now, id)
        .run();
    } else if (action === 'revoke_publication_consent') {
      const revocation = await context.env.DREAMS_DB
        .prepare(`
          UPDATE dream_submissions
          SET publication_consent_revoked_at = ?, featured_home = 0, seo_index = 0, updated_at = ?
          WHERE id = ?
            AND publication_consent_at IS NOT NULL
            AND publication_consent_revoked_at IS NULL
        `)
        .bind(now, now, id)
        .run();
      if (!changed(revocation)) {
        return json({ ok: false, error: 'Активного согласия нет: отзыв уже зафиксирован или согласие не запрашивалось.' }, 409);
      }
    } else if (action === 'unpublish_dream') {
      const withdrawal = await context.env.DREAMS_DB
        .prepare(`
          UPDATE dream_submissions
          SET publication_consent_revoked_at = ?, featured_home = 0, seo_index = 0, updated_at = ?
          WHERE id = ?
            AND locale = 'hy'
            AND status = 'answered'
            AND publication_consent_at IS NULL
            AND publication_consent_revoked_at IS NULL
        `)
        .bind(now, now, id)
        .run();
      if (!changed(withdrawal)) {
        return json({ ok: false, error: 'Снять с публикации можно только опубликованную legacy-запись HY без зафиксированного согласия.' }, 409);
      }
    } else if (action === 'draft') {
      // Drafts of an already-published RU/EN answer must not silently replace the
      // public answer. The guard lives inside the UPDATE itself (atomic), so a
      // record published between the earlier SELECT and this statement is still
      // protected. Legacy HY keeps the original draft behavior.
      const saved = await context.env.DREAMS_DB
        .prepare("UPDATE dream_submissions SET answer_text = ?, updated_at = ? WHERE id = ? AND (locale = 'hy' OR status <> 'answered')")
        .bind(answerText || null, now, id)
        .run();
      if (!changed(saved)) {
        return json({ ok: false, error: PUBLISHED_DRAFT_BLOCKED_ERROR }, 409);
      }
    } else if (action === 'publish') {
      const publication = await context.env.DREAMS_DB
        .prepare(`
          UPDATE dream_submissions
          SET answer_text = ?, status = 'answered', answered_at = ?, updated_at = ?
          WHERE id = ?
            AND publication_consent_revoked_at IS NULL
            AND (locale = 'hy' OR (publication_consent_at IS NOT NULL AND public_dream_text IS NOT NULL AND TRIM(public_dream_text) <> ''))
        `)
        .bind(answerText, now, now, id)
        .run();
      if (!changed(publication)) {
        return json({ ok: false, error: PUBLICATION_STATE_CHANGED_ERROR }, 409);
      }

      if (!existingDream.notification_sent_at) {
        if (!existingDream.email.trim()) {
          warning = 'Ответ опубликован, но email не отправлен: адрес отсутствует.';
        } else {
          const notification = await deliverDreamNotification(context.env, {
            dreamId: id,
            operationKind: 'initial',
            recipient: existingDream.email,
            name: existingDream.name,
            locale: submissionLocale,
          });
          if (notification.kind === 'sent' || notification.kind === 'already_sent') {
            try {
              await markNotificationSent(context.env, id, notification.sentAt);
            } catch {
              console.error('admin dreams: notification tracking update failed');
              warning = 'Ответ опубликован и email отправлен, но статус отправки не удалось сохранить.';
            }
          } else if (notification.kind === 'in_progress') {
            warning = 'Ответ опубликован, email уже отправляется другим запросом.';
          } else if (notification.kind === 'unknown') {
            warning = 'Ответ опубликован, но результат предыдущей отправки email неизвестен. Повторная отправка заблокирована до проверки.';
          } else {
            warning = 'Ответ опубликован, но email не отправлен.';
          }
        }
      }
    } else if (action === 'resend_notification') {
      if (existingDream.status !== 'answered' || !existingDream.answer_text?.trim()) {
        return json({ ok: false, error: 'Уведомление можно отправить только для опубликованного ответа.' }, 409);
      }
      if (!existingDream.email.trim()) {
        return json({ ok: false, error: 'У записи нет email для уведомления.' }, 400);
      }
      const currentDream = await findDream(context.env, id);
      if (!currentDream || currentDream.publication_consent_revoked_at || currentDream.status !== 'answered') {
        return json({ ok: false, error: PUBLICATION_WITHDRAWN_ERROR }, 409);
      }
      if (submissionLocale !== 'hy') {
        const localizedEligible = await findLocalizedPublicDream(context.env.DREAMS_DB, id, submissionLocale);
        if (!localizedEligible) {
          return json({ ok: false, error: PUBLICATION_WITHDRAWN_ERROR }, 409);
        }
      }

      const notification = await deliverDreamNotification(context.env, {
        dreamId: id,
        operationKind: 'manual',
        recipient: existingDream.email,
        name: existingDream.name,
        locale: submissionLocale,
      });
      if (notification.kind === 'in_progress') {
        return json({ ok: false, error: 'Отправка email уже выполняется.' }, 409);
      }
      if (notification.kind === 'unknown') {
        return json({ ok: false, error: 'Результат предыдущей отправки неизвестен. Повторная отправка заблокирована до проверки.' }, 409);
      }
      if (notification.kind === 'failed') {
        return json({ ok: false, error: 'Не удалось отправить email. Ответ остаётся опубликованным.' }, 502);
      }
      try {
        await markNotificationSent(context.env, id, notification.sentAt);
      } catch {
        console.error('admin dreams: notification tracking update failed');
        warning = 'Email отправлен, но статус отправки не удалось сохранить.';
      }
    } else if (action === 'reject') {
      await context.env.DREAMS_DB
        .prepare("UPDATE dream_submissions SET status = 'rejected', answered_at = NULL, updated_at = ? WHERE id = ?")
        .bind(now, id)
        .run();
    } else {
      await context.env.DREAMS_DB
        .prepare("UPDATE dream_submissions SET status = 'pending', answered_at = NULL, updated_at = ? WHERE id = ?")
        .bind(now, id)
        .run();
    }

    return json({ ok: true, dream: await findDream(context.env, id), ...(warning ? { warning } : {}) });
  } catch {
    console.error('admin dreams: update failed');
    return json({ ok: false, error: 'Не удалось сохранить изменения.' }, 503);
  }
}

function changed(result: { meta?: { changes?: number } }): boolean {
  return Number(result.meta?.changes ?? 0) > 0;
}

function getId(value?: string | string[]): string | null {
  const id = Array.isArray(value) ? value[0] : value;
  return id && /^[a-zA-Z0-9-]{1,100}$/.test(id) ? id : null;
}

function hasUnsafeMarkdownLink(markdown: string): boolean {
  MARKDOWN_LINK.lastIndex = 0;
  for (const match of markdown.matchAll(MARKDOWN_LINK)) {
    if (!match[1].startsWith('/') || match[1].startsWith('//')) return true;
  }
  return false;
}

type NotificationDelivery =
  | { kind: 'sent'; sentAt: string }
  | { kind: 'already_sent'; sentAt: string }
  | { kind: 'in_progress' }
  | { kind: 'unknown' }
  | { kind: 'failed' };

async function deliverDreamNotification(
  env: AdminEnv,
  input: {
    dreamId: string;
    operationKind: 'initial' | 'manual';
    recipient: string;
    name: string | null;
    locale: 'hy' | 'ru' | 'en';
  },
): Promise<NotificationDelivery> {
  const claim = await claimDreamNotification(env, {
    dreamId: input.dreamId,
    operationKind: input.operationKind,
    recipient: input.recipient,
    recipientName: input.name,
    locale: input.locale,
  });
  if (claim.kind === 'in_progress' || claim.kind === 'unknown') return claim;
  if (claim.kind === 'already_sent') return { kind: 'already_sent', sentAt: claim.sentAt };

  const emailResult = await sendDreamAnswerNotification(env, {
    recipient: claim.operation.recipient,
    dreamId: claim.operation.dream_id,
    name: claim.operation.recipient_name,
    locale: claim.operation.locale,
    idempotencyKey: claim.operation.idempotency_key,
  });
  if (!emailResult.ok) {
    await failDreamNotification(env, claim.operation, emailResult.reason === 'network' ? 'network' : 'provider');
    return emailResult.reason === 'network' ? { kind: 'unknown' } : { kind: 'failed' };
  }

  const sentAt = new Date().toISOString();
  const completed = await completeDreamNotification(env, claim.operation, emailResult.providerId, new Date(sentAt));
  return completed ? { kind: 'sent', sentAt } : { kind: 'unknown' };
}

function findDream(env: AdminEnv, id: string): Promise<DreamRecord | null> {
  return env.DREAMS_DB
    .prepare(`
      SELECT id, name, email, dream_text, public_dream_text, locale, status, answer_text, ai_draft,
             created_at, updated_at, answered_at, notification_sent_at, seo_index,
             featured_home, publication_consent_at, publication_consent_version,
             publication_consent_revoked_at
      FROM dream_submissions
      WHERE id = ?
      LIMIT 1
    `)
    .bind(id)
    .first<DreamRecord>();
}

function markNotificationSent(env: AdminEnv, id: string, sentAt: string): Promise<unknown> {
  return env.DREAMS_DB
    .prepare('UPDATE dream_submissions SET notification_sent_at = ? WHERE id = ?')
    .bind(sentAt, id)
    .run();
}
