import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequest as availability } from '../functions/api/dream-submission-availability.ts';
import { checkDreamSubmissionAvailability } from '../src/lib/dream-submission-availability.mjs';
import { onRequestGet as ruDetail } from '../functions/ru/otpravit-son/[id].ts';
import { onRequestGet as enDetail } from '../functions/en/submit-dream/[id].ts';

// ---------------------------------------------------------------------------
// 1. Availability endpoint: boolean-only, fail-closed, explicit method handling.
// ---------------------------------------------------------------------------
const availabilityRequest = (method, env = {}) =>
  availability({ request: new Request('https://erazahan.info/api/dream-submission-availability', { method }), env });

const KEYS = { TURNSTILE_SITE_KEY: '0x4AAAAAAA_prod_site', TURNSTILE_SECRET_KEY: '0x4AAAAAAA_prod_secret' };
const TEST_KEYS = { TURNSTILE_SITE_KEY: '1x00000000000000000000AA', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' };
const ON = { DREAM_SUBMISSIONS_LOCALIZED_ENABLED: 'true', DREAM_PUBLICATION_LOCALIZED_ENABLED: 'true' };

const truthTable = [
  [{ ...KEYS, ...ON }, true],
  [{ ...KEYS, DREAM_SUBMISSIONS_LOCALIZED_ENABLED: 'TRUE', DREAM_PUBLICATION_LOCALIZED_ENABLED: ' true ' }, true],
  [{ ...KEYS, DREAM_SUBMISSIONS_LOCALIZED_ENABLED: 'true', DREAM_PUBLICATION_LOCALIZED_ENABLED: 'false' }, false],
  [{ ...KEYS, DREAM_SUBMISSIONS_LOCALIZED_ENABLED: 'false', DREAM_PUBLICATION_LOCALIZED_ENABLED: 'true' }, false],
  [{ ...KEYS, DREAM_SUBMISSIONS_LOCALIZED_ENABLED: 'true' }, false],
  [{ ...KEYS, DREAM_PUBLICATION_LOCALIZED_ENABLED: 'true' }, false],
  [{ ...KEYS }, false],
  [{ ...KEYS, DREAM_SUBMISSIONS_LOCALIZED_ENABLED: '', DREAM_PUBLICATION_LOCALIZED_ENABLED: '' }, false],
  [{ ...KEYS, DREAM_SUBMISSIONS_LOCALIZED_ENABLED: '1', DREAM_PUBLICATION_LOCALIZED_ENABLED: 'true' }, false],
  // Turnstile configuration is part of readiness.
  [{ ...ON }, false],
  [{ ...ON, TURNSTILE_SITE_KEY: '0x4AAAAAAA_prod_site' }, false],
  [{ ...ON, TURNSTILE_SECRET_KEY: '0x4AAAAAAA_prod_secret' }, false],
  [{ ...TEST_KEYS, ...ON }, false],
  [{ ...TEST_KEYS, TURNSTILE_ALLOW_TEST_KEYS: 'true', ...ON }, true],
  [{ ...TEST_KEYS, TURNSTILE_ALLOW_TEST_KEYS: 'true', ERAZAHAN_ADMIN_DEPLOYMENT_CLASS: 'production', ...ON }, false],
];
for (const [env, expected] of truthTable) {
  const res = availabilityRequest('GET', env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /application\/json/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  const body = await res.json();
  assert.deepEqual(Object.keys(body).sort(), ['available'], 'body exposes only the availability boolean');
  assert.equal(body.available, expected);
  assert.equal(typeof body.available, 'boolean');
  assert.equal(JSON.stringify(body).includes('DREAM_SUBMISSIONS_LOCALIZED_ENABLED'), false, 'no flag names leak');
  assert.equal(JSON.stringify(body).includes('DREAM_PUBLICATION_LOCALIZED_ENABLED'), false, 'no flag names leak');
  assert.equal(JSON.stringify(body).includes('TURNSTILE'), false, 'no turnstile config leaks');
}
for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH']) {
  const res = availabilityRequest(method, { DREAM_SUBMISSIONS_LOCALIZED_ENABLED: 'true', DREAM_PUBLICATION_LOCALIZED_ENABLED: 'true' });
  assert.equal(res.status, 405, `${method} must be rejected`);
  assert.equal(res.headers.get('allow'), 'GET, HEAD');
}
const headRes = availabilityRequest('HEAD', { DREAM_SUBMISSIONS_LOCALIZED_ENABLED: 'true', DREAM_PUBLICATION_LOCALIZED_ENABLED: 'true' });
assert.equal(headRes.status, 200);
assert.equal(await headRes.text(), '', 'HEAD returns an empty body');

// ---------------------------------------------------------------------------
// 2. Client check: fail-closed on network error / non-OK / malformed payload,
//    with an availability timeout.
// ---------------------------------------------------------------------------
const previousFetch = globalThis.fetch;
try {
  let captured = null;
  globalThis.fetch = async (url, opts) => {
    captured = { url, opts };
    return new Response(JSON.stringify({ available: true }), { status: 200 });
  };
  assert.equal(await checkDreamSubmissionAvailability(), true);
  assert.equal(captured.url, '/api/dream-submission-availability');
  assert.equal(captured.opts.method, 'GET');
  assert.equal(captured.opts.cache, 'no-store');
  assert.equal(captured.opts.credentials, 'same-origin');
  assert.ok(captured.opts.signal, 'availability check is abortable');

  globalThis.fetch = async () => { throw new Error('network failure'); };
  assert.equal(await checkDreamSubmissionAvailability(), false, 'network failure fails closed');

  globalThis.fetch = async () => ({ ok: false });
  assert.equal(await checkDreamSubmissionAvailability(), false, 'non-OK fails closed');

  globalThis.fetch = async () => ({ ok: true, json: async () => ({ available: false }) });
  assert.equal(await checkDreamSubmissionAvailability(), false);

  globalThis.fetch = async () => ({ ok: true, json: async () => ({ available: 'true' }) });
  assert.equal(await checkDreamSubmissionAvailability(), false, 'non-boolean availability fails closed');

  globalThis.fetch = async () => ({ ok: true, json: async () => ({}) });
  assert.equal(await checkDreamSubmissionAvailability(), false, 'missing availability fails closed');

  globalThis.fetch = async (url, opts) => new Promise((resolve, reject) => {
    opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  });
  assert.equal(await checkDreamSubmissionAvailability({ timeoutMs: 5 }), false, 'timeout fails closed');
} finally {
  globalThis.fetch = previousFetch;
}

// ---------------------------------------------------------------------------
// 3. Static markup: localized links/labels, initial hidden state, HY untouched.
// ---------------------------------------------------------------------------
const read = (path) => readFileSync(path, 'utf8');
const ruHome = read('dist/ru/index.html');
const enHome = read('dist/en/index.html');
const hyHome = read('dist/index.html');

for (const [html, href, title, ctaHeading, ctaText, ctaButton] of [
  [ruHome, '/ru/otpravit-son/', 'Отправить сон', 'Не нашли толкование своего сна?', 'постараемся помочь вам понять значение вашего сна', 'Рассказать свой сон'],
  [enHome, '/en/submit-dream/', 'Submit a dream', "Couldn&#39;t find your dream meaning?", "we&#39;ll try to help you understand its meaning", 'Tell us your dream'],
]) {
  assert.ok(html.includes(`href="${href}"`), href);
  assert.ok(html.includes(`title="${title}"`) && html.includes(`aria-label="${title}"`), `localized accessible label ${title}`);
  assert.ok(html.includes('id="quick-dream-submit"'));
  assert.ok(html.includes('data-dream-submit-reveal'));
  assert.ok(html.includes('data-dream-submit-cta'));
  assert.ok(html.includes(ctaHeading));
  assert.ok(html.includes(ctaText));
  assert.ok(html.includes(ctaButton));
  assert.match(html, /id="quick-dream-submit"[^>]*style="display:none"/, 'envelope is hidden (no space, not tabbable) initially');
  assert.match(html, /data-dream-submit-cta[^>]*data-dream-submit-reveal[^>]*style="display:none"/, 'CTA is hidden initially');
  assert.ok(html.includes('/api/dream-submission-availability'), 'discovery availability check is present');
}

// HY must be byte-for-byte unaffected by the discovery surface.
for (const forbidden of ['quick-dream-submit', 'data-dream-submit-cta', 'data-dream-submit-reveal', 'DreamSubmitDiscovery', 'Отправить сон', 'Submit a dream', '/ru/otpravit-son/', '/en/submit-dream/', '/api/dream-submission-availability']) {
  assert.equal(hyHome.includes(forbidden), false, `HY must not contain ${forbidden}`);
}
assert.ok(hyHome.includes('href="/chgtnvac-erazner/"'), 'HY letter button preserved');

// Envelope present on the static localized pages that become runtime answer bases.
for (const [path, href, title] of [
  ['dist/ru/otpravit-son/index.html', '/ru/otpravit-son/', 'Отправить сон'],
  ['dist/en/submit-dream/index.html', '/en/submit-dream/', 'Submit a dream'],
  ['dist/ru/search/index.html', '/ru/otpravit-son/', 'Отправить сон'],
  ['dist/en/search/index.html', '/en/submit-dream/', 'Submit a dream'],
]) {
  const html = read(path);
  assert.ok(html.includes('id="quick-dream-submit"'), `${path} has the envelope`);
  assert.ok(html.includes(`href="${href}"`), `${path} has the localized href`);
  assert.ok(html.includes(`aria-label="${title}"`), `${path} has the localized label`);
}

// ---------------------------------------------------------------------------
// 4. Runtime published-answer pages keep the 4th QuickTools button, using the
//    REAL static submission page as the base (QuickTools lives outside <main>).
// ---------------------------------------------------------------------------
const database = new DatabaseSync(':memory:');
for (const name of readdirSync('migrations').filter((entry) => /^\d{4}_.+\.sql$/.test(entry)).sort()) {
  database.exec(readFileSync(`migrations/${name}`, 'utf8'));
}
const now = '2026-12-12T12:00:00.000Z';
const insertEligible = ({ id, locale }) => {
  database.prepare(`
    INSERT INTO dream_submissions
      (id, name, email, dream_text, locale, status, answer_text, ai_draft, created_at, updated_at, answered_at, seo_index, featured_home)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, `Visitor ${id}`, `${id}@example.test`, `Confidential ${id}`, locale, 'answered', `Interpretation ${id}.`, `draft ${id}`, now, now, now, 0, 0);
  database.prepare('UPDATE dream_submissions SET publication_consent_at = ?, publication_consent_version = ?, public_dream_text = ? WHERE id = ?')
    .run(now, '2026-12-12', `Public dream ${id}`, id);
};

const answerEnv = (locale) => ({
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
      const url = new URL(request.url);
      if (url.pathname === '/dream-symbol-locale-index.json') return new Response(JSON.stringify({ entries: {} }), { status: 200 });
      const base = locale === 'en' ? 'dist/en/submit-dream/index.html' : 'dist/ru/otpravit-son/index.html';
      return new Response(readFileSync(base, 'utf8'), { status: 200 });
    },
  },
  DREAM_PUBLICATION_LOCALIZED_ENABLED: 'true',
});

insertEligible({ id: 'ru-real', locale: 'ru' });
insertEligible({ id: 'en-real', locale: 'en' });

const ruAnswer = await ruDetail({ request: new Request('https://erazahan.info/ru/otpravit-son/ru-real/'), env: answerEnv('ru'), params: { id: 'ru-real' } });
assert.equal(ruAnswer.status, 200);
const ruAnswerHtml = await ruAnswer.text();
assert.ok(ruAnswerHtml.includes('id="quick-dream-submit"'), 'RU runtime answer keeps the 4th button');
assert.ok(ruAnswerHtml.includes('href="/ru/otpravit-son/"'), 'RU runtime answer keeps the localized submit href');
assert.ok(ruAnswerHtml.includes('data-dream-submit-reveal'), 'RU runtime answer keeps the reveal hook');
assert.ok(ruAnswerHtml.includes('Public dream ru-real'), 'RU runtime answer replaced <main> with the detail');
assert.ok(ruAnswerHtml.includes('Interpretation ru-real.'), 'RU runtime answer renders the interpretation');

const enAnswer = await enDetail({ request: new Request('https://erazahan.info/en/submit-dream/en-real/'), env: answerEnv('en'), params: { id: 'en-real' } });
assert.equal(enAnswer.status, 200);
const enAnswerHtml = await enAnswer.text();
assert.ok(enAnswerHtml.includes('id="quick-dream-submit"'), 'EN runtime answer keeps the 4th button');
assert.ok(enAnswerHtml.includes('href="/en/submit-dream/"'), 'EN runtime answer keeps the localized submit href');
assert.ok(enAnswerHtml.includes('data-dream-submit-reveal'), 'EN runtime answer keeps the reveal hook');
assert.ok(enAnswerHtml.includes('Public dream en-real'), 'EN runtime answer replaced <main> with the detail');

console.log('DREAM SUBMIT DISCOVERY PASS');

