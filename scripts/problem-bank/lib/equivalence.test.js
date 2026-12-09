import test from "node:test";
import assert from "node:assert/strict";
import {
  bundlesEqualOrdered,
  classifyTitleCollision,
  publicContentHash,
} from "./equivalence.mjs";

function sample(overrides = {}) {
  return {
    title: "Two Sum",
    statement: "Find two numbers",
    difficulty: "EASY",
    category: "Arrays",
    tags: ["array"],
    inputFormat: "n then array",
    outputFormat: "two indices",
    constraints: "1 <= n <= 100",
    points: 10,
    estimatedTime: 15,
    executionMode: "STANDARD_PER_CASE",
    testcaseVersion: "v1",
    publicTestCases: [{ input: "1", output: "1" }],
    ...overrides,
  };
}

test("content hash mismatch detection via public hash", () => {
  const a = publicContentHash(sample());
  const b = publicContentHash(sample({ statement: "Different" }));
  assert.notEqual(a, b);
});

test("RENAME NEW when public contract differs", () => {
  const result = classifyTitleCollision({
    curriculum: sample(),
    live: sample({ statement: "Completely different problem", publicTestCases: [{ input: "9", output: "9" }] }),
  });
  assert.equal(result.decision, "RENAME NEW");
  assert.equal(result.canReuse, false);
});

test("MANUAL REVIEW when public fields match but hidden unverifiable", () => {
  const result = classifyTitleCollision({
    curriculum: sample(),
    live: sample(),
  });
  assert.equal(result.decision, "MANUAL REVIEW");
  assert.equal(result.publicEquivalent, true);
  assert.equal(result.canReuse, false);
});

test("safe existing-record reuse is not auto-approved without canReuse", () => {
  const result = classifyTitleCollision({ curriculum: sample(), live: sample() });
  assert.equal(result.canReuse, false);
});

test("bundle membership ordering comparison", () => {
  assert.equal(bundlesEqualOrdered(["a", "b"], ["a", "b"]), true);
  assert.equal(bundlesEqualOrdered(["a", "b"], ["b", "a"]), false);
});
