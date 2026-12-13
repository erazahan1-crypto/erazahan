export const DREAM_SUBMISSION_AVAILABILITY_ENDPOINT = '/api/dream-submission-availability';

const DEFAULT_TIMEOUT_MS = 3000;

// Fail-closed runtime availability check for the localized dream submission
// discovery surface (QuickTools envelope + Home CTA). Returns `true` only when
// the endpoint answers 200 with `{ available: true }`. Network errors, timeouts,
// non-OK responses and malformed payloads all resolve to `false`.
export async function checkDreamSubmissionAvailability({ timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller && timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetch(DREAM_SUBMISSION_AVAILABILITY_ENDPOINT, {
      method: 'GET',
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response || !response.ok) return false;
    const result = await response.json();
    return result?.available === true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
