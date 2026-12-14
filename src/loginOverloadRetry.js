/**
 * Bounded login retries for authentication overload only (HTTP 429 / 503).
 * Invalid credentials (401) and other client errors are never retried.
 *
 * Budget: initial attempt + maxRetries, with Retry-After floor, full jitter,
 * and a hard total wait cap so authClient's 15s timeout is not exhausted by sleeps.
 */

const OVERLOAD_STATUSES = new Set([429, 503]);
const OVERLOAD_CODES = new Set(["LOGIN_OVERLOADED", "LOGIN_RATE_LIMITED"]);

export const LOGIN_RETRY_DEFAULTS = Object.freeze({
  maxRetries: 2,
  baseDelayMs: 250,
  maxDelayMs: 2000,
  maxTotalWaitMs: 6000,
});

export function isLoginOverloadResponse(errorOrResponse) {
  const status =
    errorOrResponse?.response?.status ??
    errorOrResponse?.status ??
    null;
  if (!OVERLOAD_STATUSES.has(status)) {
    return false;
  }
  const code =
    errorOrResponse?.response?.data?.code ??
    errorOrResponse?.data?.code ??
    null;
  if (code && !OVERLOAD_CODES.has(code)) {
    return OVERLOAD_STATUSES.has(status);
  }
  return true;
}

/**
 * Parse Retry-After header (seconds or HTTP-date). Axios lowercases header names.
 */
export function parseRetryAfterMs(headers, fallbackMs = 1000) {
  const raw =
    headers?.["retry-after"] ??
    headers?.["Retry-After"] ??
    (typeof headers?.get === "function" ? headers.get("retry-after") : null);
  if (raw == null || raw === "") {
    return Math.max(0, fallbackMs);
  }
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber) && asNumber >= 0) {
    return Math.round(asNumber * 1000);
  }
  const asDate = Date.parse(String(raw));
  if (!Number.isNaN(asDate)) {
    return Math.max(0, asDate - Date.now());
  }
  return Math.max(0, fallbackMs);
}

/**
 * Exponential backoff with full jitter, capped, never below Retry-After (within caps).
 */
export function computeLoginRetryDelayMs({
  attemptIndex,
  retryAfterMs = 0,
  baseDelayMs = LOGIN_RETRY_DEFAULTS.baseDelayMs,
  maxDelayMs = LOGIN_RETRY_DEFAULTS.maxDelayMs,
  remainingBudgetMs = Number.POSITIVE_INFINITY,
  random = Math.random,
} = {}) {
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, attemptIndex));
  const jittered = Math.floor(random() * (exp + 1));
  const floored = Math.max(retryAfterMs, jittered);
  const capped = Math.min(maxDelayMs, floored);
  if (!Number.isFinite(remainingBudgetMs)) {
    return capped;
  }
  return Math.max(0, Math.min(capped, remainingBudgetMs));
}

/**
 * Execute loginOnce with bounded overload retries.
 */
export async function loginWithOverloadRetry(loginOnce, options = {}) {
  const maxRetries = Number.isFinite(options.maxRetries)
    ? options.maxRetries
    : LOGIN_RETRY_DEFAULTS.maxRetries;
  const maxTotalWaitMs = Number.isFinite(options.maxTotalWaitMs)
    ? options.maxTotalWaitMs
    : LOGIN_RETRY_DEFAULTS.maxTotalWaitMs;
  const baseDelayMs = Number.isFinite(options.baseDelayMs)
    ? options.baseDelayMs
    : LOGIN_RETRY_DEFAULTS.baseDelayMs;
  const maxDelayMs = Number.isFinite(options.maxDelayMs)
    ? options.maxDelayMs
    : LOGIN_RETRY_DEFAULTS.maxDelayMs;
  const sleep = options.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now || (() => Date.now());
  const started = now();
  let attempt = 0;

  for (;;) {
    try {
      return await loginOnce();
    } catch (err) {
      const status = err?.response?.status;
      if (status === 401 || status === 403 || status === 400) {
        throw err;
      }
      if (!isLoginOverloadResponse(err) || attempt >= maxRetries) {
        throw err;
      }
      const elapsed = now() - started;
      const remainingBudgetMs = Math.max(0, maxTotalWaitMs - elapsed);
      if (remainingBudgetMs <= 0) {
        throw err;
      }
      const retryAfterMs = parseRetryAfterMs(err?.response?.headers, baseDelayMs);
      let delayMs = computeLoginRetryDelayMs({
        attemptIndex: attempt,
        retryAfterMs,
        baseDelayMs,
        maxDelayMs,
        remainingBudgetMs,
        random: options.random || Math.random,
      });
      // Retry-After: 0 means "retry now" — still yield briefly so we do not hot-loop.
      if (delayMs <= 0 && remainingBudgetMs > 0) {
        delayMs = 1;
      }
      if (delayMs <= 0) {
        throw err;
      }
      attempt += 1;
      await sleep(delayMs);
    }
  }
}
