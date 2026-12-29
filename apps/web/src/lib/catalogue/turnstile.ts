/**
 * Cloudflare Turnstile configuration shared by the room's listing panel and `/groups`
 * (ADR 0072 §4–§5). Cloudflare's always-pass test site key is the local/e2e default; a
 * deployment supplies `PUBLIC_TURNSTILE_SITE_KEY` beside `TURNSTILE_SECRET`.
 */
export const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA';

/** The token a browser mints without loading Cloudflare's script when the test site key is used. */
export const TURNSTILE_TEST_TOKEN = 'libcon-turnstile-test-token';

/** True when the configured site key is Cloudflare's documented always-pass test key. */
export function isTurnstileTestSiteKey(siteKey: string): boolean {
  return siteKey.trim() === TURNSTILE_TEST_SITE_KEY;
}

/**
 * Pick the site key for a page: the configured value when present, otherwise the always-pass
 * test key only in development or on a local instance. A production deployment without a key
 * gets an empty string, so the page says Turnstile is not configured rather than showing a
 * test widget that fails verification.
 */
export function resolveTurnstileSiteKey(
  configured: string | undefined,
  options: { readonly local: boolean; readonly dev: boolean },
): string {
  const text = configured?.trim() ?? '';
  if (text !== '') return text;
  return options.local || options.dev ? TURNSTILE_TEST_SITE_KEY : '';
}
