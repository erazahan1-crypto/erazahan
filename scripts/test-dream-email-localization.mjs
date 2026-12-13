import assert from 'node:assert/strict';
import {
  createLocalizedDreamEmail,
  publicDreamAnswerUrl,
} from '../functions/_lib/dream-email-localization.ts';
import { sendDreamAnswerNotification } from '../functions/_lib/email.ts';
import { HY_DREAM_ANSWER_PATH, LOCALIZED_DREAM_ANSWER_PATHS } from '../functions/_lib/dream-publication-policy.ts';

const siteUrl = 'https://erazahan.info';
const dreamId = 'synthetic-dream-42';
const env = {
  RESEND_API_KEY: 'test-resend-key',
  EMAIL_FROM: 'Erazahan <no-reply@example.test>',
  PUBLIC_SITE_URL: siteUrl,
};

assert.equal(publicDreamAnswerUrl(siteUrl, dreamId, 'hy'), `${siteUrl}/chgtnvac-erazner/${dreamId}/`);
assert.equal(publicDreamAnswerUrl(siteUrl, dreamId, 'ru'), `${siteUrl}/ru/otpravit-son/${dreamId}/`);
assert.equal(publicDreamAnswerUrl(siteUrl, dreamId, 'en'), `${siteUrl}/en/submit-dream/${dreamId}/`);
assert.equal(publicDreamAnswerUrl('https://attacker.example', dreamId, 'en'), null);
assert.equal(publicDreamAnswerUrl('http://erazahan.info', dreamId, 'en'), null);
assert.equal(publicDreamAnswerUrl(siteUrl, '../unsafe', 'en'), null);

// Email URLs must be derived from the same shared route table the runtime
// detail handlers use, so a published email can never link to an unreachable page.
assert.equal(publicDreamAnswerUrl(siteUrl, dreamId, 'hy'), `${siteUrl}${HY_DREAM_ANSWER_PATH}${dreamId}/`);
assert.equal(publicDreamAnswerUrl(siteUrl, dreamId, 'ru'), `${siteUrl}${LOCALIZED_DREAM_ANSWER_PATHS.ru}${dreamId}/`);
assert.equal(publicDreamAnswerUrl(siteUrl, dreamId, 'en'), `${siteUrl}${LOCALIZED_DREAM_ANSWER_PATHS.en}${dreamId}/`);

const privateEmail = createLocalizedDreamEmail({
  siteUrl,
  dreamId,
  locale: 'en',
  name: 'Private visitor',
  delivery: 'private',
});
assert.ok(privateEmail);
assert.equal(privateEmail.publicUrl, undefined);
assert.doesNotMatch(privateEmail.html, /<a href=|\/en\/submit-dream\//);
assert.doesNotMatch(privateEmail.text, /https?:\/\//);
assert.match(privateEmail.text, /delivered privately/);
assert.equal(createLocalizedDreamEmail({ siteUrl, dreamId, locale: 'de', delivery: 'public' }), null);

const originalFetch = globalThis.fetch;
const deliveries = [];
try {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails');
    deliveries.push({ headers: init.headers, message: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: `mock-${deliveries.length}` }), { status: 200 });
  };

  let result = await sendDreamAnswerNotification(env, {
    recipient: 'hy@example.test',
    dreamId,
    name: 'Հայ օգտատեր',
    locale: 'hy',
    idempotencyKey: 'hy-regression',
  });
  assert.deepEqual(result, { ok: true, providerId: 'mock-1' });
  const hy = deliveries.at(-1).message;
  assert.equal(hy.subject, 'Ձեր երազի պատասխանը պատրաստ է');
  assert.match(hy.html, /<html lang="hy">/);
  assert.match(hy.html, /Կարդալ պատասխանը/);
  assert.match(hy.text, /https:\/\/erazahan\.info\/chgtnvac-erazner\/synthetic-dream-42\//);

  result = await sendDreamAnswerNotification(env, {
    recipient: 'ru@example.test',
    dreamId,
    name: 'Ирина',
    locale: 'ru',
    idempotencyKey: 'ru-template',
  });
  assert.equal(result.ok, true);
  const ru = deliveries.at(-1).message;
  assert.equal(ru.subject, 'Толкование вашего сна готово');
  assert.match(ru.html, /<html lang="ru">/);
  assert.match(ru.text, /Здравствуйте, Ирина!/);
  assert.match(ru.text, /https:\/\/erazahan\.info\/ru\/otpravit-son\/synthetic-dream-42\//);

  result = await sendDreamAnswerNotification(env, {
    recipient: 'en@example.test',
    dreamId,
    name: 'Alice',
    locale: 'en',
    idempotencyKey: 'en-template',
  });
  assert.equal(result.ok, true);
  const en = deliveries.at(-1).message;
  assert.equal(en.subject, 'Your dream interpretation is ready');
  assert.match(en.html, /<html lang="en">/);
  assert.match(en.text, /Hello, Alice!/);
  assert.match(en.text, /https:\/\/erazahan\.info\/en\/submit-dream\/synthetic-dream-42\//);

  result = await sendDreamAnswerNotification(env, {
    recipient: 'injection@example.test',
    dreamId,
    name: '<img src=x onerror=alert(1)>\r\nBcc: attacker@example.test',
    locale: 'en',
    idempotencyKey: 'escaped-name',
  });
  assert.equal(result.ok, true);
  const injected = deliveries.at(-1).message;
  assert.doesNotMatch(injected.html, /<img/i);
  assert.match(injected.html, /&lt;img src=x onerror=alert\(1\)&gt; Bcc: attacker@example\.test/);
  assert.equal(injected.subject, 'Your dream interpretation is ready');

  const beforeRejected = deliveries.length;
  result = await sendDreamAnswerNotification(env, {
    recipient: 'target@example.test\r\nBcc: attacker@example.test',
    dreamId,
    locale: 'en',
    idempotencyKey: 'header-injection',
  });
  assert.deepEqual(result, { ok: false, reason: 'configuration' });
  assert.equal(deliveries.length, beforeRejected);

  result = await sendDreamAnswerNotification(env, {
    recipient: 'unknown@example.test', dreamId, locale: 'de', idempotencyKey: 'unknown-locale',
  });
  assert.deepEqual(result, { ok: false, reason: 'configuration' });
  assert.equal(deliveries.length, beforeRejected);

  globalThis.fetch = async () => new Response('provider failure', { status: 502 });
  result = await sendDreamAnswerNotification(env, {
    recipient: 'failure@example.test', dreamId, locale: 'en', idempotencyKey: 'provider-failure',
  });
  assert.deepEqual(result, { ok: false, reason: 'provider' });

  globalThis.fetch = async () => { throw new Error('synthetic network failure'); };
  result = await sendDreamAnswerNotification(env, {
    recipient: 'network@example.test', dreamId, locale: 'en', idempotencyKey: 'network-failure',
  });
  assert.deepEqual(result, { ok: false, reason: 'network' });
} finally {
  globalThis.fetch = originalFetch;
}

console.log('Dream email localization: HY regression, RU/EN templates, private delivery, URL safety, provider failures, and injection safety OK');
