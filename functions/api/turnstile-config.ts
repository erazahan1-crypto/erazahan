import { getPublicTurnstileSiteKey, type TurnstileEnv } from '../_lib/turnstile.ts';

interface Context {
  request: Request;
  env: TurnstileEnv;
}

const noStoreHeaders = (): Record<string, string> => ({
  'cache-control': 'no-store',
  'cdn-cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
});

// Single runtime source of the public Turnstile site key. The static RU/EN
// submission form loads this at runtime so it can never desync from the runtime
// answer pages (which read the same TURNSTILE_SITE_KEY binding directly).
// Returns `siteKey: null` unless the full configuration is ready; never exposes
// the secret, flags or bindings.
export function onRequest({ request, env }: Context): Response {
  if (request.method === 'GET') {
    return new Response(JSON.stringify({ siteKey: getPublicTurnstileSiteKey(env) }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', ...noStoreHeaders() },
    });
  }
  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers: noStoreHeaders() });
  }
  return new Response(null, { status: 405, headers: { allow: 'GET, HEAD', ...noStoreHeaders() } });
}
