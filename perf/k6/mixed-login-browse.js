/**
 * Mixed authenticated browse + login storm. Half VUs login; half hit protected APIs with a token.
 *
 *   k6 run -e BASE_URL=http://127.0.0.1:18080 -e TOKEN=... -e VUS=100 -e DURATION=30s \
 *     perf/k6/mixed-login-browse.js
 */
import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import { Counter, Trend } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL || "http://127.0.0.1:18080";
const TOKEN = __ENV.TOKEN || "";
const VUS = Number(__ENV.VUS || 100);
const DURATION = __ENV.DURATION || "30s";
const PASSWORD = __ENV.PERF_PASSWORD || "Password1!";

const loginOk = new Counter("mixed_login_200");
const loginOverload = new Counter("mixed_login_overload");
const loginTimeout = new Counter("mixed_login_timeout");
const browseOk = new Counter("mixed_browse_200");
const browseLatency = new Trend("mixed_browse_latency", true);
const loginLatency = new Trend("mixed_login_latency", true);

const accounts = new SharedArray("accounts", () => {
  const list = [];
  for (let i = 0; i < 5000; i++) list.push(`perf_user_${i}`);
  return list;
});

export const options = {
  scenarios: {
    mixed: {
      executor: "constant-vus",
      vus: VUS,
      duration: DURATION,
      gracefulStop: "10s",
    },
  },
};

export default function () {
  if (__VU % 2 === 0 && TOKEN) {
    const started = Date.now();
    const res = http.get(`${BASE_URL}/api/problems?page=0&size=10`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
      tags: { name: "browse" },
      timeout: "10s",
    });
    browseLatency.add(Date.now() - started);
    if (res.status === 200) browseOk.add(1);
    check(res, { "browse 200": (r) => r.status === 200 });
  } else {
    const username = accounts[(__VU * 31 + __ITER) % accounts.length];
    const started = Date.now();
    const res = http.post(
      `${BASE_URL}/api/login`,
      JSON.stringify({ username, password: PASSWORD }),
      {
        headers: { "Content-Type": "application/json" },
        tags: { name: "login" },
        timeout: "10s",
      }
    );
    loginLatency.add(Date.now() - started);
    if (res.status === 200) loginOk.add(1);
    else if (res.status === 429 || res.status === 503) loginOverload.add(1);
    else if (res.status === 0) loginTimeout.add(1);
  }
  sleep(0.05);
}
