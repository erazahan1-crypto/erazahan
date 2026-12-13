import { escapeHtml, excerpt, renderMarkdown, renderPlainText } from './dream-markdown.ts';
import {
  findLocalizedPublicDream,
  isLocalizedDreamPublicationEnabled,
  localizedDreamAnswerPath,
  type D1Database,
  type LocalizedPublicDreamRecord,
} from './dream-publication-policy.ts';
import {
  listDreamSymbolLinks,
  parseSymbolLocaleIndex,
  selectLocalizedSymbolLinks,
  type LocalizedSymbolLink,
  type SymbolLocaleIndex,
} from './dream-symbols.ts';
import { getPublicTurnstileSiteKey, isTurnstileReady, type TurnstileEnv } from './turnstile.ts';

type Locale = 'ru' | 'en';

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface Env extends TurnstileEnv {
  DREAMS_DB: D1Database;
  ASSETS: AssetsBinding;
  DREAM_PUBLICATION_LOCALIZED_ENABLED?: string;
}

interface TurnstileRenderConfig {
  ready: boolean;
  siteKey: string | null;
}

export interface LocalizedDreamAnswerContext {
  request: Request;
  env: Env;
  params: { id?: string | string[] };
}

interface LocalizedCopy {
  breadcrumbHome: string;
  breadcrumbSubmit: string;
  authorAnonymous: string;
  dreamSection: string;
  interpretationSection: string;
  backToAnswers: string;
  notFoundTitle: string;
  notFoundBody: string;
  notFoundLink: string;
  serverError: string;
  siteName: string;
  relatedSymbolsTitle: string;
  reactionsTitle: string;
  reactionsIntro: string;
  reactionHelpful: string;
  reactionInteresting: string;
  reactionNotHelpful: string;
  reactionsLoading: string;
  reactionsSaving: string;
  reactionsSaved: string;
  reactionsLoadFailed: string;
  reactionsSaveFailed: string;
  commentsTitle: string;
  commentsLoading: string;
  commentsEmpty: string;
  commentsAnonymous: string;
  commentFormHeading: string;
  commentModerationNote: string;
  commentNameLabel: string;
  commentNameOptional: string;
  commentNamePlaceholder: string;
  commentTextLabel: string;
  commentSubmit: string;
  commentSending: string;
  commentSuccess: string;
  commentSubmitFailed: string;
  commentLoadFailed: string;
  commentTurnstileRequired: string;
  commentUnavailable: string;
}

const copy: Record<Locale, LocalizedCopy> = {
  ru: {
    breadcrumbHome: 'Главная',
    breadcrumbSubmit: 'Отправить сон',
    authorAnonymous: 'Аноним',
    dreamSection: 'Сон',
    interpretationSection: 'Толкование',
    backToAnswers: 'Все опубликованные ответы',
    notFoundTitle: 'Страница не найдена',
    notFoundBody: 'Этот сон недоступен.',
    notFoundLink: 'Отправить сон',
    serverError: 'Не удалось загрузить сон.',
    siteName: 'Erazahan',
    relatedSymbolsTitle: 'Связанные символы',
    reactionsTitle: 'Реакции',
    reactionsIntro: 'Оцените полезность ответа.',
    reactionHelpful: 'Полезно',
    reactionInteresting: 'Интересно',
    reactionNotHelpful: 'Не помогло',
    reactionsLoading: 'Реакции загружаются…',
    reactionsSaving: 'Сохраняем…',
    reactionsSaved: 'Реакция сохранена.',
    reactionsLoadFailed: 'Не удалось загрузить реакции.',
    reactionsSaveFailed: 'Не удалось сохранить реакцию.',
    commentsTitle: 'Комментарии',
    commentsLoading: 'Комментарии загружаются…',
    commentsEmpty: 'Комментариев пока нет.',
    commentsAnonymous: 'Аноним',
    commentFormHeading: 'Оставить комментарий',
    commentModerationNote: 'Комментарий появится после проверки.',
    commentNameLabel: 'Имя или псевдоним',
    commentNameOptional: 'необязательно',
    commentNamePlaceholder: 'Как к вам обращаться',
    commentTextLabel: 'Комментарий',
    commentSubmit: 'Отправить комментарий',
    commentSending: 'Отправляем…',
    commentSuccess: 'Ваш комментарий отправлен и появится после проверки.',
    commentSubmitFailed: 'Не удалось отправить комментарий.',
    commentLoadFailed: 'Не удалось загрузить комментарии.',
    commentTurnstileRequired: 'Подтвердите, что вы не робот.',
    commentUnavailable: 'Отправка комментариев временно недоступна.',
  },
  en: {
    breadcrumbHome: 'Home',
    breadcrumbSubmit: 'Submit a Dream',
    authorAnonymous: 'Anonymous',
    dreamSection: 'Dream',
    interpretationSection: 'Interpretation',
    backToAnswers: 'All published answers',
    notFoundTitle: 'Page not found',
    notFoundBody: 'This dream is not available.',
    notFoundLink: 'Submit a dream',
    serverError: 'The dream could not be loaded.',
    siteName: 'Erazahan',
    relatedSymbolsTitle: 'Related symbols',
    reactionsTitle: 'Reactions',
    reactionsIntro: 'Rate how helpful this answer was.',
    reactionHelpful: 'Helpful',
    reactionInteresting: 'Interesting',
    reactionNotHelpful: 'Not helpful',
    reactionsLoading: 'Reactions are loading…',
    reactionsSaving: 'Saving…',
    reactionsSaved: 'Reaction saved.',
    reactionsLoadFailed: 'The reactions could not be loaded.',
    reactionsSaveFailed: 'The reaction could not be saved.',
    commentsTitle: 'Comments',
    commentsLoading: 'Comments are loading…',
    commentsEmpty: 'There are no comments yet.',
    commentsAnonymous: 'Anonymous',
    commentFormHeading: 'Leave a comment',
    commentModerationNote: 'Your comment will appear after moderation.',
    commentNameLabel: 'Name or nickname',
    commentNameOptional: 'optional',
    commentNamePlaceholder: 'How should we address you?',
    commentTextLabel: 'Comment',
    commentSubmit: 'Submit comment',
    commentSending: 'Sending…',
    commentSuccess: 'Your comment was submitted and will appear after moderation.',
    commentSubmitFailed: 'The comment could not be submitted.',
    commentLoadFailed: 'The comments could not be loaded.',
    commentTurnstileRequired: 'Please complete the security check.',
    commentUnavailable: 'Commenting is temporarily unavailable.',
  },
};

const INTL_LOCALE: Record<Locale, string> = { ru: 'ru-RU', en: 'en-US' };
const LOCALIZED_SUBMIT_PATH: Record<Locale, string> = { ru: '/ru/otpravit-son/', en: '/en/submit-dream/' };
const EMPTY_SYMBOL_INDEX: SymbolLocaleIndex = Object.freeze({ entries: Object.freeze({}) });

const getId = (value?: string | string[]): string | null => {
  const id = Array.isArray(value) ? value[0] : value;
  return id && /^[a-zA-Z0-9-]{1,100}$/.test(id) ? id : null;
};

const dreamTitle = (value: string): string => excerpt(value, 70);

const formatDate = (dream: LocalizedPublicDreamRecord, locale: Locale): string => {
  const value = dream.answered_at || dream.updated_at || dream.created_at;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : new Intl.DateTimeFormat(INTL_LOCALE[locale], { year: 'numeric', month: 'long', day: 'numeric' }).format(date);
};

const buildRelatedSymbols = (symbols: LocalizedSymbolLink[], labels: LocalizedCopy): string => {
  if (!symbols.length) return '';
  const items = symbols
    .map((item) => `<li class="min-w-0"><a href="${escapeHtml(item.path)}" class="group flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 transition hover:border-violet-300/40 hover:bg-white/[0.06]"><span class="font-semibold text-violet-200">${escapeHtml(item.symbol)}</span><span class="min-w-0 truncate text-sm text-slate-400">${escapeHtml(item.title)}</span></a></li>`)
    .join('');
  return `<section class="mt-8 min-w-0" aria-labelledby="related-symbols-title"><h2 id="related-symbols-title" class="font-display text-xl font-bold text-white">${escapeHtml(labels.relatedSymbolsTitle)}</h2><ul class="mt-4 grid min-w-0 gap-3 sm:grid-cols-2">${items}</ul></section>`;
};

const buildReactionsSection = (labels: LocalizedCopy): string => `
  <section class="mt-6 min-w-0 rounded-2xl border border-white/10 bg-white/[0.035] p-4 sm:p-5" aria-labelledby="reactions-title">
    <h2 id="reactions-title" class="font-display text-lg font-bold text-white">${escapeHtml(labels.reactionsTitle)}</h2>
    <p class="mt-1 text-sm leading-6 text-slate-400">${escapeHtml(labels.reactionsIntro)}</p>
    <div class="mt-4 grid min-w-0 grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:grid-cols-3" data-reaction-buttons>
      <button type="button" data-reaction="helpful" aria-pressed="false" class="min-h-11 min-w-0 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-left text-sm font-semibold text-slate-200 transition hover:border-violet-300/40 hover:bg-white/10 disabled:opacity-60"><span aria-hidden="true">👍</span> ${escapeHtml(labels.reactionHelpful)} <span data-reaction-count="helpful">0</span></button>
      <button type="button" data-reaction="interesting" aria-pressed="false" class="min-h-11 min-w-0 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-left text-sm font-semibold text-slate-200 transition hover:border-violet-300/40 hover:bg-white/10 disabled:opacity-60"><span aria-hidden="true">❤️</span> ${escapeHtml(labels.reactionInteresting)} <span data-reaction-count="interesting">0</span></button>
      <button type="button" data-reaction="not_helpful" aria-pressed="false" class="min-h-11 min-w-0 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-left text-sm font-semibold text-slate-200 transition hover:border-violet-300/40 hover:bg-white/10 disabled:opacity-60"><span aria-hidden="true">👎</span> ${escapeHtml(labels.reactionNotHelpful)} <span data-reaction-count="not_helpful">0</span></button>
    </div>
    <p class="mt-3 min-h-5 text-sm text-slate-400" data-reaction-message role="status" aria-live="polite">${escapeHtml(labels.reactionsLoading)}</p>
  </section>`;

const buildCommentsSection = (labels: LocalizedCopy, turnstile: TurnstileRenderConfig): string => `
  <section class="mt-6 min-w-0" aria-labelledby="comments-title">
    <h2 id="comments-title" class="font-display text-xl font-bold text-white"><span aria-hidden="true">💬</span> ${escapeHtml(labels.commentsTitle)} <span class="text-base font-medium text-slate-400" data-comment-count></span></h2>
    <p class="mt-4 text-sm text-slate-400" data-comments-status role="status">${escapeHtml(labels.commentsLoading)}</p>
    <div class="mt-4 min-w-0 space-y-3" data-comments-list></div>
    <form class="mt-6 min-w-0 rounded-2xl border border-white/10 bg-white/[0.035] p-4 sm:p-5" data-comment-form>
      <h3 class="font-display text-lg font-bold text-white">${escapeHtml(labels.commentFormHeading)}</h3>
      <p class="mt-1 text-sm leading-6 text-slate-400">${escapeHtml(labels.commentModerationNote)}</p>
      <label for="comment-name" class="mt-4 block text-sm font-semibold text-slate-200">${escapeHtml(labels.commentNameLabel)} <span class="font-normal text-slate-500">(${escapeHtml(labels.commentNameOptional)})</span></label>
      <input id="comment-name" name="name" type="text" maxlength="80" autocomplete="nickname" placeholder="${escapeHtml(labels.commentNamePlaceholder)}" class="mt-2 min-h-11 w-full max-w-full rounded-xl border border-white/10 bg-night-950/70 px-4 text-base text-white placeholder:text-slate-500 outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-500/20" />
      <div class="absolute h-px w-px overflow-hidden opacity-0" aria-hidden="true">
        <label for="comment-website">Website</label>
        <input id="comment-website" name="website" type="text" tabindex="-1" autocomplete="off" />
      </div>
      <label for="comment-text" class="mt-4 block text-sm font-semibold text-slate-200">${escapeHtml(labels.commentTextLabel)}</label>
      <textarea id="comment-text" name="comment_text" rows="5" minlength="3" maxlength="2000" required class="mt-2 min-h-32 w-full max-w-full resize-y rounded-xl border border-white/10 bg-night-950/70 p-4 text-base leading-7 text-white outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-500/20"></textarea>
      ${turnstile.ready ? `<div data-comment-turnstile class="mt-4 min-h-16"></div>` : `<p class="mt-4 rounded-xl border border-amber-400/20 bg-amber-400/5 px-4 py-3 text-sm leading-6 text-amber-100">${escapeHtml(labels.commentUnavailable)}</p>`}
      ${turnstile.ready ? `<button type="submit" class="mt-4 min-h-12 w-full rounded-xl bg-violet-600 px-5 font-semibold text-white transition hover:bg-violet-500 disabled:cursor-wait disabled:opacity-60 sm:w-auto">${escapeHtml(labels.commentSubmit)}</button>` : `<button type="submit" disabled class="mt-4 min-h-12 w-full cursor-not-allowed rounded-xl bg-violet-600/60 px-5 font-semibold text-white opacity-60 sm:w-auto">${escapeHtml(labels.commentSubmit)}</button>`}
      <p class="mt-3 hidden rounded-xl border px-4 py-3 text-sm" data-comment-message role="status" aria-live="polite"></p>
    </form>
  </section>`;

const engagementScriptTop = (locale: Locale, labels: LocalizedCopy, turnstile: TurnstileRenderConfig): string => `
      const article = document.querySelector('[data-dream-id]');
      const dreamId = article instanceof HTMLElement ? article.dataset.dreamId || '' : '';
      const locale = ${JSON.stringify(locale)};
      const copy = ${JSON.stringify({ anonymous: labels.commentsAnonymous, emptyComments: labels.commentsEmpty, loadingComments: labels.commentsLoading, loadFailed: labels.commentLoadFailed, submitting: labels.commentSending, success: labels.commentSuccess, submitFailed: labels.commentSubmitFailed, turnstileRequired: labels.commentTurnstileRequired, reactionsLoading: labels.reactionsLoading, reactionsSaving: labels.reactionsSaving, reactionsSaved: labels.reactionsSaved, reactionsLoadFailed: labels.reactionsLoadFailed, reactionsSaveFailed: labels.reactionsSaveFailed })};
      const reactionMessage = document.querySelector('[data-reaction-message]');
      const reactionButtons = Array.from(document.querySelectorAll('[data-reaction]'));
      const commentsStatus = document.querySelector('[data-comments-status]');
      const commentsList = document.querySelector('[data-comments-list]');
      const commentCount = document.querySelector('[data-comment-count]');
      const commentForm = document.querySelector('[data-comment-form]');
      const commentMessage = document.querySelector('[data-comment-message]');
      let visitorKey = '';

      const turnstileReady = ${JSON.stringify(turnstile.ready)};
      const turnstileSiteKey = ${JSON.stringify(turnstile.siteKey)};
      let turnstileWidgetId = '';
      const turnstileContainer = document.querySelector('[data-comment-turnstile]');
      if (turnstileReady && turnstileSiteKey && turnstileContainer) {
        const ts = document.createElement('script');
        ts.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        ts.async = true;
        ts.defer = true;
        ts.onload = () => {
          if (window.turnstile && turnstileContainer) {
            turnstileWidgetId = window.turnstile.render(turnstileContainer, { sitekey: turnstileSiteKey, action: 'dream_comment', theme: 'dark' });
          }
        };
        document.head.appendChild(ts);
      }

      const createVisitorKey = () => {
        if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 15) | 64;
        bytes[8] = (bytes[8] & 63) | 128;
        const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
        return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
      };

      try {
        visitorKey = localStorage.getItem('dream-reaction-visitor-key') || '';
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(visitorKey)) {
          visitorKey = createVisitorKey();
          localStorage.setItem('dream-reaction-visitor-key', visitorKey);
        }
      } catch {
        visitorKey = createVisitorKey();
      }

      const setReactionState = (button, active) => {
        button.setAttribute('aria-pressed', String(active));
        button.classList.toggle('border-violet-300/60', active);
        button.classList.toggle('bg-violet-400/15', active);
        button.classList.toggle('text-white', active);
      };

      const loadReactions = async () => {
        try {
          const response = await fetch('/api/dream-reactions?dream_id=' + encodeURIComponent(dreamId) + '&locale=' + encodeURIComponent(locale) + '&visitor_key=' + encodeURIComponent(visitorKey));
          const result = await response.json();
          if (!response.ok || !result.ok) throw new Error(result.error || copy.reactionsLoadFailed);
          reactionButtons.forEach((button) => {
            const type = button.getAttribute('data-reaction') || '';
            const count = button.querySelector('[data-reaction-count]');
            if (count) count.textContent = String(result.counts[type] || 0);
            setReactionState(button, result.active.includes(type));
          });
          if (reactionMessage) reactionMessage.textContent = '';
        } catch (error) {
          if (reactionMessage) reactionMessage.textContent = error instanceof Error ? error.message : copy.reactionsLoadFailed;
        }
      };

      reactionButtons.forEach((button) => button.addEventListener('click', async () => {
        const reactionType = button.getAttribute('data-reaction') || '';
        button.disabled = true;
        if (reactionMessage) reactionMessage.textContent = copy.reactionsSaving;
        try {
          const response = await fetch('/api/dream-reactions', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ dream_id: dreamId, reaction_type: reactionType, visitor_key: visitorKey, locale }),
          });
          const result = await response.json();
          if (!response.ok || !result.ok) throw new Error(result.error || copy.reactionsSaveFailed);
          const count = button.querySelector('[data-reaction-count]');
          if (count) count.textContent = String(result.count);
          setReactionState(button, result.active);
          if (reactionMessage) reactionMessage.textContent = copy.reactionsSaved;
        } catch (error) {
          if (reactionMessage) reactionMessage.textContent = error instanceof Error ? error.message : copy.reactionsSaveFailed;
        } finally {
          button.disabled = false;
        }
      }));`;

const engagementScriptBottom = (labels: LocalizedCopy): string => `
      const loadComments = async () => {
        if (!commentsList || !commentsStatus) return;
        commentsStatus.hidden = false;
        commentsStatus.textContent = copy.loadingComments;
        commentsList.replaceChildren();
        try {
          const response = await fetch('/api/dream-comments?dream_id=' + encodeURIComponent(dreamId) + '&locale=' + encodeURIComponent(locale));
          const result = await response.json();
          if (!response.ok || !result.ok) throw new Error(result.error || copy.loadFailed);
          if (commentCount) commentCount.textContent = '· ' + String(result.count);
          if (!result.comments.length) {
            commentsStatus.textContent = copy.emptyComments;
            return;
          }
          commentsStatus.hidden = true;
          result.comments.forEach((comment) => {
            const item = document.createElement('article');
            item.className = 'min-w-0 rounded-xl border border-white/10 bg-white/[0.03] p-4';
            const meta = document.createElement('div');
            meta.className = 'flex flex-wrap items-center gap-2 text-sm text-slate-400';
            const name = document.createElement('strong');
            name.className = 'font-semibold text-violet-200';
            name.textContent = comment.name || copy.anonymous;
            const date = document.createElement('time');
            date.dateTime = comment.created_at;
            const parsedDate = new Date(comment.created_at);
            date.textContent = Number.isNaN(parsedDate.getTime()) ? '' : parsedDate.toLocaleDateString(locale === 'ru' ? 'ru-RU' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric' });
            const text = document.createElement('p');
            text.className = 'mt-2 whitespace-pre-wrap break-words leading-7 text-slate-300 [overflow-wrap:anywhere]';
            text.textContent = comment.comment_text;
            meta.append(name, date);
            item.append(meta, text);
            commentsList.append(item);
          });
        } catch (error) {
          commentsStatus.textContent = error instanceof Error ? error.message : copy.loadFailed;
        }
      };

      commentForm?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        if (!(form instanceof HTMLFormElement)) return;
        if (!turnstileReady) return;
        const submit = form.querySelector('button[type="submit"]');
        const data = new FormData(form);
        const turnstileToken = turnstileWidgetId && window.turnstile ? window.turnstile.getResponse(turnstileWidgetId) || '' : '';
        if (!turnstileToken) {
          if (commentMessage) {
            commentMessage.textContent = copy.turnstileRequired;
            commentMessage.className = 'mt-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200';
          }
          if (window.turnstile && turnstileWidgetId) { try { window.turnstile.reset(turnstileWidgetId); } catch { /* noop */ } }
          return;
        }
        if (submit) submit.disabled = true;
        if (commentMessage) {
          commentMessage.textContent = copy.submitting;
          commentMessage.className = 'mt-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-slate-300';
        }
        try {
          const response = await fetch('/api/dream-comments', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ dream_id: dreamId, name: data.get('name'), comment_text: data.get('comment_text'), website: data.get('website'), locale, turnstile_token: turnstileToken }),
          });
          const result = await response.json();
          if (!response.ok || !result.ok) throw new Error(result.error || copy.submitFailed);
          const commentText = form.elements.namedItem('comment_text');
          if (commentText instanceof HTMLTextAreaElement) commentText.value = '';
          if (commentMessage) {
            commentMessage.textContent = copy.success;
            commentMessage.className = 'mt-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200';
          }
        } catch (error) {
          if (commentMessage) {
            commentMessage.textContent = error instanceof Error ? error.message : copy.submitFailed;
            commentMessage.className = 'mt-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200';
          }
        } finally {
          if (window.turnstile && turnstileWidgetId) { try { window.turnstile.reset(turnstileWidgetId); } catch { /* noop */ } }
          if (submit) submit.disabled = false;
        }
      });

      loadReactions();
      loadComments();`;

const buildEngagement = (locale: Locale, labels: LocalizedCopy, turnstile: TurnstileRenderConfig): string =>
  buildReactionsSection(labels)
  + buildCommentsSection(labels, turnstile)
  + '<script>\n(() => {\n'
  + engagementScriptTop(locale, labels, turnstile)
  + engagementScriptBottom(labels)
  + '\n})();\n</script>';

const buildLocalizedAnswerPage = (
  baseHtml: string,
  dream: LocalizedPublicDreamRecord,
  locale: Locale,
  requestUrl: URL,
  symbols: LocalizedSymbolLink[],
  turnstile: TurnstileRenderConfig,
): string => {
  const labels = copy[locale];
  const title = dreamTitle(dream.dream_text);
  const description = excerpt(`${dream.dream_text} ${dream.answer_text.replace(/[*\[\]()]/g, '')}`, 160);
  const date = formatDate(dream, locale);
  const canonical = new URL(localizedDreamAnswerPath(locale, dream.id), requestUrl).toString();
  const author = dream.name?.trim() || labels.authorAnonymous;
  const dateTime = dream.answered_at || dream.updated_at || dream.created_at;
  const submitPath = LOCALIZED_SUBMIT_PATH[locale];

  const detailMain = `
    <article class="reveal mx-auto max-w-3xl min-w-0 px-4 py-8 sm:px-6 sm:py-12" style="overflow-wrap:anywhere" data-dream-id="${escapeHtml(dream.id)}">
      <nav class="text-sm text-slate-400"><a href="/${locale}/" class="transition hover:text-white">${escapeHtml(labels.breadcrumbHome)}</a><span aria-hidden="true"> / </span><a href="${escapeHtml(submitPath)}" class="transition hover:text-white">${escapeHtml(labels.breadcrumbSubmit)}</a></nav>
      <h1 class="mt-4 font-display text-[1.625rem] font-bold leading-tight text-white sm:text-4xl">${escapeHtml(title)}</h1>
      <div class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-6 text-slate-400">
        <span class="font-medium text-violet-200">${escapeHtml(author)}</span>${date ? `<span aria-hidden="true">·</span><time datetime="${escapeHtml(dateTime)}">${escapeHtml(date)}</time>` : ''}
      </div>
      <section class="mt-6 min-w-0 rounded-xl border border-violet-300/15 bg-night-950/40 p-4 sm:p-5">
        <h2 class="text-sm font-semibold tracking-wide text-violet-200">${escapeHtml(labels.dreamSection)}</h2>
        <p class="mt-2 text-base leading-8 text-slate-300">${renderPlainText(dream.dream_text)}</p>
      </section>
      <section class="mt-8 min-w-0 rounded-2xl border border-white/10 border-l-2 bg-violet-400/[0.08] p-4 sm:p-5" style="border-left-color:#C8A96B">
        <h2 class="text-sm font-semibold tracking-wide" style="color:#D2B57A">${escapeHtml(labels.interpretationSection)}</h2>
        <div class="mt-2 space-y-4 text-base leading-7 text-slate-200 [overflow-wrap:anywhere]">${renderMarkdown(dream.answer_text)}</div>
      </section>
      ${buildRelatedSymbols(symbols, labels)}
      ${buildEngagement(locale, labels, turnstile)}
      <a href="${escapeHtml(submitPath)}" class="mt-6 inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-white/10 bg-white/5 px-5 py-3 text-base font-semibold text-slate-200 transition hover:bg-white/10 sm:w-auto">${escapeHtml(labels.backToAnswers)}</a>
    </article>`;

  let html = /<meta\s+name=["']robots["'][^>]*>/i.test(baseHtml)
    ? baseHtml.replace(/<meta\s+name=["']robots["'][^>]*>/i, '<meta name="robots" content="noindex, nofollow" />')
    : baseHtml.replace(/<\/head>/i, '<meta name="robots" content="noindex, nofollow" /></head>');
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)} — ${escapeHtml(labels.siteName)}</title>`);
  html = html.replace(/<meta name="description" content="[^"]*"\s*\/?>/i, `<meta name="description" content="${escapeHtml(description)}" />`);
  html = html.replace(/<link rel="canonical" href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${escapeHtml(canonical)}" />`);
  html = html.replace(/<meta property="og:title" content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${escapeHtml(title)} — ${escapeHtml(labels.siteName)}" />`);
  html = html.replace(/<meta property="og:description" content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${escapeHtml(description)}" />`);
  html = html.replace(/<meta property="og:url" content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${escapeHtml(canonical)}" />`);
  html = html.replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${escapeHtml(title)} — ${escapeHtml(labels.siteName)}" />`);
  html = html.replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${escapeHtml(description)}" />`);
  html = html.replace(/<main class="flex-1">[\s\S]*?<\/main>/i, `<main class="flex-1">${detailMain}</main>`);
  return html;
};

const localizedPageNotFound = (locale: Locale): Response => {
  const labels = copy[locale];
  const html = `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(labels.notFoundTitle)}</title></head><body><main><h1>${escapeHtml(labels.notFoundTitle)}</h1><p>${escapeHtml(labels.notFoundBody)}</p><a href="${LOCALIZED_SUBMIT_PATH[locale]}">${escapeHtml(labels.notFoundLink)}</a></main></body></html>`;
  return new Response(html, {
    status: 404,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' },
  });
};

const localizedServerError = (locale: Locale): Response =>
  new Response(copy[locale].serverError, {
    status: 503,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });

export async function handleLocalizedDreamAnswer(
  { request, env, params }: LocalizedDreamAnswerContext,
  locale: Locale,
): Promise<Response> {
  const id = getId(params.id);
  if (!id) return localizedPageNotFound(locale);
  if (!isLocalizedDreamPublicationEnabled(env.DREAM_PUBLICATION_LOCALIZED_ENABLED)) return localizedPageNotFound(locale);

  let dream: LocalizedPublicDreamRecord | null;
  try {
    dream = await findLocalizedPublicDream(env.DREAMS_DB, id, locale);
  } catch {
    return localizedServerError(locale);
  }
  if (!dream) return localizedPageNotFound(locale);

  const baseUrl = new URL(LOCALIZED_SUBMIT_PATH[locale], request.url);
  const baseResponse = await env.ASSETS.fetch(new Request(baseUrl, request));
  if (!baseResponse.ok) return localizedServerError(locale);

  // Related symbols are best-effort: a missing/invalid asset or a DB failure
  // must never break the answer page, so failures fall back to no symbols.
  let symbols: LocalizedSymbolLink[] = [];
  try {
    const symbolResponse = await env.ASSETS.fetch(new Request(new URL('/dream-symbol-locale-index.json', request.url)));
    const index = symbolResponse.ok ? parseSymbolLocaleIndex(await symbolResponse.json()) : EMPTY_SYMBOL_INDEX;
    const links = await listDreamSymbolLinks(env.DREAMS_DB, dream.id);
    symbols = selectLocalizedSymbolLinks(locale, links, index);
  } catch {
    symbols = [];
  }

  const turnstile: TurnstileRenderConfig = { ready: isTurnstileReady(env), siteKey: getPublicTurnstileSiteKey(env) };
  const html = buildLocalizedAnswerPage(await baseResponse.text(), dream, locale, new URL(request.url), symbols, turnstile);
  return new Response(html, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' },
  });
}
