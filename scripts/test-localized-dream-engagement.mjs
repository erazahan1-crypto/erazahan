import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { onRequestGet as commentsGet, onRequestPost as commentsPost } from '../functions/api/dream-comments.ts';
import { onRequestGet as reactionsGet, onRequestPost as reactionsPost } from '../functions/api/dream-reactions.ts';
import { onRequestGet as ruDetail } from '../functions/ru/otpravit-son/[id].ts';
import { onRequestGet as enDetail } from '../functions/en/submit-dream/[id].ts';
import { onRequestGet as hyDetail } from '../functions/chgtnvac-erazner/[id].ts';
import { onRequestPost as updateDream } from '../functions/api/admin/dreams/[id].ts';
import { scanContentStore } from '../src/lib/content-source/multilingual-store.mjs';
import { buildDreamSymbolLocaleIndex } from '../src/lib/content-source/dream-symbol-locale-index.mjs';

const database = new DatabaseSync(':memory:');
for (const name of readdirSync('migrations').filter((entry) => /^\d{4}_.+\.sql$/.test(entry)).sort()) {
  database.exec(readFileSync(`migrations/${name}`, 'utf8'));
}

const now = '2026-12-12T12:00:00.000Z';

const insertDream = ({ id, locale = 'hy', status = 'answered', answer = 'Synthetic public answer.' }) => {
  database.prepare(`
    INSERT INTO dream_submissions
      (id, name, email, dream_text, locale, status, answer_text, ai_draft, created_at, updated_at, answered_at, seo_index, featured_home)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)
  `).run(
    id, `Visitor ${id}`, `${id}@private.example.test`, `ORIGINAL_CONFIDENTIAL_${id}`, locale, status,
    answer, `PRIVATE_AI_DRAFT_${id}`, now, now, status === 'answered' ? now : null,
  );
};
const consent = (id) => database.prepare('UPDATE dream_submissions SET publication_consent_at = ?, publication_consent_version = ? WHERE id = ?').run(now, '2026-12-12', id);
const setPublicText = (id, value) => database.prepare('UPDATE dream_submissions SET public_dream_text = ? WHERE id = ?').run(value, id);
const setRevoked = (id) => database.prepare('UPDATE dream_submissions SET publication_consent_revoked_at = ? WHERE id = ?').run(now, id);

const symbolIndex = JSON.stringify({
  schema_version: 1,
  entries: {
    crow: { ru: { path: '/ru/vorona/', title: 'Ворона' }, en: { path: '/en/crow/', title: 'Crow' } },
    snake: { ru: { path: '/ru/zmeya/', title: 'Змея' } },
    'bad-path': { ru: { path: 'javascript:alert(1)', title: 'bad' } },
    'wrong-locale': { en: { path: '/ru/fake/', title: 'wrong' } },
  },
});

const makeBase = (lang) => `<!doctype html><html lang="${lang}"><head><meta charset="UTF-8"><title>base</title><meta name="description" content="base"><link rel="canonical" href="https://erazahan.info/"><meta name="robots" content="noindex, nofollow"><meta property="og:title" content="base"><meta property="og:description" content="base"><meta property="og:url" content="https://erazahan.info/"><meta name="twitter:title" content="base"><meta name="twitter:description" content="base"></head><body><main class="flex-1">BASE</main></body></html>`;

const makeEnv = (extra = {}) => ({
  DREAMS_DB: {
    prepare(query) {
      let values = [];
      const statement = {
        bind(...nextValues) { values = nextValues; return statement; },
        all: async () => ({ results: database.prepare(query).all(...values) }),
        first: async () => database.prepare(query).get(...values) ?? null,
        run: async () => ({ meta: { changes: Number(database.prepare(query).run(...values).changes) } }),
      };
      return statement;
    },
  },
  ASSETS: {
    async fetch(request) {
      const pathname = new URL(request.url).pathname;
      if (pathname === '/dream-symbol-locale-index.json') {
        return new Response(symbolIndex, { status: 200, headers: { 'content-type': 'application/json' } });
      }
      const lang = pathname.startsWith('/en/') ? 'en' : 'ru';
      return new Response(makeBase(lang), { status: 200 });
    },
  },
  TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  TURNSTILE_ALLOW_TEST_KEYS: 'true',
  ...extra,
});

const env = makeEnv();
const onEnv = makeEnv({ DREAM_PUBLICATION_LOCALIZED_ENABLED: 'true' });
const base = 'https://erazahan.info';
const jsonRequest = (path, body) => new Request(`${base}${path}`, {
  method: 'POST',
  headers: { origin: base, 'content-type': 'application/json' },
  body: JSON.stringify({ turnstile_token: 'test-token', ...body }),
});
const detail = (handler, id, e) => handler({ request: new Request(`${base}/${id}/`), env: e, params: { id } });
const visitor = (key = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee') => key;

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  if (String(url) === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
    return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  throw new Error('unexpected fetch: ' + url);
};

// Fixtures.
insertDream({ id: 'hy-comments' });
insertDream({ id: 'hy-reactions' });
insertDream({ id: 'ru-public', locale: 'ru' });
insertDream({ id: 'en-public', locale: 'en' });
consent('ru-public'); setPublicText('ru-public', 'REDACTED_RU ru-public');
consent('en-public'); setPublicText('en-public', 'REDACTED_EN en-public');

insertDream({ id: 'ru-pending', locale: 'ru', status: 'pending', answer: null });
insertDream({ id: 'ru-rejected', locale: 'ru', status: 'rejected', answer: null });
insertDream({ id: 'ru-no-consent', locale: 'ru' });
setPublicText('ru-no-consent', 'REDACTED_RU_NOCONSENT ru-no-consent');
insertDream({ id: 'ru-revoked', locale: 'ru' });
consent('ru-revoked'); setPublicText('ru-revoked', 'REDACTED_RU_REVOKED ru-revoked'); setRevoked('ru-revoked');
insertDream({ id: 'ru-no-text', locale: 'ru' });
consent('ru-no-text');

// Related symbol links: only 'crow' and 'snake' have valid published RU translations.
for (const [idx, slug] of ['crow', 'snake', 'no-translation', 'bad-path', 'wrong-locale'].entries()) {
  database.prepare('INSERT INTO dream_symbol_links (id, dream_id, symbol_text, post_slug, post_title, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(`link-${idx}`, 'ru-public', `Symbol ${slug}`, slug, `Title ${slug}`, now);
}

// 1. HY comments: pending -> approved moderation workflow, no email leak.
let res = await commentsPost({ request: jsonRequest('/api/dream-comments', { dream_id: 'hy-comments', name: 'Ani', comment_text: 'First HY comment' }), env });
assert.equal(res.status, 201);
assert.equal(database.prepare("SELECT status FROM dream_comments WHERE dream_id = 'hy-comments'").get().status, 'pending');
res = await commentsGet({ request: new Request(`${base}/api/dream-comments?dream_id=hy-comments`), env });
assert.equal(res.status, 200);
let body = await res.json();
assert.equal(body.count, 0, 'pending comments are not public');
database.prepare("UPDATE dream_comments SET status = 'approved' WHERE dream_id = 'hy-comments'").run();
res = await commentsGet({ request: new Request(`${base}/api/dream-comments?dream_id=hy-comments`), env });
body = await res.json();
assert.equal(body.count, 1);
assert.equal(body.comments[0].comment_text, 'First HY comment');
assert.equal(body.comments[0].name, 'Ani');
assert.doesNotMatch(JSON.stringify(body), /private\.example\.test|email/i);

// 2. HY reactions: toggle + duplicate visitor protection.
res = await reactionsPost({ request: jsonRequest('/api/dream-reactions', { dream_id: 'hy-reactions', reaction_type: 'helpful', visitor_key: visitor('00000000-0000-4000-8000-000000000001') }), env });
assert.equal(res.status, 200);
body = await res.json();
assert.equal(body.active, true); assert.equal(body.count, 1);
res = await reactionsPost({ request: jsonRequest('/api/dream-reactions', { dream_id: 'hy-reactions', reaction_type: 'helpful', visitor_key: visitor('00000000-0000-4000-8000-000000000001') }), env });
body = await res.json();
assert.equal(body.active, false); assert.equal(body.count, 0, 'toggle off');
res = await reactionsPost({ request: jsonRequest('/api/dream-reactions', { dream_id: 'hy-reactions', reaction_type: 'interesting', visitor_key: visitor('00000000-0000-4000-8000-000000000002') }), env });
body = await res.json();
assert.equal(body.count, 1);
res = await reactionsPost({ request: jsonRequest('/api/dream-reactions', { dream_id: 'hy-reactions', reaction_type: 'nope', visitor_key: visitor() }), env });
assert.equal(res.status, 400);
res = await reactionsPost({ request: jsonRequest('/api/dream-reactions', { dream_id: 'hy-reactions', reaction_type: 'helpful', visitor_key: 'not-a-uuid' }), env });
assert.equal(res.status, 400);

// 3. Activation guard OFF: localized comments/reactions are unavailable, HY stays working.
for (const [path, id] of [['ru', 'ru-public'], ['en', 'en-public']]) {
  assert.equal((await commentsGet({ request: new Request(`${base}/api/dream-comments?dream_id=${id}&locale=${path}`), env })).status, 404, `comments OFF ${path}`);
  assert.equal((await reactionsGet({ request: new Request(`${base}/api/dream-reactions?dream_id=${id}&locale=${path}`), env })).status, 404, `reactions OFF ${path}`);
  assert.equal((await commentsPost({ request: jsonRequest('/api/dream-comments', { dream_id: id, comment_text: 'legit comment', locale: path }), env })).status, 404, `comment POST OFF ${path}`);
  assert.equal((await reactionsPost({ request: jsonRequest('/api/dream-reactions', { dream_id: id, reaction_type: 'helpful', visitor_key: visitor(), locale: path }), env })).status, 404, `reaction POST OFF ${path}`);
}

// 4. ON: RU/EN comments + reactions work and are locale-isolated.
res = await commentsPost({ request: jsonRequest('/api/dream-comments', { dream_id: 'ru-public', name: 'Мария', comment_text: 'Русский комментарий', locale: 'ru' }), env: onEnv });
assert.equal(res.status, 201);
res = await reactionsPost({ request: jsonRequest('/api/dream-reactions', { dream_id: 'ru-public', reaction_type: 'helpful', visitor_key: visitor('00000000-0000-4000-8000-000000000003'), locale: 'ru' }), env: onEnv });
assert.equal(res.status, 200);
assert.equal((await commentsGet({ request: new Request(`${base}/api/dream-comments?dream_id=ru-public&locale=en`), env: onEnv })).status, 404);
assert.equal((await reactionsGet({ request: new Request(`${base}/api/dream-reactions?dream_id=ru-public&locale=en`), env: onEnv })).status, 404);
assert.equal((await commentsPost({ request: jsonRequest('/api/dream-comments', { dream_id: 'ru-public', comment_text: 'legit comment', locale: 'en' }), env: onEnv })).status, 404);
assert.equal((await reactionsPost({ request: jsonRequest('/api/dream-reactions', { dream_id: 'ru-public', reaction_type: 'helpful', visitor_key: visitor(), locale: 'en' }), env: onEnv })).status, 404);

// 5. Invalid locale values are rejected without enumeration.
for (const locale of ['de', 'HY', 'ru-RU', 'en-US']) {
  assert.equal((await commentsGet({ request: new Request(`${base}/api/dream-comments?dream_id=ru-public&locale=${locale}`), env: onEnv })).status, 404, `comments invalid locale ${locale}`);
  assert.equal((await reactionsGet({ request: new Request(`${base}/api/dream-reactions?dream_id=ru-public&locale=${locale}`), env: onEnv })).status, 404, `reactions invalid locale ${locale}`);
}

// 6. Unpublished / revoked / missing public text records return 404 for engagement.
for (const id of ['ru-pending', 'ru-rejected', 'ru-no-consent', 'ru-revoked', 'ru-no-text']) {
  assert.equal((await commentsGet({ request: new Request(`${base}/api/dream-comments?dream_id=${id}&locale=ru`), env: onEnv })).status, 404, `comments ${id}`);
  assert.equal((await reactionsGet({ request: new Request(`${base}/api/dream-reactions?dream_id=${id}&locale=ru`), env: onEnv })).status, 404, `reactions ${id}`);
  assert.equal((await commentsPost({ request: jsonRequest('/api/dream-comments', { dream_id: id, comment_text: 'legit comment', locale: 'ru' }), env: onEnv })).status, 404, `comment POST ${id}`);
  assert.equal((await reactionsPost({ request: jsonRequest('/api/dream-reactions', { dream_id: id, reaction_type: 'helpful', visitor_key: visitor(), locale: 'ru' }), env: onEnv })).status, 404, `reaction POST ${id}`);
}

// 7. HTML/SQL injection are rejected or inert; no email leaks.
res = await commentsPost({ request: jsonRequest('/api/dream-comments', { dream_id: 'ru-public', comment_text: '<script>alert(1)</script>', locale: 'ru' }), env: onEnv });
assert.equal(res.status, 400);
res = await commentsPost({ request: jsonRequest('/api/dream-comments', { dream_id: 'ru-public', name: '<b>bold</b>', comment_text: 'legit', locale: 'ru' }), env: onEnv });
assert.equal(res.status, 400);
res = await commentsPost({ request: jsonRequest('/api/dream-comments', { dream_id: "ru-public' OR 1=1 --", comment_text: 'legit', locale: 'ru' }), env: onEnv });
assert.equal(res.status, 400);
body = await (await commentsGet({ request: new Request(`${base}/api/dream-comments?dream_id=ru-public&locale=ru`), env: onEnv })).json();
assert.doesNotMatch(JSON.stringify(body), /private\.example\.test|PRIVATE_AI_DRAFT/);

// 8. Related symbols: only published localized translations render, no broken/foreign links.
const ruRes = await detail(ruDetail, 'ru-public', onEnv);
assert.equal(ruRes.status, 200);
const ruHtml = await ruRes.text();
assert.match(ruHtml, /Связанные символы/);
assert.match(ruHtml, /href="\/ru\/vorona\/"/);
assert.match(ruHtml, /href="\/ru\/zmeya\/"/);
assert.doesNotMatch(ruHtml, /no-translation|javascript:|wrong-locale|href="\/ru\/fake\/"/);
assert.doesNotMatch(ruHtml, /SECRET|private\.example\.test|PRIVATE_AI_DRAFT|publication_consent/);
assert.match(ruHtml, /Реакции|Комментарии|Оставить комментарий/);
assert.match(ruHtml, /locale=/);

const enRes = await detail(enDetail, 'en-public', onEnv);
assert.equal(enRes.status, 200);
const enHtml = await enRes.text();
assert.match(enHtml, /Related symbols|Reactions|Comments|Leave a comment/);

// 9. HY detail page is unchanged and still renders its Armenian engagement.
const hyRes = await detail(hyDetail, 'hy-comments', env);
assert.equal(hyRes.status, 200);
const hyHtml = await hyRes.text();
assert.match(hyHtml, /Արձագանքներ|Մեկնաբանություններ/);
assert.doesNotMatch(hyHtml, /related-symbols-title|Связанные символы/);

// 10. Concurrent withdrawal: engagement becomes unavailable and rows are retained.
insertDream({ id: 'ru-withdraw', locale: 'ru' });
consent('ru-withdraw'); setPublicText('ru-withdraw', 'REDACTED_RU_WITHDRAW ru-withdraw');
res = await commentsPost({ request: jsonRequest('/api/dream-comments', { dream_id: 'ru-withdraw', comment_text: 'before withdraw', locale: 'ru' }), env: onEnv });
assert.equal(res.status, 201);
res = await reactionsPost({ request: jsonRequest('/api/dream-reactions', { dream_id: 'ru-withdraw', reaction_type: 'helpful', visitor_key: visitor('00000000-0000-4000-8000-000000000004'), locale: 'ru' }), env: onEnv });
assert.equal(res.status, 200);
setRevoked('ru-withdraw');
assert.equal((await commentsGet({ request: new Request(`${base}/api/dream-comments?dream_id=ru-withdraw&locale=ru`), env: onEnv })).status, 404);
assert.equal((await reactionsGet({ request: new Request(`${base}/api/dream-reactions?dream_id=ru-withdraw&locale=ru`), env: onEnv })).status, 404);
assert.equal((await commentsPost({ request: jsonRequest('/api/dream-comments', { dream_id: 'ru-withdraw', comment_text: 'after withdraw', locale: 'ru' }), env: onEnv })).status, 404);
assert.equal((await reactionsPost({ request: jsonRequest('/api/dream-reactions', { dream_id: 'ru-withdraw', reaction_type: 'interesting', visitor_key: visitor('00000000-0000-4000-8000-000000000005'), locale: 'ru' }), env: onEnv })).status, 404);
assert.equal(database.prepare('SELECT COUNT(*) AS c FROM dream_comments WHERE dream_id = ?').get('ru-withdraw').c, 1, 'comments are retained after withdrawal');
assert.equal(database.prepare('SELECT COUNT(*) AS c FROM dream_reactions WHERE dream_id = ?').get('ru-withdraw').c, 1, 'reactions are retained after withdrawal');

// 11. Published RU/EN draft must not silently replace the public answer (atomic).
const adminEnv = { ...onEnv, DREAM_PUBLICATION_LOCALIZED_ENABLED: 'true' };
const admin = (id, bodyPayload) => updateDream({ request: jsonRequest(`/api/admin/dreams/${id}`, bodyPayload), env: adminEnv, params: { id } });
insertDream({ id: 'ru-draft-guard', locale: 'ru' });
consent('ru-draft-guard'); setPublicText('ru-draft-guard', 'REDACTED_RU_DRAFT_GUARD ru-draft-guard');
database.prepare("UPDATE dream_submissions SET status = 'answered', answered_at = ?, answer_text = ? WHERE id = ?").run(now, 'Published RU answer.', 'ru-draft-guard');
let adminRes = await admin('ru-draft-guard', { action: 'draft', answer_text: 'Sneaky public overwrite.' });
assert.equal(adminRes.status, 409);
assert.equal(database.prepare('SELECT answer_text FROM dream_submissions WHERE id = ?').get('ru-draft-guard').answer_text, 'Published RU answer.');
insertDream({ id: 'hy-draft-guard', locale: 'hy' });
adminRes = await admin('hy-draft-guard', { action: 'draft', answer_text: 'HY draft overwrite is allowed.' });
assert.equal(adminRes.status, 200);
assert.equal(database.prepare('SELECT answer_text FROM dream_submissions WHERE id = ?').get('hy-draft-guard').answer_text, 'HY draft overwrite is allowed.');

// 12. cache-control on dynamic engagement endpoints.
for (const r of [
  await commentsGet({ request: new Request(`${base}/api/dream-comments?dream_id=hy-comments`), env }),
  await reactionsGet({ request: new Request(`${base}/api/dream-reactions?dream_id=hy-reactions`), env }),
]) assert.equal(r.headers.get('cache-control'), 'no-store');

// 13. The published-only symbol index exposes no drafts, internal, or personal data.
const realRepository = scanContentStore('src/data/content/dreams');
const realIndex = buildDreamSymbolLocaleIndex(realRepository);
const serialized = JSON.stringify(realIndex);
assert.doesNotMatch(serialized, /"draft"|SECRET|@|publication_consent|PRIVATE/i);
for (const [slug, locales] of Object.entries(realIndex.entries)) {
  assert.match(slug, /^[^/\s?#%\\\u0000-\u001f\u007f]{1,300}$/);
  for (const [locale, entry] of Object.entries(locales)) {
    assert.match(entry.path, new RegExp(`^/${locale}/[^/?#\\s]+/$`), `${slug}/${locale} path is safe`);
    assert.ok(entry.title.trim(), `${slug}/${locale} title is non-empty`);
  }
}

globalThis.fetch = originalFetch;
database.close();
console.log('Localized dream engagement: HY/RU/EN comments+reactions, locale isolation, guards, moderation, injection safety, symbols, withdrawal, and draft guard OK');




