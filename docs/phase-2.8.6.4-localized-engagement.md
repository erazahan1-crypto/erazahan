# Phase 2.8.6.4 — локализованные комментарии, реакции и связанные символы

## Что сделано

- Публичные RU/EN страницы ответов теперь используют существующие механизмы
  `dream_comments` и `dream_reactions` (те же таблицы, та же модерация
  `pending → approved`, тот же toggle-механизм и защита от повторных реакций).
  Отдельные таблицы/API на язык не создавались.
- `functions/api/dream-comments.ts` и `functions/api/dream-reactions.ts`
  принимают `locale` (`hy` по умолчанию, RU/EN при наличии). HY-строки
  сообщений сохранены байт-в-байт.
- Единый predicate доступности родителя — `ENGAGEMENT_PARENT_FILTER` в
  `functions/_lib/dream-publication-policy.ts`:
  - HY: `status='answered'`, без отзыва, непустой `answer_text`;
  - RU/EN: полный локализованный predicate (consent date+version, без отзыва,
    `answered_at`, непустые `public_dream_text` и `answer_text`) + server-side
    guard `DREAM_PUBLICATION_LOCALIZED_ENABLED`.
- Конкурентное снятие с публикации учитывается атомарно: вставка комментария
  и реакции выполняется как `INSERT ... SELECT ... WHERE EXISTS (родитель
  опубликован)`, поэтому снятый записью mid-request родитель не принимает новые
  комментарии/реакции. Записи при снятии не удаляются.
- `cache-control: no-store` на всех динамических engagement-эндпоинтах.
- Локализованы заголовки, поля, кнопки, валидация, loading-состояния, сообщения
  об успехе и заметка о модерации («появится после проверки»).
- HTML/JS-инъекции отклоняются; комментарии рендерятся только через `textContent`.
  Email и непубличные поля не возвращаются.

## Related dream symbols (RU/EN)

- Строится published-only индекс `dist/dream-symbol-locale-index.json`
  (`src/pages/dream-symbol-locale-index.json.ts` + `src/lib/content-source/dream-symbol-locale-index.mjs`):
  join по `content_id` между HY canonical slug и published локализованными
  snapshots (`listPublishedLocaleEntries`). В индекс попадают только записи с
  опубликованным переводом; drafts/личные данные не сериализуются.
- Runtime-страница читает `dream_symbol_links`, резолвит HY-slug через индекс и
  выводит только ссылки на реально опубликованные статьи нужного языка. Символ
  без перевода скрыт (broken/чужие языки исключены). Отсутствие/битый индекс не
  ломает страницу (fallback к пустому блоку).
- Имя маршрута зарезервировано в `SYSTEM_PUBLIC_ROOT_PATHS`.
- HY-механизм `dream_symbol_links` не изменён; публичный блок символов HY не
  добавляется.

## Security follow-up

- **7A**: форма остаётся без checkbox. Скрытое поле `publication_notice_version`
  (общая константа `src/lib/publication-notice.mjs`) связывает POST с текущей
  разметкой формы; сервер фиксирует согласие только из серверной константы.
  Поле НЕ является доказательством фактического прочтения. Произвольный POST
  без актуальной версии получает `400` и не создаёт запись.
- **7B**: сохранение draft для уже опубликованной RU/EN-записи запрещено
  атомарным `UPDATE ... AND (locale = 'hy' OR status <> 'answered')` → `409`.
  HY-поведение не изменено. В admin UI добавлена подсказка «изменения
  опубликованного ответа применяются только через publish».

## Тесты

`scripts/test-localized-dream-engagement.mjs`: HY/RU/EN комментарии и реакции,
locale-изоляция, невалидный locale, unpublished/revoked/без-публичного-текста,
guard OFF/ON, инъекции, модерация, связанные символы, конкурентное снятие,
draft-guard и privacy индекса символов.
