import assert from 'node:assert/strict';
import {
  isTurnstileReady,
  getPublicTurnstileSiteKey,
  verifyTurnstile,
  turnstileMessage,
  turnstileFailureStatus,
  isTestSiteKey,
  isTestSecretKey,
  isProductionLike,
} from '../functions/_lib/turnstile.ts';

const SITE = '0x4AAAAAAA_prod_site';
const SECRET = '0x4AAAAAAA_prod_secret';
const TEST_SITE = '1x00000000000000000000AA';
const TEST_SECRET = '1x0000000000000000000000000000000AA';
const BASE = { TURNSTILE_SITE_KEY: SITE, TURNSTILE_SECRET_KEY: SECRET };

assert.equal(isTestSiteKey(TEST_SITE), true);
assert.equal(isTestSiteKey(SITE), false);
assert.equal(isTestSecretKey(TEST_SECRET), true);
assert.equal(isTestSecretKey(SECRET), false);
assert.equal(isProductionLike({ ERAZAHAN_ADMIN_DEPLOYMENT_CLASS: 'production' }), true);
assert.equal(isProductionLike({ ERAZAHAN_ADMIN_DEPLOYMENT_CLASS: 'preview' }), false);
assert.equal(isProductionLike({}), false);

// Readiness: both keys required; test keys need explicit isolation flag.
assert.equal(isTurnstileReady(BASE), true);
assert.equal(isTurnstileReady({ TURNSTILE_SECRET_KEY: SECRET }), false, 'site key missing');
assert.equal(isTurnstileReady({ TURNSTILE_SITE_KEY: SITE }), false, 'secret missing');
assert.equal(isTurnstileReady({ TURNSTILE_SITE_KEY: TEST_SITE, TURNSTILE_SECRET_KEY: TEST_SECRET }), false, 'test keys without flag');
assert.equal(isTurnstileReady({ TURNSTILE_SITE_KEY: TEST_SITE, TURNSTILE_SECRET_KEY: TEST_SECRET, TURNSTILE_ALLOW_TEST_KEYS: 'true' }), true, 'test keys with flag');
assert.equal(isTurnstileReady({ ...BASE, TURNSTILE_ALLOW_TEST_KEYS: 'true', ERAZAHAN_ADMIN_DEPLOYMENT_CLASS: 'production' }), true, 'real keys allowed on production');
assert.equal(isTurnstileReady({ TURNSTILE_SITE_KEY: TEST_SITE, TURNSTILE_SECRET_KEY: TEST_SECRET, TURNSTILE_ALLOW_TEST_KEYS: 'true', ERAZAHAN_ADMIN_DEPLOYMENT_CLASS: 'production' }), false, 'test keys rejected on production');

assert.equal(getPublicTurnstileSiteKey(BASE), SITE);
assert.equal(getPublicTurnstileSiteKey({ TURNSTILE_SITE_KEY: TEST_SITE, TURNSTILE_SECRET_KEY: TEST_SECRET }), null);
assert.equal(getPublicTurnstileSiteKey({}), null);

const previousFetch = globalThis.fetch;
const verifyCalls = [];
const respond = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const call = (env, token, action, mockBody, mockStatus) => {
  globalThis.fetch = async (url, init) => {
    verifyCalls.push({ url: String(url), init });
    return respond(mockBody, mockStatus);
  };
  return verifyTurnstile(env, token, action);
};

try {
  // Success with real keys: hostname + action enforced, remoteip never sent.
  let result = await call(BASE, 'tok', 'dream_submit', { success: true, hostname: 'erazahan.info', action: 'dream_submit' });
  assert.deepEqual(result, { ok: true });
  assert.equal(verifyCalls[0].url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  assert.ok(verifyCalls[0].init.body instanceof URLSearchParams);
  assert.equal(verifyCalls[0].init.body.get('secret'), SECRET);
  assert.equal(verifyCalls[0].init.body.get('response'), 'tok');
  assert.equal(verifyCalls[0].init.body.get('remoteip'), null, 'remoteip must not be sent');
  assert.ok(verifyCalls[0].init.signal instanceof AbortSignal, 'abort signal must be wired');

  result = await call(BASE, 'tok', 'dream_submit', { success: true, hostname: 'evil.example', action: 'dream_submit' });
  assert.deepEqual(result, { ok: false, reason: 'hostname_mismatch' });

  result = await call(BASE, 'tok', 'dream_comment', { success: true, hostname: 'erazahan.info', action: 'dream_submit' });
  assert.deepEqual(result, { ok: false, reason: 'action_mismatch' });

  result = await call(BASE, 'tok', 'dream_submit', { success: true });
  assert.deepEqual(result, { ok: false, reason: 'hostname_mismatch' });

  result = await call(BASE, 'tok', 'dream_submit', { success: false, 'error-codes': ['invalid-input-response'] });
  assert.deepEqual(result, { ok: false, reason: 'invalid' });

  result = await call(BASE, 'tok', 'dream_submit', { success: false, 'error-codes': ['timeout-or-duplicate'] });
  assert.deepEqual(result, { ok: false, reason: 'expired' });

  // Test keys with the explicit isolation flag skip hostname/action.
  const testEnv = { TURNSTILE_SITE_KEY: TEST_SITE, TURNSTILE_SECRET_KEY: TEST_SECRET, TURNSTILE_ALLOW_TEST_KEYS: 'true' };
  result = await call(testEnv, 'tok', 'dream_submit', { success: true, hostname: 'example.com' });
  assert.deepEqual(result, { ok: true });

  // Test keys on production are rejected fail-closed without calling Siteverify.
  globalThis.fetch = async () => { throw new Error('must not call siteverify'); };
  result = await verifyTurnstile({ ...testEnv, ERAZAHAN_ADMIN_DEPLOYMENT_CLASS: 'production' }, 'tok', 'dream_submit');
  assert.deepEqual(result, { ok: false, reason: 'test_keys_not_allowed' });

  // Test keys without the isolation flag are rejected.
  result = await verifyTurnstile({ TURNSTILE_SITE_KEY: TEST_SITE, TURNSTILE_SECRET_KEY: TEST_SECRET }, 'tok', 'dream_submit');
  assert.deepEqual(result, { ok: false, reason: 'test_keys_not_allowed' });

  // Missing / oversized token.
  result = await verifyTurnstile(BASE, '', 'dream_submit');
  assert.deepEqual(result, { ok: false, reason: 'missing_token' });
  result = await verifyTurnstile(BASE, null, 'dream_submit');
  assert.deepEqual(result, { ok: false, reason: 'missing_token' });
  result = await verifyTurnstile(BASE, 'x'.repeat(2049), 'dream_submit');
  assert.deepEqual(result, { ok: false, reason: 'missing_token' });

  // Missing configuration.
  result = await verifyTurnstile({}, 'tok', 'dream_submit');
  assert.deepEqual(result, { ok: false, reason: 'not_configured' });

  // Network failure -> unavailable (fail-closed).
  globalThis.fetch = async () => { throw new Error('network'); };
  result = await verifyTurnstile(BASE, 'tok', 'dream_submit');
  assert.deepEqual(result, { ok: false, reason: 'unavailable' });

  // Non-200 -> unavailable.
  globalThis.fetch = async () => respond({}, 500);
  result = await verifyTurnstile(BASE, 'tok', 'dream_submit');
  assert.deepEqual(result, { ok: false, reason: 'unavailable' });
} finally {
  globalThis.fetch = previousFetch;
}

assert.equal(turnstileMessage('ru', 'missing_token'), 'Подтвердите, что вы не робот.');
assert.equal(turnstileMessage('en', 'expired'), 'The security check expired. Please try again.');
assert.equal(turnstileFailureStatus('not_configured'), 503);
assert.equal(turnstileFailureStatus('test_keys_not_allowed'), 503);
assert.equal(turnstileFailureStatus('unavailable'), 503);
assert.equal(turnstileFailureStatus('missing_token'), 400);
assert.equal(turnstileFailureStatus('expired'), 400);
assert.equal(turnstileFailureStatus('invalid'), 400);
assert.equal(turnstileFailureStatus('hostname_mismatch'), 400);
assert.equal(turnstileFailureStatus('action_mismatch'), 400);

console.log('TURNSTILE VERIFICATION PASS');

