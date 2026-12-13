import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { onRequestGet as listDreams } from '../functions/api/admin/dreams/index.ts';
import { onRequestGet as getDream, onRequestPost as updateDream } from '../functions/api/admin/dreams/[id].ts';

const database = new DatabaseSync(':memory:');
for (const name of readdirSync('migrations').filter((entry) => /^\d{4}_.+\.sql$/.test(entry)).sort()) {
  database.exec(readFileSync(`migrations/${name}`, 'utf8'));
}

const DREAM_TEXT = 'Synthetic dream text with sufficient length for all validation checks.';
const now = '2026-12-12T12:00:00.000Z';
function insert({ id, locale = 'hy', status = 'pending', answer = null, featured = 0 } = {}) {
  database.prepare(`
    INSERT INTO dream_submissions
      (id, name, email, dream_text, locale, status, answer_text, created_at, updated_at, seo_index, featured_home)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(id, `Visitor ${id}`, `${id}@example.test`, DREAM_TEXT, locale, status, answer, now, now, featured);
}

for (let index = 1; index <= 52; index += 1) insert({ id: `ru-${index}`, locale: 'ru' });
insert({ id: 'hy-pending', locale: 'hy' });
insert({ id: 'en-answered', locale: 'en', status: 'answered', answer: 'Synthetic saved answer.' });
insert({ id: 'hy-answered', locale: 'hy', status: 'answered', answer: 'Synthetic HY answer.' });

const env = {
  DREAMS_DB: {
    prepare(query) {
      let values = [];
      const statement = {
        bind(...nextValues) { values = nextValues; return statement; },
        all: async () => ({ results: database.prepare(query).all(...values) }),
        first: async () => database.prepare(query).get(...values) ?? null,
        run: async () => {
          const result = database.prepare(query).run(...values);
          return { meta: { changes: Number(result.changes) } };
        },
      };
      return statement;
    },
  },
};

const list = async (query = '') => {
  const response = await listDreams({ request: new Request(`https://erazahan.info/api/admin/dreams${query}`), env });
  return { response, body: await response.json() };
};
const update = async (id, body, requestEnv = env) => {
  const response = await updateDream({
    request: new Request(`https://erazahan.info/api/admin/dreams/${id}`, {
      method: 'POST',
      headers: { origin: 'https://erazahan.info', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    env: requestEnv,
    params: { id },
  });
  return { response, body: await response.json() };
};

let result = await list('?locale=ru&status=pending&page=1');
assert.equal(result.response.status, 200);
assert.equal(result.body.pagination.total, 52);
assert.deepEqual(result.body.pagination, { page: 1, page_size: 50, total: 52, total_pages: 2 });
assert.equal(result.body.dreams.length, 50);
assert.ok(result.body.dreams.every((dream) => dream.locale === 'ru' && dream.status === 'pending'));

result = await list('?locale=ru&status=pending&page=2');
assert.equal(result.body.dreams.length, 2);
assert.equal(result.body.pagination.page, 2);
result = await list('?locale=en&status=answered');
assert.equal(result.body.pagination.total, 1);
assert.deepEqual(result.body.dreams.map((dream) => dream.id), ['en-answered']);
for (const query of ['?locale=de', '?locale=ru-RU', '?status=unknown', '?page=0', '?page=not-a-number']) {
  result = await list(query);
  assert.equal(result.response.status, 400, query);
}

let response = await getDream({ request: new Request('https://erazahan.info/api/admin/dreams/ru-1'), env, params: { id: 'ru-1' } });
assert.equal(response.status, 200);
assert.equal((await response.json()).dream.locale, 'ru');

result = await update('ru-1', { action: 'draft', answer_text: 'Russian draft is saved privately only.' });
assert.equal(result.response.status, 200);
assert.equal(result.body.dream.locale, 'ru');
assert.equal(result.body.dream.answer_text, 'Russian draft is saved privately only.');
assert.equal(database.prepare('SELECT status FROM dream_submissions WHERE id = ?').get('ru-1').status, 'pending');

for (const action of ['publish', 'resend_notification', 'update_featured_home']) {
  result = await update('ru-1', action === 'update_featured_home'
    ? { action, featured_home: true }
    : { action, answer_text: 'This must never become public before the locale flow is complete.' });
  assert.equal(result.response.status, 409, action);
}
assert.deepEqual(
  { ...database.prepare('SELECT status, featured_home, notification_sent_at FROM dream_submissions WHERE id = ?').get('ru-1') },
  { status: 'pending', featured_home: 0, notification_sent_at: null },
);

insert({ id: 'ru-consented', locale: 'ru' });
database.prepare('UPDATE dream_submissions SET publication_consent_at = ?, publication_consent_version = ? WHERE id = ?')
  .run(now, '2026-12-12', 'ru-consented');
result = await update('ru-consented', { action: 'update_public_dream', public_dream_text: 'Redacted public Russian dream text with sufficient synthetic length.' });
assert.equal(result.response.status, 200);
assert.equal(result.body.dream.public_dream_text, 'Redacted public Russian dream text with sufficient synthetic length.');
result = await update('ru-consented', { action: 'revoke_publication_consent' });
assert.equal(result.response.status, 200);
assert.ok(result.body.dream.publication_consent_revoked_at);
result = await update('ru-consented', { action: 'publish', answer_text: 'RU remains guarded after consent withdrawal.' });
assert.equal(result.response.status, 409);

result = await update('hy-pending', { action: 'publish', answer_text: 'HY publication remains supported.' });
assert.equal(result.response.status, 200);
assert.equal(database.prepare('SELECT status FROM dream_submissions WHERE id = ?').get('hy-pending').status, 'answered');

// Consent is re-checked inside the publication UPDATE, independently of the activation guard.
const activatedEnv = { ...env, DREAM_SUBMISSIONS_LOCALIZED_ENABLED: 'true', DREAM_SUBMISSIONS_LOCAL_DEVELOPMENT_ENABLED: 'true' };
result = await update('ru-1', { action: 'publish', answer_text: 'Consent must be checked before any activation flag.' }, activatedEnv);
assert.equal(result.response.status, 409);
assert.match(result.body.error, /согласи/i);
assert.doesNotMatch(result.body.error, /пока недоступны/, 'the consent guard must run before the production locale guard');
assert.equal(database.prepare('SELECT status FROM dream_submissions WHERE id = ?').get('ru-1').status, 'pending');

insert({ id: 'ru-consented-publish', locale: 'ru' });
database.prepare('UPDATE dream_submissions SET publication_consent_at = ?, publication_consent_version = ? WHERE id = ?')
  .run(now, '2026-12-12', 'ru-consented-publish');
result = await update('ru-consented-publish', { action: 'publish', answer_text: 'Synthetic RU answer.' }, activatedEnv);
assert.equal(result.response.status, 409);
assert.match(result.body.error, /пока недоступны/);
assert.equal(database.prepare('SELECT status FROM dream_submissions WHERE id = ?').get('ru-consented-publish').status, 'pending');

// Legacy HY rows are withdrawn without fabricating consent and without deleting data.
insert({ id: 'hy-legacy-answered', locale: 'hy', status: 'answered', answer: 'Synthetic legacy published answer.' });
database.prepare('UPDATE dream_submissions SET featured_home = 1, seo_index = 1, public_dream_text = ? WHERE id = ?')
  .run('Synthetic redacted legacy public text.', 'hy-legacy-answered');
result = await update('hy-legacy-answered', { action: 'revoke_publication_consent' });
assert.equal(result.response.status, 409, 'legacy HY rows have no consent to revoke');
assert.equal(database.prepare('SELECT publication_consent_revoked_at FROM dream_submissions WHERE id = ?').get('hy-legacy-answered').publication_consent_revoked_at, null);

result = await update('hy-legacy-answered', { action: 'unpublish_dream' });
assert.equal(result.response.status, 200);
const legacyWithdrawn = { ...database.prepare('SELECT publication_consent_at, publication_consent_revoked_at, featured_home, seo_index, dream_text, public_dream_text, status FROM dream_submissions WHERE id = ?').get('hy-legacy-answered') };
assert.equal(legacyWithdrawn.publication_consent_at, null);
assert.match(legacyWithdrawn.publication_consent_revoked_at, /^\d{4}-\d{2}-\d{2}T/);
assert.equal(legacyWithdrawn.featured_home, 0);
assert.equal(legacyWithdrawn.seo_index, 0);
assert.equal(legacyWithdrawn.dream_text, DREAM_TEXT, 'the original text must be preserved');
assert.equal(legacyWithdrawn.public_dream_text, 'Synthetic redacted legacy public text.', 'the public snapshot must not be auto-reset');
assert.equal(legacyWithdrawn.status, 'answered');

const firstWithdrawalAt = legacyWithdrawn.publication_consent_revoked_at;
result = await update('hy-legacy-answered', { action: 'unpublish_dream' });
assert.equal(result.response.status, 409, 'a repeated withdrawal must not overwrite the first timestamp');
assert.equal(database.prepare('SELECT publication_consent_revoked_at FROM dream_submissions WHERE id = ?').get('hy-legacy-answered').publication_consent_revoked_at, firstWithdrawalAt);

for (const action of ['publish', 'resend_notification', 'update_featured_home']) {
  result = await update('hy-legacy-answered', action === 'update_featured_home'
    ? { action, featured_home: true }
    : { action, answer_text: 'Publication after withdrawal must stay blocked.' });
  assert.equal(result.response.status, 409, `publication after withdrawal: ${action}`);
}
assert.equal(database.prepare('SELECT featured_home FROM dream_submissions WHERE id = ?').get('hy-legacy-answered').featured_home, 0);
assert.equal(database.prepare('SELECT notification_sent_at FROM dream_submissions WHERE id = ?').get('hy-legacy-answered').notification_sent_at, null);
result = await update('hy-legacy-answered', { action: 'update_seo_index', seo_index: true });
assert.equal(result.response.status, 409, 'a withdrawn record cannot be re-indexed');
assert.equal(database.prepare('SELECT seo_index FROM dream_submissions WHERE id = ?').get('hy-legacy-answered').seo_index, 0);

insert({ id: 'hy-still-pending', locale: 'hy' });
result = await update('hy-still-pending', { action: 'unpublish_dream' });
assert.equal(result.response.status, 409, 'unpublish_dream requires an answered HY record');
result = await update('ru-consented', { action: 'unpublish_dream' });
assert.equal(result.response.status, 409, 'unpublish_dream is HY-only');
result = await update('ru-1', { action: 'unpublish_dream' });
assert.equal(result.response.status, 409, 'unpublish_dream is HY-only');
result = await update('ru-consented', { action: 'revoke_publication_consent' });
assert.equal(result.response.status, 409, 'a repeated consent revocation must not overwrite the first timestamp');

// Public redaction validation never touches the original text.
insert({ id: 'hy-redaction', locale: 'hy', status: 'answered', answer: 'Synthetic answer.' });
const rawHtmlSample = 'Public text with a ' + String.fromCharCode(60) + 'b' + String.fromCharCode(62) + 'tag and enough length.';
for (const value of ['too short', 'a'.repeat(5001), rawHtmlSample, '']) {
  result = await update('hy-redaction', { action: 'update_public_dream', public_dream_text: value });
  assert.equal(result.response.status, 400, `public text validation: ${value.slice(0, 12)}`);
}
result = await update('hy-redaction', { action: 'update_public_dream', public_dream_text: 'Redacted public dream text with enough length.' });
assert.equal(result.response.status, 200);
assert.equal(database.prepare('SELECT dream_text FROM dream_submissions WHERE id = ?').get('hy-redaction').dream_text, DREAM_TEXT, 'the public snapshot must never overwrite the original text');

insert({ id: 'hy-email', locale: 'hy' });
insert({ id: 'hy-provider-failure', locale: 'hy' });
insert({ id: 'hy-concurrent', locale: 'hy' });
const originalFetch = globalThis.fetch;
const sentEmails = [];
const emailEnv = {
  ...env,
  RESEND_API_KEY: 'test-resend-key',
  EMAIL_FROM: 'Erazahan <no-reply@example.test>',
  PUBLIC_SITE_URL: 'https://erazahan.info',
};
try {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails');
    sentEmails.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: `email-${sentEmails.length}` }), { status: 200 });
  };
  result = await update('hy-email', { action: 'publish', answer_text: 'Published HY answer with email.' }, emailEnv);
  assert.equal(result.response.status, 200);
  assert.equal(sentEmails.length, 1);
  assert.ok(database.prepare('SELECT notification_sent_at FROM dream_submissions WHERE id = ?').get('hy-email').notification_sent_at);

  result = await update('hy-email', { action: 'publish', answer_text: 'Publishing again must not duplicate notification.' }, emailEnv);
  assert.equal(result.response.status, 200);
  assert.equal(sentEmails.length, 1);

  result = await update('hy-email', { action: 'resend_notification' }, emailEnv);
  assert.equal(result.response.status, 200);
  assert.equal(sentEmails.length, 2);

  const notificationsBeforeConcurrentPublish = sentEmails.length;
  const concurrentResults = await Promise.all([
    update('hy-concurrent', { action: 'publish', answer_text: 'Concurrent synthetic answer A.' }, emailEnv),
    update('hy-concurrent', { action: 'publish', answer_text: 'Concurrent synthetic answer B.' }, emailEnv),
  ]);
  assert.ok(concurrentResults.every((entry) => entry.response.status === 200));
  assert.equal(
    sentEmails.length - notificationsBeforeConcurrentPublish,
    1,
    'an atomic notification claim must prevent duplicate concurrent publish emails',
  );
  assert.ok(database.prepare('SELECT notification_sent_at FROM dream_submissions WHERE id = ?').get('hy-concurrent').notification_sent_at);

  globalThis.fetch = async () => new Response('provider failure', { status: 503 });
  result = await update('hy-provider-failure', { action: 'publish', answer_text: 'Provider failure must not mark notification.' }, emailEnv);
  assert.equal(result.response.status, 200);
  assert.equal(database.prepare('SELECT notification_sent_at FROM dream_submissions WHERE id = ?').get('hy-provider-failure').notification_sent_at, null);
} finally {
  globalThis.fetch = originalFetch;
}

const listUi = readFileSync('src/pages/admin/dreams/index.astro', 'utf8');
assert.match(listUi, /data-locale-filter="hy"/);
assert.match(listUi, /data-locale-filter="ru"/);
assert.match(listUi, /data-locale-filter="en"/);
assert.match(listUi, /queryForCurrentFilters/);
assert.match(listUi, /data-pagination/);
assert.match(listUi, /dream\.locale\.toUpperCase\(\)/);
const editorUi = readFileSync('src/pages/admin/dreams/editor.astro', 'utf8');
assert.match(editorUi, /data-locale/);
assert.match(editorUi, /data-public-preview/);
assert.match(editorUi, /data-publish-note/);
assert.match(editorUi, /data-consent-status/);
assert.match(editorUi, /data-public-dream-text/);
assert.match(editorUi, /revoke_publication_consent/);
assert.match(editorUi, /currentLocale !== 'hy'/);
assert.match(editorUi, /data-action="publish"/);
assert.doesNotMatch(editorUi, /innerHTML/);

result = await list('?locale=hy&status=answered');
const listedLegacy = result.body.dreams.find((dream) => dream.id === 'hy-legacy-answered');
assert.equal(listedLegacy.publication_consent_at, null);
assert.equal(listedLegacy.publication_consent_revoked_at, firstWithdrawalAt);
result = await list('?locale=ru&status=answered');
assert.deepEqual(result.body.dreams.map((dream) => dream.id), []);

// With the localized publication guard ON, a consented RU record with a verified
// public text can be published; without a public text it stays blocked atomically.
insert({ id: 'ru-publication-on', locale: 'ru' });
database.prepare('UPDATE dream_submissions SET publication_consent_at = ?, publication_consent_version = ?, public_dream_text = ? WHERE id = ?')
  .run(now, '2026-12-12', 'Verified public Russian dream text with enough length.', 'ru-publication-on');
const publicationEnv = { ...env, DREAM_PUBLICATION_LOCALIZED_ENABLED: 'true' };
result = await update('ru-publication-on', { action: 'publish', answer_text: 'Published RU answer.' }, publicationEnv);
assert.equal(result.response.status, 200);
assert.equal(database.prepare('SELECT status FROM dream_submissions WHERE id = ?').get('ru-publication-on').status, 'answered');
// Draft on a published RU/EN record must not silently overwrite the public answer.
result = await update('ru-publication-on', { action: 'draft', answer_text: 'Draft must not overwrite published answer.' });
assert.equal(result.response.status, 409);
assert.equal(database.prepare('SELECT answer_text FROM dream_submissions WHERE id = ?').get('ru-publication-on').answer_text, 'Published RU answer.');

insert({ id: 'ru-publication-no-text', locale: 'ru' });
database.prepare('UPDATE dream_submissions SET publication_consent_at = ?, publication_consent_version = ? WHERE id = ?')
  .run(now, '2026-12-12', 'ru-publication-no-text');
result = await update('ru-publication-no-text', { action: 'publish', answer_text: 'Cannot publish without public text.' }, publicationEnv);
assert.equal(result.response.status, 409);
assert.equal(database.prepare('SELECT status FROM dream_submissions WHERE id = ?').get('ru-publication-no-text').status, 'pending');

assert.match(listUi, /dataset\.consent = consentMeta\.tone/);
assert.match(listUi, /label: 'Публикация снята'/);
assert.match(listUi, /Без согласия \(HY\)/);
assert.match(listUi, /meta\.append\(status, locale, consent, separator, author, time\)/);
assert.match(editorUi, /data-unpublish-dream/);
assert.match(editorUi, /unpublish_dream/);
assert.match(editorUi, /не возвращается к нему автоматически/);
assert.match(editorUi, /согласие не зафиксировано, запись не публикуется/);
assert.match(editorUi, /consentStatusText\(dream\)/);

database.close();
console.log('Dream admin locale support: filters, pagination, consent state, legacy HY unpublish, locale guards, atomic withdrawal, and private RU drafts OK');
