/**
 * Login overload matrix: status distribution with optional bounded Retry-After retries.
 *
 *   k6 run -e BASE_URL=http://127.0.0.1:18080 -e VUS=100 -e DURATION=30s \
 *     -e RETRY_OVERLOAD=true -e MAX_RETRIES=3 perf/k6/login-overload-matrix.js
 */
import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import { Counter, Rate, Trend } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL || "http://127.0.0.1:18080";
const VUS = Number(__ENV.VUS || 50);
const DURATION = __ENV.DURATION || "30s";
const PASSWORD = __ENV.PERF_PASSWORD || "Password1!";
const RETRY_OVERLOAD = String(__ENV.RETRY_OVERLOAD || "false") === "true";
const MAX_RETRIES = Number(__ENV.MAX_RETRIES || 3);
const TIMEOUT = __ENV.LOGIN_TIMEOUT || "10s";
const ACCOUNT_COUNT = Number(__ENV.ACCOUNT_COUNT || 20000);

const statusCounters = {
  s200: new Counter("login_status_200"),
  s401: new Counter("login_status_401"),
  s429: new Counter("login_status_429"),
  s503: new Counter("login_status_503"),
  s5xx: new Counter("login_status_5xx_other"),
  s0: new Counter("login_status_0"),
  sOther: new Counter("login_status_other"),
};
const loginSuccess = new Counter("login_success");
const loginOverloadReject = new Counter("login_overload_reject");
const loginRateLimited = new Counter("login_rate_limited");
const loginTimeout = new Counter("login_timeout");
const loginUniqueOk = new Counter("login_unique_success");
const loginFail = new Rate("login_fail");
const loginLatency = new Trend("login_latency", true);
const loginAttempts = new Counter("login_http_attempts");
const seenOk = {};

const accounts = new SharedArray("accounts", () => {
  const list = [];
  const n = Math.min(ACCOUNT_COUNT, 20000);
  for (let i = 0; i < n; i++) list.push(`perf_user_${i}`);
  for (let o = 0; o < 10; o++) list.push(`perf_owner_${o}`);
  return list;
});

export const options = {
  scenarios: {
    login_burst: {
      executor: "constant-vus",
      vus: VUS,
      duration: DURATION,
      gracefulStop: "10s",
    },
  },
  thresholds: {
    // Diagnostic matrix — do not fail the harness on overload rejects.
    login_fail: ["rate<1.1"],
  },
};

function parseRetryAfterSeconds(res) {
  const raw = res.headers["Retry-After"] || res.headers["retry-after"];
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 1;
}

function recordStatus(status) {
  if (status === 200) statusCounters.s200.add(1);
  else if (status === 401) statusCounters.s401.add(1);
  else if (status === 429) statusCounters.s429.add(1);
  else if (status === 503) statusCounters.s503.add(1);
  else if (status >= 500) statusCounters.s5xx.add(1);
  else if (status === 0) statusCounters.s0.add(1);
  else statusCounters.sOther.add(1);
}

function oneLogin(username) {
  loginAttempts.add(1);
  return http.post(
    `${BASE_URL}/api/login`,
    JSON.stringify({ username, password: PASSWORD }),
    {
      headers: { "Content-Type": "application/json" },
      tags: { name: "login" },
      timeout: TIMEOUT,
    }
  );
}

export default function () {
  const username = accounts[(__VU * 97 + __ITER * 13) % accounts.length];
  const started = Date.now();
  let res = oneLogin(username);
  let retries = 0;

  while (
    RETRY_OVERLOAD &&
    (res.status === 429 || res.status === 503) &&
    retries < MAX_RETRIES
  ) {
    const waitSec = parseRetryAfterSeconds(res);
    const jitter = Math.random() * Math.min(1, waitSec);
    sleep(waitSec + jitter);
    retries += 1;
    res = oneLogin(username);
  }

  loginLatency.add(Date.now() - started);
  const ok = res.status === 200;
  loginFail.add(!ok);
  check(res, { "login 200": (r) => r.status === 200 });
  recordStatus(res.status);

  if (res.status === 200) {
    loginSuccess.add(1);
    if (!seenOk[username]) {
      seenOk[username] = true;
      loginUniqueOk.add(1);
    }
  } else if (res.status === 503) loginOverloadReject.add(1);
  else if (res.status === 429) loginRateLimited.add(1);
  else if (res.status === 0) loginTimeout.add(1);

  sleep(0.05);
}
