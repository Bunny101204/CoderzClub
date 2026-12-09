import test from "node:test";
import assert from "node:assert/strict";
import { decideBundlePreflight, decideProblemPreflight } from "./preflight-decide.mjs";

function sampleProblem(overrides = {}) {
  return {
    slug: "two-sum",
    title: "Two Sum",
    statement: "Find indices",
    difficulty: "EASY",
    category: "HASHING",
    tags: ["hashing"],
    inputFormat: "n target",
    outputFormat: "i j",
    constraints: "n>=2",
    hints: ["use a map"],
    exampleInput: "1",
    exampleOutput: "0 1",
    exampleExplanation: "x",
    points: 10,
    estimatedTime: 15,
    availability: "PUBLIC",
    executionMode: "STANDARD_PER_CASE",
    testcaseVersion: "v1",
    publicTestCases: [{ input: "1", output: "0 1" }],
    hiddenTestCases: [{ input: "2", output: "0 1" }],
    ...overrides,
  };
}

function adminBody(problem, title = problem.title) {
  return {
    id: "live-1",
    numericId: 9,
    title,
    statement: problem.statement,
    difficulty: problem.difficulty,
    category: problem.category,
    tags: problem.tags,
    inputFormat: problem.inputFormat,
    outputFormat: problem.outputFormat,
    constraints: problem.constraints,
    exampleInput: problem.exampleInput,
    exampleOutput: problem.exampleOutput,
    exampleExplanation: problem.exampleExplanation,
    points: problem.points,
    estimatedTime: problem.estimatedTime,
    availability: problem.availability,
    executionMode: problem.executionMode,
    testcaseVersion: problem.testcaseVersion,
    publicTestCases: problem.publicTestCases,
    hiddenTestCases: problem.hiddenTestCases,
  };
}

test("equivalent existing problem becomes reuse-equivalent and not rollback-eligible", async () => {
  const problem = sampleProblem();
  const inventoryByTitle = new Map([["Two Sum", [{ id: "live-1", numericId: 9, title: "Two Sum" }]]]);
  const decision = await decideProblemPreflight({
    problem,
    phase: 2,
    inventoryByTitle,
    fetchAdminDetail: async () => ({ status: 200, body: adminBody(problem) }),
  });
  assert.equal(decision.action, "reuse-equivalent");
  assert.equal(decision.decision, "EQUIVALENT");
  assert.equal(decision.rollbackEligible, false);
  assert.equal(decision.ownership, "existing-record");
});

test("genuinely conflicting title with mapping yields mapped create", async () => {
  const problem = sampleProblem();
  const conflicting = adminBody({
    ...problem,
    statement: "Completely different statement",
    publicTestCases: [{ input: "9", output: "9" }],
    hiddenTestCases: [{ input: "8", output: "8" }],
  });
  const inventoryByTitle = new Map([["Two Sum", [{ id: "live-1", title: "Two Sum" }]]]);
  const decision = await decideProblemPreflight({
    problem,
    phase: 2,
    inventoryByTitle,
    fetchAdminDetail: async () => ({ status: 200, body: conflicting }),
  });
  assert.equal(decision.action, "create-with-mapped-title");
  assert.equal(decision.importTitle, "Two Sum — Index Pair");
  assert.ok((decision.mismatchedFields || []).length > 0);
});

test("mapped title unused when original record is already equivalent", async () => {
  const problem = sampleProblem();
  const inventoryByTitle = new Map([["Two Sum", [{ id: "live-1", title: "Two Sum" }]]]);
  const decision = await decideProblemPreflight({
    problem,
    phase: 2,
    inventoryByTitle,
    fetchAdminDetail: async () => ({ status: 200, body: adminBody(problem) }),
  });
  assert.equal(decision.action, "reuse-equivalent");
  assert.notEqual(decision.action, "create-with-mapped-title");
});

test("hidden-test mismatch blocks", async () => {
  const problem = sampleProblem();
  const live = adminBody(problem);
  live.hiddenTestCases = [{ input: "2", output: "DIFFERENT" }];
  const inventoryByTitle = new Map([["Two Sum", [{ id: "live-1", title: "Two Sum" }]]]);
  const decision = await decideProblemPreflight({
    problem,
    phase: 2,
    inventoryByTitle,
    fetchAdminDetail: async () => ({ status: 200, body: live }),
  });
  assert.equal(decision.action, "create-with-mapped-title");
  assert.ok(decision.mismatchedFields.includes("hiddenTestCases"));
});

test("missing admin detail blocks", async () => {
  const problem = sampleProblem({ slug: "no-map-slug", title: "Unique Title X" });
  const inventoryByTitle = new Map([["Unique Title X", [{ id: "live-2", title: "Unique Title X" }]]]);
  const decision = await decideProblemPreflight({
    problem,
    phase: 1,
    inventoryByTitle,
    fetchAdminDetail: async () => ({ status: 404, body: null }),
  });
  assert.equal(decision.action, "block");
  assert.match(decision.reason, /missing|unavailable/i);
});

test("unauthorized admin detail blocks", async () => {
  const problem = sampleProblem({ slug: "no-map-slug", title: "Unique Title Y" });
  const inventoryByTitle = new Map([["Unique Title Y", [{ id: "live-3", title: "Unique Title Y" }]]]);
  const decision = await decideProblemPreflight({
    problem,
    phase: 1,
    inventoryByTitle,
    fetchAdminDetail: async () => ({ status: 403, body: null }),
  });
  assert.equal(decision.action, "block");
  assert.match(decision.reason, /unauthorized/i);
});

test("equivalent existing bundle reuses without rollback eligibility", () => {
  const slugToLiveId = new Map([
    ["a", "1"],
    ["b", "2"],
  ]);
  const decision = decideBundlePreflight({
    bundle: {
      name: "Hashing and Prefix Sums",
      category: "HASHING",
      problemSlugs: ["a", "b"],
    },
    phase: 2,
    slugToLiveId,
    liveBundles: [
      {
        id: "bundle-1",
        name: "Hashing and Prefix Sums",
        category: "HASHING",
        problemIds: ["1", "2"],
      },
    ],
  });
  assert.equal(decision.action, "reuse-equivalent");
  assert.equal(decision.rollbackEligible, false);
  assert.equal(decision.ownership, "existing-record");
});

test("incorrect bundle membership blocks", () => {
  const slugToLiveId = new Map([
    ["a", "1"],
    ["b", "2"],
  ]);
  const decision = decideBundlePreflight({
    bundle: {
      name: "Hashing and Prefix Sums",
      category: "HASHING",
      problemSlugs: ["a", "b"],
    },
    phase: 2,
    slugToLiveId,
    liveBundles: [
      {
        id: "bundle-1",
        name: "Hashing and Prefix Sums",
        category: "HASHING",
        problemIds: ["2", "1"],
      },
    ],
  });
  assert.equal(decision.action, "block");
  assert.match(decision.reason, /membership or ordering/i);
});

test("preservation of existing record ownership", async () => {
  const problem = sampleProblem();
  const decision = await decideProblemPreflight({
    problem,
    phase: 2,
    inventoryByTitle: new Map([["Two Sum", [{ id: "owned-1", title: "Two Sum" }]]]),
    fetchAdminDetail: async () => ({ status: 200, body: adminBody(problem) }),
  });
  assert.equal(decision.ownership, "existing-record");
  assert.equal(decision.rollbackEligible, false);
});
