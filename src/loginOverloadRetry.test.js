import test from "node:test";
import assert from "node:assert/strict";
import {
  LOGIN_RETRY_DEFAULTS,
  computeLoginRetryDelayMs,
  isLoginOverloadResponse,
  loginWithOverloadRetry,
  parseRetryAfterMs,
} from "./loginOverloadRetry.js";

test("detects overload 429/503 and rejects credential failures", () => {
  assert.equal(isLoginOverloadResponse({ response: { status: 429, data: { code: "LOGIN_RATE_LIMITED" } } }), true);
  assert.equal(isLoginOverloadResponse({ response: { status: 503, data: { code: "LOGIN_OVERLOADED" } } }), true);
  assert.equal(isLoginOverloadResponse({ response: { status: 401, data: { error: "Invalid credentials" } } }), false);
  assert.equal(isLoginOverloadResponse({ response: { status: 500 } }), false);
});

test("parseRetryAfterMs prefers seconds header (axios lowercase)", () => {
  assert.equal(parseRetryAfterMs({ "retry-after": "2" }, 1000), 2000);
  assert.equal(parseRetryAfterMs({}, 750), 750);
});

test("computeLoginRetryDelayMs respects Retry-After floor, cap, and remaining budget", () => {
  const delay = computeLoginRetryDelayMs({
    attemptIndex: 0,
    retryAfterMs: 1500,
    baseDelayMs: 250,
    maxDelayMs: 2000,
    random: () => 0,
  });
  assert.equal(delay, 1500);
  const capped = computeLoginRetryDelayMs({
    attemptIndex: 10,
    retryAfterMs: 0,
    baseDelayMs: 250,
    maxDelayMs: 2000,
    random: () => 1,
  });
  assert.equal(capped, 2000);
  const budgeted = computeLoginRetryDelayMs({
    attemptIndex: 0,
    retryAfterMs: 1500,
    remainingBudgetMs: 400,
    random: () => 0,
  });
  assert.equal(budgeted, 400);
});

test("loginWithOverloadRetry retries overload then succeeds; never retries 401", async () => {
  let calls = 0;
  const result = await loginWithOverloadRetry(async () => {
    calls += 1;
    if (calls < 3) {
      const err = new Error("busy");
      err.response = {
        status: 503,
        headers: { "retry-after": "0" },
        data: { code: "LOGIN_OVERLOADED" },
      };
      throw err;
    }
    return { ok: true };
  }, {
    maxRetries: 2,
    sleep: async () => {},
    random: () => 0,
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(calls, 3);

  let authCalls = 0;
  await assert.rejects(
    () => loginWithOverloadRetry(async () => {
      authCalls += 1;
      const err = new Error("bad");
      err.response = { status: 401, data: { error: "Invalid credentials" } };
      throw err;
    }, { maxRetries: 2, sleep: async () => {} }),
    (err) => err.response?.status === 401
  );
  assert.equal(authCalls, 1);
});

test("default maxRetries is 2 and total wait budget stops further sleeps", async () => {
  assert.equal(LOGIN_RETRY_DEFAULTS.maxRetries, 2);
  let calls = 0;
  let now = 0;
  await assert.rejects(
    () => loginWithOverloadRetry(async () => {
      calls += 1;
      const err = new Error("busy");
      err.response = {
        status: 429,
        headers: { "retry-after": "1" },
        data: { code: "LOGIN_RATE_LIMITED" },
      };
      throw err;
    }, {
      maxRetries: 5,
      maxTotalWaitMs: 500,
      sleep: async () => { now += 500; },
      now: () => now,
      random: () => 0,
    }),
    (err) => err.response?.status === 429
  );
  assert.ok(calls <= 3);
});
