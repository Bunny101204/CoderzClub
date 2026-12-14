/**
 * One login per distinct student, using the frontend overload retry policy:
 * maxRetries=2, Retry-After floor, full jitter, 6s total wait, no 401 retry.
 *
 *   k6 run -e BASE_URL=http://127.0.0.1:18080 -e VUS=200 perf/k6/login-cohort-frontend-retry.js
 */
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL || "http://127.0.0.1:18080";
const VUS = Number(__ENV.VUS || 200);
const PASSWORD = __ENV.PERF_PASSWORD || "Password1!";
const MAX_RETRIES = 2;
const BASE_DELAY_MS = 250;
const MAX_DELAY_MS = 2000;
const MAX_TOTAL_WAIT_MS = 6000;

const success = new Counter("cohort_success");
const firstTry = new Counter("cohort_first_try_success");
const afterRetry = new Counter("cohort_success_after_retry");
const manual = new Counter("cohort_needs_manual_retry");
const s429 = new Counter("cohort_429");
const s503 = new Counter("cohort_503");
const s0 = new Counter("cohort_timeout");
const attempts = new Counter("cohort_http_attempts");
const completion = new Trend("cohort_user_completion_ms", true);

export const options = {
  scenarios: {
    cohort: {
      executor: "per-vu-iterations",
      vus: VUS,
      iterations: 1,
      maxDuration: "120s",
    },
  },
};

function retryAfterMs(res) {
  const raw = res.headers["Retry-After"] || res.headers["retry-after"];
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 0) return Math.round(n * 1000);
  return BASE_DELAY_MS;
}

function delayMs(attemptIndex, retryAfter, remaining) {
  const mandated = retryAfter > 0 ? retryAfter : 0;
  if (mandated > remaining) return null;
  const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attemptIndex);
  const room = Math.max(0, remaining - mandated);
  const jitterCap = Math.min(exp, room);
  const jitter = Math.min(jitterCap, Math.floor(Math.random() * (jitterCap + 1)));
  return mandated + jitter;
}

function post(username) {
  attempts.add(1);
  return http.post(
    `${BASE_URL}/api/login`,
    JSON.stringify({ username, password: PASSWORD }),
    {
      headers: { "Content-Type": "application/json" },
      tags: { name: "cohort_login" },
      timeout: "15s",
    }
  );
}

export default function () {
  const username = `perf_user_${__VU - 1}`;
  const started = Date.now();
  let res = post(username);
  let retries = 0;
  if (res.status === 200) firstTry.add(1);

  while ((res.status === 429 || res.status === 503) && retries < MAX_RETRIES) {
    const elapsed = Date.now() - started;
    const remaining = Math.max(0, MAX_TOTAL_WAIT_MS - elapsed);
    if (remaining <= 0) break;
    const wait = delayMs(retries, retryAfterMs(res), remaining);
    if (wait == null) break;
    const sleepMs = wait <= 0 ? 1 : wait;
    sleep(sleepMs / 1000);
    retries += 1;
    res = post(username);
  }

  completion.add(Date.now() - started);
  if (res.status === 429) s429.add(1);
  else if (res.status === 503) s503.add(1);
  else if (res.status === 0) s0.add(1);

  if (res.status === 200) {
    success.add(1);
    if (retries > 0) afterRetry.add(1);
  } else {
    manual.add(1);
  }
  check(res, { "cohort login 200": (r) => r.status === 200 });
}
