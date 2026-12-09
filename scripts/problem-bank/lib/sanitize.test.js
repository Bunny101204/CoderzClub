import test from "node:test";
import assert from "node:assert/strict";
import { assertNoSecrets, sanitizeReport } from "./sanitize.mjs";

test("sanitized private reports never expose credentials or hidden tests", () => {
  const sanitized = sanitizeReport({
    token: "super-secret",
    password: "hunter2",
    hiddenTestCases: [{ input: "secret-in", output: "secret-out" }],
    referenceSolution: "print(1)",
    results: [{ slug: "a", status: "created", id: "1" }],
  });
  assert.equal(sanitized.token, "[redacted]");
  assert.equal(sanitized.password, "[redacted]");
  assert.deepEqual(sanitized.hiddenTestCases, { count: 1, redacted: true });
  assert.equal(sanitized.referenceSolution, "[redacted-private]");
  assertNoSecrets(sanitized);
});
