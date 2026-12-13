# Phase 2.8.6.3 — локализованные публичные страницы ответов

## Что сделано

- Локализованные runtime-маршруты ответов:
  - `/ru/otpravit-son/:id/`
  - `/en/submit-dream/:id/`
  Обёртки `functions/ru/otpravit-son/[id].ts` и `functions/en/submit-dream/[id].ts`
  делегируют в общий обработчик `functions/_lib/localized-dream-answer.ts`,
  который переиспользует безопасный рендеринг HY-страницы через
  `functions/_lib/dream-markdown.ts`.
- Единый предикат разрешённой публикации в `functions/_lib/dream-publication-policy.ts`
  используется detail-страницей, публичным списком и admin-цепочкой email.
- Локализованный список `GET /api/published-dreams?locale=ru|en` и блок
  «опубликованные ответы» на страницах отправки.
- Server-side activation guard `DREAM_PUBLICATION_LOCALIZED_ENABLED` (default OFF).
- Чекбокс согласия удалён: отправка формы = подтверждение условий публикации
  (заметное уведомление перед кнопкой). Серверная дата и версия сохраняются.

## Условия публикации RU/EN (все обязательны, иначе 404)

- правильный locale;
- действующее согласие (серверные `publication_consent_at` и
  `publication_consent_version`), отсутствие отзыва;
- подтверждённая публикация (`status='answered'` и `answered_at IS NOT NULL`);
- непустой проверенный `public_dream_text`;
- непустой `answer_text`;
- включённый `DREAM_PUBLICATION_LOCALIZED_ENABLED`.

Оригинальный `dream_text` никогда не подставляется как fallback для RU/EN.

## SEO

- `noindex, nofollow` во всех режимах + `X-Robots-Tag: noindex, nofollow`;
- self-referencing canonical; отсутствие в sitemap; нет hreflang между снами.
- HY indexing policy не меняется.

## Ограничения фазы

- RU/EN комментарии и реакции подключены в Phase 2.8.6.4 (см.
  `docs/phase-2.8.6.4-localized-engagement.md`); QuickTools и Home CTA не
  подключаются.
- `DREAM_PUBLICATION_LOCALIZED_ENABLED` и `DREAM_SUBMISSIONS_LOCALIZED_ENABLED`
  остаются OFF; production submissions/publication не активируются.
- Реальная отправка email не выполняется; journal и idempotency сохранены.
- Остаточный риск `resend_notification`/`revoke` задокументирован (см.
  `docs/phase-2.8.4-privacy-architecture.md`).
