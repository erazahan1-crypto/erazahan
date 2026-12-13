// Cloudflare Turnstile server-side verification for the localized (RU/EN) dream
// submission and comment forms. HY is intentionally never gated here.
//
// Security model:
// - The secret and site key are read ONLY from runtime env; nothing is logged.
// - Production (ERAZAHAN_ADMIN_DEPLOYMENT_CLASS === 'production') rejects the
//   official test keys fail-closed, regardless of any other flag.
// - Test keys are allowed ONLY when the operator explicitly sets
//   TURNSTILE_ALLOW_TEST_KEYS=true AND the deployment is not production. The
//   presence of a known test secret alone never enables the hostname/action
//   bypass; only that explicit isolation flag does.
// - hostname and action are validated on every non-test-key verification.
// - `remoteip` is intentionally never sent to the Siteverify API.

export interface TurnstileEnv {
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_ALLOW_TEST_KEYS?: string;
  ERAZAHAN_ADMIN_DEPLOYMENT_CLASS?: string;
}

export const TURNSTILE_ACTIONS = {
  submit: 'dream_submit',
  comment: 'dream_comment',
} as const;

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const VERIFY_TIMEOUT_MS = 5000;
const MAX_TOKEN_LENGTH = 2048;
const ALLOWED_HOSTNAMES = ['erazahan.info', 'www.erazahan.info'];

// Official Turnstile test keys (documented in the Turnstile testing guide).
const TEST_SITE_KEYS = new Set([
  '1x00000000000000000000AA',
  '2x00000000000000000000AB',
  '1x00000000000000000000BB',
  '2x00000000000000000000BB',
  '3x00000000000000000000FF',
]);

const TEST_SECRET_KEYS = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
]);

export type TurnstileFailureReason =
  | 'not_configured'
  | 'test_keys_not_allowed'
  | 'missing_token'
  | 'invalid'
  | 'expired'
  | 'hostname_mismatch'
  | 'action_mismatch'
  | 'unavailable';

export type TurnstileVerification =
  | { ok: true }
  | { ok: false; reason: TurnstileFailureReason };

export function isTestSiteKey(key: string): boolean {
  return TEST_SITE_KEYS.has(key);
}

export function isTestSecretKey(key: string): boolean {
  return TEST_SECRET_KEYS.has(key);
}

export function isProductionLike(env: TurnstileEnv): boolean {
  return env.ERAZAHAN_ADMIN_DEPLOYMENT_CLASS?.trim().toLowerCase() === 'production';
}

function allowTestKeys(env: TurnstileEnv): boolean {
  return !isProductionLike(env) && env.TURNSTILE_ALLOW_TEST_KEYS?.trim().toLowerCase() === 'true';
}

// Readiness requires BOTH keys to be present AND forbids test keys on production
// (or test keys without the explicit isolation flag). It does NOT prove the keys
// work: actual verification against the Siteverify API is a separate, mandatory
// pre-activation step.
export function isTurnstileReady(env: TurnstileEnv): boolean {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  const siteKey = env.TURNSTILE_SITE_KEY?.trim();
  if (!secret || !siteKey) return false;
  if (isTestSiteKey(siteKey) || isTestSecretKey(secret)) return allowTestKeys(env);
  return true;
}

// The public site key is exposed to browsers only when the full configuration
// is ready. It is a single runtime source (TURNSTILE_SITE_KEY), shared by the
// static forms (via /api/turnstile-config) and the runtime answer pages (via env).
export function getPublicTurnstileSiteKey(env: TurnstileEnv): string | null {
  if (!isTurnstileReady(env)) return null;
  return env.TURNSTILE_SITE_KEY!.trim();
}

export async function verifyTurnstile(
  env: TurnstileEnv,
  token: string | undefined | null,
  expectedAction: string,
): Promise<TurnstileVerification> {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  const siteKey = env.TURNSTILE_SITE_KEY?.trim();
  if (!secret || !siteKey) return { ok: false, reason: 'not_configured' };

  const usesTestKeys = isTestSiteKey(siteKey) || isTestSecretKey(secret);
  if (usesTestKeys && !allowTestKeys(env)) return { ok: false, reason: 'test_keys_not_allowed' };

  const normalized = (token ?? '').trim();
  if (!normalized || normalized.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'missing_token' };

  const skipHostnameAction = usesTestKeys;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: normalized }),
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, reason: 'unavailable' };

    const data = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      hostname?: string;
      action?: string;
      'error-codes'?: string[];
    };

    if (data.success !== true) {
      if (Array.isArray(data['error-codes']) && data['error-codes'].includes('timeout-or-duplicate')) {
        return { ok: false, reason: 'expired' };
      }
      return { ok: false, reason: 'invalid' };
    }

    if (!skipHostnameAction) {
      if (typeof data.hostname !== 'string' || !ALLOWED_HOSTNAMES.includes(data.hostname)) {
        return { ok: false, reason: 'hostname_mismatch' };
      }
      if (typeof data.action !== 'string' || data.action !== expectedAction) {
        return { ok: false, reason: 'action_mismatch' };
      }
    }

    return { ok: true };
  } catch {
    return { ok: false, reason: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

export function turnstileFailureStatus(reason: TurnstileFailureReason): number {
  return reason === 'not_configured' || reason === 'test_keys_not_allowed' || reason === 'unavailable' ? 503 : 400;
}

// Localized RU/EN messages only. HY never reaches Turnstile and keeps its own
// legacy message tables untouched. Never includes token/secret/host/ip/email.
export function turnstileMessage(locale: 'ru' | 'en', reason: TurnstileFailureReason): string {
  const table: Record<'ru' | 'en', Record<TurnstileFailureReason, string>> = {
    ru: {
      not_configured: 'Отправка временно недоступна. Попробуйте позже.',
      test_keys_not_allowed: 'Отправка временно недоступна. Попробуйте позже.',
      unavailable: 'Не удалось проверить запрос. Попробуйте ещё раз.',
      missing_token: 'Подтвердите, что вы не робот.',
      invalid: 'Не удалось подтвердить проверку. Отправьте снова.',
      expired: 'Проверка истекла. Обновите и отправьте снова.',
      hostname_mismatch: 'Не удалось подтвердить проверку. Отправьте снова.',
      action_mismatch: 'Не удалось подтвердить проверку. Отправьте снова.',
    },
    en: {
      not_configured: 'Submission is temporarily unavailable. Please try again later.',
      test_keys_not_allowed: 'Submission is temporarily unavailable. Please try again later.',
      unavailable: 'The request could not be verified. Please try again.',
      missing_token: 'Please complete the security check.',
      invalid: 'The security check failed. Please try again.',
      expired: 'The security check expired. Please try again.',
      hostname_mismatch: 'The security check failed. Please try again.',
      action_mismatch: 'The security check failed. Please try again.',
    },
  };
  return table[locale][reason];
}
