import { isLocalizedDreamSubmissionEnabled } from '../_lib/dream-submission-locale.ts';
import { isLocalizedDreamPublicationEnabled } from '../_lib/dream-publication-policy.ts';
import { isTurnstileReady, type TurnstileEnv } from '../_lib/turnstile.ts';

interface Env extends TurnstileEnv {
  DREAM_SUBMISSIONS_LOCALIZED_ENABLED?: string;
  DREAM_PUBLICATION_LOCALIZED_ENABLED?: string;
}

interface Context {
  request: Request;
  env: Env;
}

const noStoreHeaders = (): Record<string, string> => ({
  'cache-control': 'no-store',
  'cdn-cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
});

// Public same-origin availability probe. Returns only a boolean and never
// exposes the underlying flags, bindings or configuration. Fail-closed: any
// non-GET/HEAD method is rejected explicitly rather than relying on the
// platform's default method handling.
export function onRequest({ request, env }: Context): Response {
  if (request.method === 'GET') {
    const available =
      isLocalizedDreamSubmissionEnabled(env.DREAM_SUBMISSIONS_LOCALIZED_ENABLED) &&
      isLocalizedDreamPublicationEnabled(env.DREAM_PUBLICATION_LOCALIZED_ENABLED) &&
      isTurnstileReady(env);
    return new Response(JSON.stringify({ available }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', ...noStoreHeaders() },
    });
  }
  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers: noStoreHeaders() });
  }
  return new Response(null, { status: 405, headers: { allow: 'GET, HEAD', ...noStoreHeaders() } });
}
