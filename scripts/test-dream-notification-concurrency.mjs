import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { onRequestPost as updateDream } from '../functions/api/admin/dreams/[id].ts';
import { claimDreamNotification } from '../functions/_lib/dream-notification-operations.ts';

const database = new DatabaseSync(':memory:');
for (const name of readdirSync('migrations').filter((entry) => /^\d{4}_.+\.sql$/.test(entry)).sort()) {
  database.exec(readFileSync(`migrations/${name}`, 'utf8'));
}

const now = '2026-12-12T12:00:00.000Z';
const insert = ({ id, status = 'pending', answer = null }) => {
  database.prepare(`
    INSERT INTO dream_submissions
      (id, name, email, dream_text, locale, status, answer_text, created_at, updated_at, seo_index, featured_home)
    VALUES (?, ?, ?, ?, 'hy', ?, ?, ?, ?, 0, 0)
  `).run(id, `Visitor ${id}`, `${id}@example.test`, 'Synthetic dream with enough text for validation.', status, answer, now, now);
};

let failCompleteForDream = false;
const env = {
  DREAMS_DB: {
    prepare(query) {
      let values = [];
      const statement = {
        bind(...nextValues) { values = nextValues; return statement; },
        all: async () => ({ results: database.prepare(query).all(...values) }),
        first: async () => database.prepare(query).get(...values) ?? null,
        run: async () => {
          if (failCompleteForDream && /UPDATE dream_notification_operations\s+SET state = 'sent'/s.test(query)) {
            failCompleteForDream = false;
            throw new Error('synthetic D1 completion failure');
          }
          const result = database.prepare(query).run(...values);
          return { meta: { changes: Number(result.changes) } };
        },
      };
      return statement;
    },
  },
  RESEND_API_KEY: 'test-resend-key',
  EMAIL_FROM: 'Erazahan <no-reply@example.test>',
  PUBLIC_SITE_URL: 'https://erazahan.info',
};

const update = async (id, body) => {
  const response = await updateDream({
    request: new Request(`https://erazahan.info/api/admin/dreams/${id}`, {
      method: 'POST',
      headers: { origin: 'https://erazahan.info', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    env,
    params: { id },
  });
  return { response, body: await response.json() };
};

const operation = (id) => database.prepare('SELECT * FROM dream_notification_operations WHERE dream_id = ? ORDER BY created_at DESC LIMIT 1').get(id);
const notificationTimestamp = (id) => database.prepare('SELECT notification_sent_at FROM dream_submissions WHERE id = ?').get(id).notification_sent_at;

const originalFetch = globalThis.fetch;
const emails = [];
let responder = async () => new Response(JSON.stringify({ id: `provider-${emails.length}` }), { status: 200 });
try {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails');
    emails.push({ headers: init.headers, body: JSON.parse(init.body) });
    return responder();
  };

  insert({ id: 'parallel-publish' });
  let releasePublish;
  const publishGate = new Promise((resolve) => { releasePublish = resolve; });
  let publishStarted;
  const publishStartedPromise = new Promise((resolve) => { publishStarted = resolve; });
  responder = async () => { publishStarted(); await publishGate; return new Response(JSON.stringify({ id: 'parallel-publish-id' }), { status: 200 }); };
  const firstPublish = update('parallel-publish', { action: 'publish', answer_text: 'Synthetic answer for parallel publish.' });
  await publishStartedPromise;
  const secondPublish = await update('parallel-publish', { action: 'publish', answer_text: 'Synthetic answer for parallel publish.' });
  assert.equal(secondPublish.response.status, 200);
  assert.match(secondPublish.body.warning, /уже отправляется/);
  releasePublish();
  assert.equal((await firstPublish).response.status, 200);
  assert.equal(emails.length, 1);
  assert.ok(notificationTimestamp('parallel-publish'));

  insert({ id: 'parallel-resend', status: 'answered', answer: 'Synthetic answered dream.' });
  let releaseResend;
  const resendGate = new Promise((resolve) => { releaseResend = resolve; });
  let resendStarted;
  const resendStartedPromise = new Promise((resolve) => { resendStarted = resolve; });
  responder = async () => { resendStarted(); await resendGate; return new Response(JSON.stringify({ id: 'parallel-resend-id' }), { status: 200 }); };
  const firstResend = update('parallel-resend', { action: 'resend_notification' });
  await resendStartedPromise;
  const secondResend = await update('parallel-resend', { action: 'resend_notification' });
  assert.equal(secondResend.response.status, 409);
  releaseResend();
  assert.equal((await firstResend).response.status, 200);
  assert.equal(emails.length, 2);

  insert({ id: 'publish-resend' });
  let releaseMixed;
  const mixedGate = new Promise((resolve) => { releaseMixed = resolve; });
  let mixedStarted;
  const mixedStartedPromise = new Promise((resolve) => { mixedStarted = resolve; });
  responder = async () => { mixedStarted(); await mixedGate; return new Response(JSON.stringify({ id: 'mixed-id' }), { status: 200 }); };
  const publish = update('publish-resend', { action: 'publish', answer_text: 'Synthetic publish and resend answer.' });
  await mixedStartedPromise;
  const resend = await update('publish-resend', { action: 'resend_notification' });
  assert.equal(resend.response.status, 409);
  releaseMixed();
  assert.equal((await publish).response.status, 200);
  assert.equal(emails.length, 3);

  insert({ id: 'retryable-provider' });
  responder = async () => new Response('provider failure', { status: 502 });
  let result = await update('retryable-provider', { action: 'publish', answer_text: 'Retryable provider answer.' });
  assert.equal(result.response.status, 200);
  const failed = operation('retryable-provider');
  assert.equal(failed.state, 'retryable');
  const retryKey = failed.idempotency_key;
  assert.ok(retryKey.length <= 256);
  responder = async () => new Response(JSON.stringify({ id: 'retry-success' }), { status: 200 });
  result = await update('retryable-provider', { action: 'publish', answer_text: 'Retryable provider answer.' });
  assert.equal(result.response.status, 200);
  assert.equal(operation('retryable-provider').state, 'sent');
  assert.equal(operation('retryable-provider').idempotency_key, retryKey);
  assert.equal(emails.at(-1).headers['idempotency-key'], retryKey);
  assert.ok(notificationTimestamp('retryable-provider'));

  insert({ id: 'network-unknown' });
  responder = async () => { throw new Error('synthetic network timeout'); };
  result = await update('network-unknown', { action: 'publish', answer_text: 'Network outcome unknown.' });
  assert.equal(result.response.status, 200);
  assert.equal(operation('network-unknown').state, 'unknown');
  const networkCalls = emails.length;
  result = await update('network-unknown', { action: 'publish', answer_text: 'Network outcome unknown.' });
  assert.equal(result.response.status, 200);
  assert.match(result.body.warning, /результат предыдущей отправки email неизвестен/);
  result = await update('network-unknown', { action: 'resend_notification' });
  assert.equal(result.response.status, 409);
  assert.equal(emails.length, networkCalls);

  insert({ id: 'lost-response' });
  responder = async () => new Response('not-json', { status: 200 });
  result = await update('lost-response', { action: 'publish', answer_text: 'Provider accepted but body was lost.' });
  assert.equal(result.response.status, 200);
  assert.equal(operation('lost-response').state, 'sent');
  assert.ok(notificationTimestamp('lost-response'));

  insert({ id: 'd1-after-send' });
  responder = async () => new Response(JSON.stringify({ id: 'sent-before-d1-failure' }), { status: 200 });
  failCompleteForDream = true;
  result = await update('d1-after-send', { action: 'publish', answer_text: 'D1 completion fails after provider success.' });
  assert.equal(result.response.status, 503);
  const leased = operation('d1-after-send');
  assert.equal(leased.state, 'leased');
  const recovered = await claimDreamNotification(env, {
    dreamId: 'd1-after-send', operationKind: 'initial', recipient: 'd1-after-send@example.test', recipientName: 'Visitor d1-after-send', locale: 'hy',
  }, new Date(Date.parse(leased.lease_expires_at) + 1));
  assert.deepEqual(recovered, { kind: 'unknown' });
  assert.equal(operation('d1-after-send').state, 'unknown');
} finally {
  globalThis.fetch = originalFetch;
  database.close();
}

console.log('Dream notification concurrency: atomic claims, stable retries, unknown outcomes, leases, and D1-after-send recovery guards OK');
