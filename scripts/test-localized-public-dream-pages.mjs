import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { onRequestGet as publishedDreams } from '../functions/api/published-dreams.ts';
import { onRequestGet as ruDetail } from '../functions/ru/otpravit-son/[id].ts';
import { onRequestGet as enDetail } from '../functions/en/submit-dream/[id].ts';
import { onRequestGet as hyDetail } from '../functions/chgtnvac-erazner/[id].ts';
import { onRequestPost as updateDream } from '../functions/api/admin/dreams/[id].ts';

const database = new DatabaseSync(':memory:');
for (const name of readdirSync('migrations').filter((entry) => /^\d{4}_.+\.sql$/.test(entry)).sort()) {
  database.exec(readFileSync(`migrations/${name}`, 'utf8'));
}

const now = '2026-12-12T12:00:00.000Z';

const insertDream = ({ id, locale = 'hy', status = 'answered', answer = 'Synthetic public answer.', seo = 0, featured = 0 }) => {
  database.prepare(`
    INSERT INTO dream_submissions
      (id, name, email, dream_text, locale, status, answer_text, ai_draft, created_at, updated_at, answered_at, seo_index, featured_home)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, `Visitor ${id}`, `${id}@private.example.test`, `ORIGINAL_CONFIDENTIAL_${id}`, locale, status,
    answer, `PRIVATE_AI_DRAFT_${id}`, now, now, status === 'answered' ? now : null, seo, featured,
  );
};
const consent = (id) => database.prepare('UPDATE dream_submissions SET publication_consent_at = ?, publication_consent_version = ? WHERE id = ?').run(now, '2026-12-12', id);
const setPublicText = (id, value) => database.prepare('UPDATE dream_submissions SET public_dream_text = ? WHERE id = ?').run(value, id);

// HY regression record.
insertDream({ id: 'hy-public', featured: 1 });

// Fully eligible localized records (seo_index = 1 must not bypass noindex).
insertDream({ id: 'ru-public', locale: 'ru', seo: 1 });
insertDream({ id: 'en-public', locale: 'en' });
consent('ru-public'); setPublicText('ru-public', 'REDACTED_RU_PUBLIC ru-public');
consent('en-public'); setPublicText('en-public', 'REDACTED_EN_PUBLIC en-public');

// Negative fixtures.
insertDream({ id: 'ru-pending', locale: 'ru', status: 'pending', answer: null });
insertDream({ id: 'ru-rejected', locale: 'ru', status: 'rejected', answer: null });
insertDream({ id: 'ru-draft', locale: 'ru', status: 'pending' });
consent('ru-draft'); setPublicText('ru-draft', 'REDACTED_RU_DRAFT ru-draft');

insertDream({ id: 'ru-no-consent', locale: 'ru' });
setPublicText('ru-no-consent', 'REDACTED_RU_NOCONSENT ru-no-consent');

insertDream({ id: 'ru-consent-version-null', locale: 'ru' });
database.prepare('UPDATE dream_submissions SET publication_consent_at = ?, publication_consent_version = NULL, public_dream_text = ? WHERE id = ?')
  .run(now, 'REDACTED_RU_VERNULL ru-consent-version-null', 'ru-consent-version-null');

insertDream({ id: 'ru-revoked', locale: 'ru' });
consent('ru-revoked'); setPublicText('ru-revoked', 'REDACTED_RU_REVOKED ru-revoked');
database.prepare('UPDATE dream_submissions SET publication_consent_revoked_at = ? WHERE id = ?').run(now, 'ru-revoked');

insertDream({ id: 'ru-no-answered-at', locale: 'ru' });
consent('ru-no-answered-at'); setPublicText('ru-no-answered-at', 'REDACTED_RU_NOANSWERED ru-no-answered-at');
database.prepare('UPDATE dream_submissions SET answered_at = NULL WHERE id = ?').run('ru-no-answered-at');

// Consent + answer + answered_at but NO public snapshot: must 404 with no fallback.
insertDream({ id: 'ru-no-public-text', locale: 'ru' });
consent('ru-no-public-text');

insertDream({ id: 'ru-empty-answer', locale: 'ru', answer: '' });
consent('ru-empty-answer'); setPublicText('ru-empty-answer', 'REDACTED_RU_EMPTYANSWER ru-empty-answer');

// HTML-escaping fixture.
insertDream({ id: 'ru-html', locale: 'ru', answer: 'Answer with **bold** and <script>alert(1)</script>' });
consent('ru-html'); setPublicText('ru-html', 'Dream <script>alert(1)</script> public text');
database.prepare('UPDATE dream_submissions SET name = ? WHERE id = ?').run('<img src=x onerror=alert(1)>', 'ru-html');

// Admin chain / concurrency targets.
insertDream({ id: 'ru-publish-target', locale: 'ru', status: 'pending', answer: null });
consent('ru-publish-target'); setPublicText('ru-publish-target', 'Verified public text for publish chain.');
insertDream({ id: 'ru-concurrent', locale: 'ru', status: 'pending', answer: null });
consent('ru-concurrent'); setPublicText('ru-concurrent', 'Verified public text for concurrent publish.');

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
      const lang = new URL(request.url).pathname.startsWith('/en/') ? 'en' : 'ru';
      return new Response(makeBase(lang), { status: 200 });
    },
  },
  ...extra,
});

const makeBase = (lang) => `<!doctype html><html lang="${lang}"><head><meta charset="UTF-8"><title>base</title><meta name="description" content="base"><link rel="canonical" href="https://erazahan.info/${lang === 'ru' ? 'ru/otpravit-son/' : 'en/submit-dream/'}"><meta name="robots" content="noindex, nofollow"><meta property="og:title" content="base"><meta property="og:description" content="base"><meta property="og:url" content="https://erazahan.info/"><meta name="twitter:title" content="base"><meta name="twitter:description" content="base"></head><body><main class="flex-1">BASE</main></body></html>`;

const env = makeEnv();
const onEnv = makeEnv({ DREAM_PUBLICATION_LOCALIZED_ENABLED: 'true' });
const request = (path) => new Request(`https://erazahan.info${path}`);
const detail = (handler, id, e) => handler({ request: request(`/${id}/`), env: e, params: { id } });

// 1. OFF: localized detail and list are both unavailable.
for (const handler of [ruDetail, enDetail]) {
  const res = await detail(handler, 'ru-public', env);
  assert.equal(res.status, 404, 'localized detail must 404 while the publication guard is OFF');
}
for (const locale of ['ru', 'en']) {
  const res = await publishedDreams({ request: request(`/api/published-dreams?locale=${locale}`), env });
  assert.equal(res.status, 404, `localized list must 404 while the guard is OFF (${locale})`);
}

// 2. ON: correctly published RU/EN answers are reachable and localized.
const ruRes = await detail(ruDetail, 'ru-public', onEnv);
assert.equal(ruRes.status, 200);
assert.equal(ruRes.headers.get('cache-control'), 'no-store');
assert.equal(ruRes.headers.get('x-robots-tag'), 'noindex, nofollow');
const ruHtml = await ruRes.text();
assert.match(ruHtml, /REDACTED_RU_PUBLIC ru-public/);
assert.match(ruHtml, /Synthetic public answer\./);
assert.doesNotMatch(ruHtml, /ORIGINAL_CONFIDENTIAL_ru-public/, 'the original confidential text must not leak');
assert.doesNotMatch(ruHtml, /private\.example\.test|PRIVATE_AI_DRAFT|notification_sent_at|publication_consent/i);
for (const label of ['Сон', 'Толкование', 'Главная', 'Отправить сон', 'Все опубликованные ответы']) {
  assert.ok(ruHtml.includes(`>${label}<`), `RU detail must localize "${label}"`);
}

const ruHead = ruHtml.slice(ruHtml.indexOf('<head'), ruHtml.indexOf('</head'));
assert.match(ruHead, /content="noindex, nofollow"/);
assert.match(ruHead, /rel="canonical" href="https:\/\/erazahan\.info\/ru\/otpravit-son\/ru-public\/"/);
assert.equal(ruHead.includes('hreflang'), false, 'no hreflang between independent user dreams');
assert.doesNotMatch(ruHead, /ORIGINAL_CONFIDENTIAL/, 'SEO metadata must use only public data');

const enRes = await detail(enDetail, 'en-public', onEnv);
assert.equal(enRes.status, 200);
const enHtml = await enRes.text();
assert.match(enHtml, /REDACTED_EN_PUBLIC en-public/);
assert.doesNotMatch(enHtml, /ORIGINAL_CONFIDENTIAL_en-public|private\.example\.test|PRIVATE_AI_DRAFT/i);
for (const label of ['Dream', 'Interpretation', 'Home', 'Submit a Dream', 'All published answers']) {
  assert.ok(enHtml.includes(`>${label}<`), `EN detail must localize "${label}"`);
}
const enHead = enHtml.slice(enHtml.indexOf('<head'), enHtml.indexOf('</head'));
assert.match(enHead, /rel="canonical" href="https:\/\/erazahan\.info\/en\/submit-dream\/en-public\/"/);

// 3. Wrong locale and direct cross-locale access are rejected.
assert.equal((await detail(ruDetail, 'en-public', onEnv)).status, 404);
assert.equal((await detail(enDetail, 'ru-public', onEnv)).status, 404);
assert.equal((await detail(ruDetail, 'hy-public', onEnv)).status, 404);

// 4. Every missing mandatory condition returns 404.
for (const id of ['ru-pending', 'ru-rejected', 'ru-draft', 'ru-no-consent', 'ru-consent-version-null', 'ru-revoked', 'ru-no-answered-at', 'ru-no-public-text', 'ru-empty-answer', "ru-public' OR 1=1 --"]) {
  assert.equal((await detail(ruDetail, id, onEnv)).status, 404, id);
}

// 5. HTML escaping: stored markup is rendered inert.
const htmlRes = await detail(ruDetail, 'ru-html', onEnv);
assert.equal(htmlRes.status, 200);
const htmlHtml = await htmlRes.text();
assert.doesNotMatch(htmlHtml, /<script>alert/);
assert.doesNotMatch(htmlHtml, /<img src=x/);
assert.match(htmlHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
assert.match(htmlHtml, /&lt;img src=x onerror=alert\(1\)&gt;/);
assert.match(htmlHtml, /<strong>bold<\/strong>/);

// 6. Locale isolation in the public list API.
let listRes = await publishedDreams({ request: request('/api/published-dreams?locale=ru'), env: onEnv });
assert.equal(listRes.status, 200);
let listBody = await listRes.json();
assert.deepEqual(listBody.dreams.map((dream) => dream.id).sort(), ['ru-html', 'ru-public']);
assert.doesNotMatch(JSON.stringify(listBody), /private\.example\.test|PRIVATE_AI_DRAFT|publication_consent|notification_sent_at|ORIGINAL_CONFIDENTIAL/i);
assert.match(JSON.stringify(listBody.dreams), /REDACTED_RU_PUBLIC/);

listRes = await publishedDreams({ request: request('/api/published-dreams?locale=en'), env: onEnv });
listBody = await listRes.json();
assert.deepEqual(listBody.dreams.map((dream) => dream.id), ['en-public']);

for (const qs of ['?locale=de', '?locale=HY', '?featured=home&locale=ru', '?featured=home&locale=en']) {
  assert.equal((await publishedDreams({ request: request(`/api/published-dreams${qs}`), env: onEnv })).status, 404, qs);
}

// 7. HY regression: HY detail keeps working and the localized route never serves HY.
const hyRes = await detail(hyDetail, 'hy-public', env);
assert.equal(hyRes.status, 200);
assert.match(await hyRes.text(), /Synthetic public answer\./);

// 8. Admin chain: publish -> page 200 -> revoke -> page 404, resend after revoke blocked.
const adminEnv = { ...onEnv, RESEND_API_KEY: 'test-resend-key', EMAIL_FROM: 'Erazahan <no-reply@example.test>', PUBLIC_SITE_URL: 'https://erazahan.info' };
const postJson = (id, body) => new Request(`https://erazahan.info/api/admin/dreams/${id}`, { method: 'POST', headers: { origin: 'https://erazahan.info', 'content-type': 'application/json' }, body: JSON.stringify(body) });
const update = (id, body) => updateDream({ request: postJson(id, body), env: adminEnv, params: { id } });

const originalFetch = globalThis.fetch;
const sent = [];
try {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails');
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: `email-${sent.length}` }), { status: 200 });
  };

  let r = await update('ru-publish-target', { action: 'publish', answer_text: 'Published RU chain answer.' });
  assert.equal(r.status, 200);
  assert.equal(database.prepare('SELECT status FROM dream_submissions WHERE id = ?').get('ru-publish-target').status, 'answered');
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /\/ru\/otpravit-son\/ru-publish-target\//);

  assert.equal((await detail(ruDetail, 'ru-publish-target', onEnv)).status, 200);

  r = await update('ru-publish-target', { action: 'revoke_publication_consent' });
  assert.equal(r.status, 200);
  assert.equal((await detail(ruDetail, 'ru-publish-target', onEnv)).status, 404);
  r = await update('ru-publish-target', { action: 'resend_notification' });
  assert.equal(r.status, 409);
  assert.equal(sent.length, 1, 'revoke must block the resend email');

  // 9. Notification concurrency: two parallel publishes send exactly one localized email.
  const before = sent.length;
  const concurrent = await Promise.all([
    update('ru-concurrent', { action: 'publish', answer_text: 'Concurrent RU answer A.' }),
    update('ru-concurrent', { action: 'publish', answer_text: 'Concurrent RU answer B.' }),
  ]);
  assert.ok(concurrent.every((entry) => entry.status === 200));
  assert.equal(sent.length - before, 1, 'atomic notification claim prevents duplicate concurrent emails');
  assert.match(sent.at(-1).text, /\/ru\/otpravit-son\/ru-concurrent\//);
} finally {
  globalThis.fetch = originalFetch;
}

database.close();
console.log('Localized public dream pages: OFF guard, eligibility predicate, locale isolation, escaping, admin chain, and notification concurrency OK');
