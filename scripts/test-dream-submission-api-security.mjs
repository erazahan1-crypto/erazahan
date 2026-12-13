import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { onRequest } from '../functions/api/dreams.ts';

const database = new DatabaseSync(':memory:');
for (const name of ['0002_create_dream_submissions.sql', '0003_add_dream_answers.sql', '0004_add_dream_email_tracking.sql', '0006_add_dream_seo_index.sql', '0008_add_dream_featured_home.sql', '0009_add_dream_submission_locale.sql', '0011_add_dream_publication_consent.sql']) database.exec(readFileSync(`migrations/${name}`, 'utf8'));
const TURNSTILE_TEST = { TURNSTILE_SITE_KEY: '1x00000000000000000000AA', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA', TURNSTILE_ALLOW_TEST_KEYS: 'true' };
const env = { DREAMS_DB: { prepare(query) { return { bind(...values) { return { run: async () => database.prepare(query).run(...values) }; } }; } }, ...TURNSTILE_TEST };
const validDream = 'Հայերեն русский English dream text with enough characters.';
const form = (values = {}) => { const data = new FormData(); for (const [key, value] of Object.entries({ email: 'synthetic@example.test', dream_text: validDream, publication_notice_version: '2026-12-12', turnstile_token: 'test-token', ...values })) data.set(key, value); return data; };
const submit = (data, { headers = {}, localized = false, localDevelopment = false, production = false, requestUrl = 'https://erazahan.info/api/dreams' } = {}) => onRequest({ request: new Request(requestUrl, { method: 'POST', headers, body: data }), env: { ...env, ...(localized ? { DREAM_SUBMISSIONS_LOCALIZED_ENABLED: 'true' } : {}), ...(localDevelopment ? { DREAM_SUBMISSIONS_LOCAL_DEVELOPMENT_ENABLED: 'true' } : {}), ...(production ? { ERAZAHAN_ADMIN_DEPLOYMENT_CLASS: 'production' } : {}) } });
const read = (response) => response.json();

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  if (String(url).includes('challenges.cloudflare.com/turnstile/v0/siteverify')) {
    return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  throw new Error('unexpected fetch: ' + url);
};

let response = await submit(form());
assert.equal(response.status, 200); assert.deepEqual(await read(response), { ok: true });
assert.equal(database.prepare('SELECT locale FROM dream_submissions LIMIT 1').get().locale, 'hy');
for (const locale of ['hy', 'ru', 'en']) {
  response = await submit(form({ locale }), { localized: locale !== 'hy' });
  assert.equal(response.status, 200);
  const result = await read(response); assert.equal(result.ok, true);
  if (locale === 'hy') assert.deepEqual(result, { ok: true }); else assert.equal(typeof result.message, 'string');
}
assert.deepEqual(database.prepare('SELECT locale FROM dream_submissions ORDER BY locale').all().map((row) => row.locale), ['en', 'hy', 'hy', 'ru']);
const localizedConsent = database.prepare("SELECT publication_consent_at, publication_consent_version FROM dream_submissions WHERE locale = 'ru' LIMIT 1").get();
assert.match(localizedConsent.publication_consent_at, /^\d{4}-\d{2}-\d{2}T/);
assert.equal(localizedConsent.publication_consent_version, '2026-12-12');
assert.equal(database.prepare("SELECT publication_consent_at FROM dream_submissions WHERE locale = 'hy' LIMIT 1").get().publication_consent_at, null);

// 7A: consent is bound to the form's hidden notice version, never an arbitrary POST.
for (const locale of ['ru', 'en']) {
  const before = database.prepare('SELECT COUNT(*) AS count FROM dream_submissions WHERE locale = ?').get(locale).count;
  let r = await submit(form({ locale, publication_notice_version: 'stale' }), { localized: true });
  assert.equal(r.status, 400);
  assert.match((await read(r)).error, locale === 'ru' ? /Отправьте форму/ : /publication notice/);
  r = await submit(form({ locale, publication_notice_version: '' }), { localized: true });
  assert.equal(r.status, 400);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM dream_submissions WHERE locale = ?').get(locale).count, before, `no record for ${locale} without a valid notice`);
}

response = await submit(form({ locale: 'ru' })); assert.equal(response.status, 403); assert.match((await read(response)).error, /русском/i);
for (const locale of ['', 'de', 'HY', 'ru-RU']) { response = await submit(form({ locale }), { localized: true }); assert.equal(response.status, 400); assert.deepEqual(Object.keys(await read(response)).sort(), ['error', 'ok']); }
for (const email of ['', 'not-an-email']) { response = await submit(form({ email })); assert.equal(response.status, 400); }
response = await submit(form({ dream_text: 'too short' })); assert.equal(response.status, 400);
response = await submit(form({ dream_text: 'x'.repeat(5001) })); assert.equal(response.status, 400);
response = await submit(form({ name: 'x'.repeat(81) })); assert.equal(response.status, 400);

const countBeforeHoneypot = database.prepare('SELECT COUNT(*) AS count FROM dream_submissions').get().count;
response = await submit(form({ website: 'bot.example', locale: 'de' })); assert.equal(response.status, 200); assert.deepEqual(await read(response), { ok: true });
assert.equal(database.prepare('SELECT COUNT(*) AS count FROM dream_submissions').get().count, countBeforeHoneypot);

response = await onRequest({ request: new Request('https://erazahan.info/api/dreams', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x' }, body: 'bad' }), env }); assert.equal(response.status, 400);
response = await onRequest({ request: new Request('https://erazahan.info/api/dreams', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), env }); assert.equal(response.status, 415);
response = await onRequest({ request: new Request('https://erazahan.info/api/dreams', { method: 'GET' }), env }); assert.equal(response.status, 405); assert.equal(response.headers.get('allow'), 'POST');
const oversized = 'x'.repeat(65 * 1024);
response = await onRequest({ request: new Request('https://erazahan.info/api/dreams', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(oversized.length) }, body: oversized }), env }); assert.equal(response.status, 413);
response = await onRequest({ request: new Request('https://erazahan.info/api/dreams', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: oversized }), env }); assert.equal(response.status, 413);

for (const origin of ['https://erazahan.info', 'https://www.erazahan.info']) { response = await submit(form(), { headers: { origin } }); assert.equal(response.status, 200); }
for (const origin of ['http://localhost:4321', 'http://127.0.0.1:4321', 'https://preview-project.pages.dev', 'https://attacker.example', 'not a url']) { response = await submit(form(), { headers: { origin } }); assert.equal(response.status, 403); }
for (const origin of ['http://localhost:4321', 'http://127.0.0.1:4321']) {
  response = await submit(form(), { headers: { origin }, localDevelopment: true, requestUrl: `${origin}/api/dreams` });
  assert.equal(response.status, 200);
}
response = await submit(form(), { headers: { origin: 'http://localhost:4321' }, localDevelopment: true }); assert.equal(response.status, 403);
const injection = "x'); DROP TABLE dream_submissions; --";
response = await submit(form({ name: injection })); assert.equal(response.status, 200);
assert.equal(database.prepare('SELECT name FROM dream_submissions WHERE name = ?').get(injection).name, injection);
for (const result of [await read(await submit(form({ locale: 'en' }), { localized: true })), await read(await submit(form({ locale: 'ru' })))] ) for (const key of ['email', 'dream_text', 'stack']) assert.equal(key in result, false);

// Turnstile: RU/EN requires a token; a missing token is rejected without a DB write.
for (const locale of ['ru', 'en']) {
  const before = database.prepare('SELECT COUNT(*) AS count FROM dream_submissions WHERE locale = ?').get(locale).count;
  response = await submit(form({ locale, turnstile_token: '' }), { localized: true });
  assert.equal(response.status, 400);
  assert.match((await read(response)).error, locale === 'ru' ? /робот/i : /security check/i);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM dream_submissions WHERE locale = ?').get(locale).count, before, `no record for ${locale} without token`);
}
// Test keys are rejected fail-closed on production.
response = await submit(form({ locale: 'ru' }), { localized: true, production: true });
assert.equal(response.status, 503);
assert.match((await read(response)).error, /временно недоступна/i);

globalThis.fetch = originalFetch;
database.close();
console.log('Dream submission API: locale, legacy HY, body limits, origin, validation, honeypot, prepared SQL, Turnstile guard, and fail-closed activation OK');
